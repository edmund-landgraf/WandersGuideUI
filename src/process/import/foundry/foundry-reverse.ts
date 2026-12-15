export type ReverseRow = { sourceTable: string; slug: string; wgId: number };

export type FoundryReverseLookup = { byKey: Map<string, ReverseRow> };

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
};

export function indexReverseRows(rows: readonly ReverseRow[]): FoundryReverseLookup {
  const counts = new Map<string, number>();
  for (const row of rows) {
    const key = `${row.sourceTable}:${row.slug}`;
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  const byKey = new Map<string, ReverseRow>();
  for (const row of rows) {
    const key = `${row.sourceTable}:${row.slug}`;
    if (counts.get(key) === 1 && row.wgId) byKey.set(key, row);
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

let cached: Promise<FoundryReverseLookup | null> | null = null;

/** Active wgi_rules rows, one Wanderer's Guide id per source table and PF2e slug. */
export function loadFoundryReverseLookup(): Promise<FoundryReverseLookup | null> {
  cached ??= fetch('/data/foundry-wg-reverse.json')
    .then((response) => (response.ok ? response.json() : null))
    .then((body: { rows?: ReverseRow[] } | null) => (body?.rows ? indexReverseRows(body.rows) : null))
    .catch(() => null);
  return cached;
}
