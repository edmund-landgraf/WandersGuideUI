import { COMMON_CORE_ID, PATHFINDER_CORE_ID } from '@constants/data';

export type ReverseRow = { sourceTable: string; slug: string; wgId: number; entryId?: number; contentSourceId?: number };

export type FoundryReverseLookup = { byKey: Map<string, ReverseRow> };

export type FoundryReverseStamp = {
  pf2eVersion: string | null;
  matchCatalogGeneratedAt: string | null;
  matchCatalogPf2eVersion: string | null;
  wgSnapshotCapturedAt: string | null;
  uniqueReverseRows: number;
};

export type FoundryReverseCatalog = {
  lookup: FoundryReverseLookup;
  rows: ReverseRow[];
  stamp: FoundryReverseStamp | null;
  generatedAt: string | null;
  stale: boolean;
  source: 'vps-unwh' | 'fallback-json';
};

const TABLE_FOR_TYPE: Record<string, string> = {
  weapon: 'item',
  armor: 'item',
  equipment: 'item',
  consumable: 'item',
  backpack: 'item',
  shield: 'item',
  treasure: 'item',
  ammo: 'item',
  kit: 'item',
  class: 'class',
  ancestry: 'ancestry',
  background: 'background',
  heritage: 'versatile_heritage',
  spell: 'spell',
  feat: 'ability_block',
  action: 'ability_block',
  classfeature: 'ability_block',
};

export function slugForWgId(rows: readonly ReverseRow[] | null | undefined, sourceTable: string, wgId: number): string | null {
  const matches = (rows ?? []).filter((row) => row.sourceTable === sourceTable && row.wgId === wgId && row.slug);
  if (!matches.length) return null;
  return [...matches].sort((left, right) => left.slug.localeCompare(right.slug))[0]?.slug ?? null;
}

/** Same homonym rule as Foundry import: prefer Player Core / common core, then the lowest WG id. */
export function pickReverseRow(rows: readonly ReverseRow[]): ReverseRow | null {
  const matches = rows.filter((row) => row.wgId);
  if (!matches.length) return null;
  if (matches.length === 1) return matches[0];
  const prefer = new Set<number>([COMMON_CORE_ID, PATHFINDER_CORE_ID]);
  const inPrefer = matches.filter((row) => row.contentSourceId != null && prefer.has(row.contentSourceId));
  if (inPrefer.length === 1) return inPrefer[0];
  const pool = inPrefer.length ? inPrefer : matches;
  const core = pool.filter((row) => row.contentSourceId === COMMON_CORE_ID);
  if (core.length === 1) return core[0];
  return [...pool].sort((left, right) => left.wgId - right.wgId)[0] ?? null;
}

export function indexReverseRows(rows: readonly ReverseRow[]): FoundryReverseLookup {
  const grouped = new Map<string, ReverseRow[]>();
  for (const row of rows) {
    const key = `${row.sourceTable}:${row.slug}`;
    const list = grouped.get(key);
    if (list) list.push(row);
    else grouped.set(key, [row]);
  }
  const byKey = new Map<string, ReverseRow>();
  for (const [key, group] of grouped) {
    const picked = pickReverseRow(group);
    if (picked) byKey.set(key, picked);
  }
  return { byKey };
}

export function reverseRowForItem(
  lookup: FoundryReverseLookup | null | undefined,
  item: { type?: unknown; system?: { slug?: unknown } },
): ReverseRow | null {
  if (!lookup) return null;
  const table = TABLE_FOR_TYPE[String(item.type ?? '')];
  const slug = typeof item.system?.slug === 'string' ? item.system.slug : '';
  if (!table || !slug) return null;
  return lookup.byKey.get(`${table}:${slug}`) ?? null;
}

export function reverseTableForType(type: unknown): string | null {
  return TABLE_FOR_TYPE[String(type ?? '')] ?? null;
}

let cached: Promise<FoundryReverseLookup | null> | null = null;
let cachedCatalog: Promise<FoundryReverseCatalog | null> | null = null;

async function readJsonFallback(): Promise<FoundryReverseCatalog | null> {
  try {
    const response = await fetch('/data/foundry-wg-reverse.json');
    if (!response.ok) return null;
    const body = await response.json() as {
      rows?: ReverseRow[];
      stamp?: FoundryReverseStamp;
      generatedAt?: string;
    };
    if (!body?.rows) return null;
    return {
      lookup: indexReverseRows(body.rows),
      rows: body.rows,
      stamp: body.stamp ?? null,
      generatedAt: typeof body.generatedAt === 'string' ? body.generatedAt : null,
      stale: true,
      source: 'fallback-json',
    };
  } catch {
    return null;
  }
}

async function readLiveCatalog(): Promise<FoundryReverseCatalog | null> {
  try {
    const response = await fetch('/api/wgi-rules/reverse');
    if (!response.ok) return null;
    const body = await response.json() as {
      rows?: ReverseRow[];
      stamp?: FoundryReverseStamp;
      source?: string;
    };
    if (!body?.rows) return null;
    return {
      lookup: indexReverseRows(body.rows),
      rows: body.rows,
      stamp: body.stamp ?? null,
      generatedAt: null,
      stale: false,
      source: 'vps-unwh',
    };
  } catch {
    return null;
  }
}

/** Live vps-unwh reverse map, with the checked-in JSON as a stale fallback. */
export function loadFoundryReverseCatalog(): Promise<FoundryReverseCatalog | null> {
  cachedCatalog ??= readLiveCatalog().then((live) => live ?? readJsonFallback());
  return cachedCatalog;
}

export function resetFoundryReverseCache() {
  cached = null;
  cachedCatalog = null;
}

/** Active wgi_rules rows, resolved to one Wanderer's Guide id per source table and PF2e slug. */
export function loadFoundryReverseLookup(): Promise<FoundryReverseLookup | null> {
  cached ??= loadFoundryReverseCatalog().then((catalog) => catalog?.lookup ?? null);
  return cached;
}
