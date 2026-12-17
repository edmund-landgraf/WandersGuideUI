import { COMMON_CORE_ID, PATHFINDER_CORE_ID } from '@constants/data';
import { fetchContent, fetchContentById } from '@content/content-store';
import { reverseRowForItem, type FoundryReverseLookup } from './foundry-reverse';
import { removeParentSelections } from '@operations/selection-tree';
import type { Ancestry, Background, Character, Class } from '@schemas/content';

export type FoundryIdentitySlot = 'ancestry' | 'background' | 'class';

type FoundryItem = {
  _id?: unknown;
  type?: unknown;
  name?: unknown;
  system?: { slug?: unknown };
  flags?: Record<string, { wgContentId?: unknown; wgVariable?: unknown }>;
};

export function foundryActorItems(actor: Record<string, unknown>): FoundryItem[] {
  return Array.isArray(actor.items) ? (actor.items as FoundryItem[]) : [];
}

export function foundryItemByType(actor: Record<string, unknown>, type: string): FoundryItem | undefined {
  return foundryActorItems(actor).find((item) => item.type === type);
}

function exactNameMatches<T extends { name: string }>(rows: T[], name: string): T[] {
  return rows.filter((row) => row.name.localeCompare(name, undefined, { sensitivity: 'accent' }) === 0);
}

/** When Foundry already chose a name, prefer Remaster/core rows over duplicate homonyms. */
export function pickFoundryCatalogRow<T extends { id: number; name: string; content_source_id?: number }>(
  matches: T[],
  preferSources: number[],
): T | null {
  if (!matches.length) return null;
  if (matches.length === 1) return matches[0];
  const prefer = new Set<number>([COMMON_CORE_ID, ...preferSources]);
  const inPrefer = matches.filter(
    (row) => row.content_source_id != null && prefer.has(row.content_source_id),
  );
  if (inPrefer.length === 1) return inPrefer[0];
  const pool = inPrefer.length ? inPrefer : matches;
  const core = pool.filter((row) => row.content_source_id === COMMON_CORE_ID);
  if (core.length === 1) return core[0];
  return [...pool].sort((left, right) => left.id - right.id)[0] ?? null;
}

export function foundryIdentityHintSources(
  existing?: Pick<Character, 'content_sources'>,
  extra: number[] = [],
): number[] {
  return [...new Set<number>([PATHFINDER_CORE_ID, COMMON_CORE_ID, ...(existing?.content_sources?.enabled ?? []), ...extra])];
}

function identityMatchedSourceIds(seed: FoundryIdentitySeed): number[] {
  const ids: number[] = [];
  for (const slot of ['ancestry', 'background', 'class'] as const) {
    const row = seed.details[slot];
    if (row && typeof row === 'object' && 'content_source_id' in row) {
      const sourceId = (row as { content_source_id?: unknown }).content_source_id;
      if (typeof sourceId === 'number') ids.push(sourceId);
    }
  }
  return ids;
}

async function resolveCatalogRow<T extends { id: number; name: string; content_source_id?: number }>(
  kind: FoundryIdentitySlot,
  item: FoundryItem | undefined,
  contentSources: number[],
  reverse: FoundryReverseLookup | null,
): Promise<{ option: T | null; label: string | null; reason: string | null }> {
  const name = typeof item?.name === 'string' ? item.name.trim() : '';
  if (!item || !name) return { option: null, label: null, reason: null };
  const reverseRow = reverseRowForItem(reverse, item);
  if (reverseRow?.sourceTable === kind) {
    const byId = await fetchContentById<T>(kind, reverseRow.wgId);
    if (byId) return { option: byId, label: byId.name, reason: null };
  }

  const tryResolve = async (filterSources: number[] | undefined) => {
    const rows = await fetchContent<T>(
      kind,
      filterSources ? { name, content_sources: filterSources } : { name },
      { skipCache: true },
    );
    const matches = exactNameMatches(rows, name);
    return pickFoundryCatalogRow(matches, contentSources);
  };

  let option = await tryResolve(contentSources);
  if (!option) option = await tryResolve(undefined);

  if (option) return { option, label: name, reason: null };

  const scoped = await fetchContent<T>(kind, { name, content_sources: contentSources }, { skipCache: true });
  const scopedMatches = exactNameMatches(scoped, name);
  const picked = pickFoundryCatalogRow(scopedMatches, contentSources);
  if (picked) return { option: picked, label: name, reason: null };
  if (scopedMatches.length > 1) {
    return { option: null, label: name, reason: `${scopedMatches.length} catalog rows match "${name}"` };
  }
  return { option: null, label: name, reason: `"${name}" is not in your enabled books` };
}

export function shouldApplyFoundryIdentitySeed(
  seed: FoundryIdentitySeed | null,
  existing: Pick<Character, 'details'> | undefined,
  playable: boolean,
): boolean {
  if (!seed || !hasFoundryIdentityContent(seed)) return false;
  if (!playable) return true;
  const details = existing?.details;
  if (seed.details.class && !details?.class) return true;
  if (seed.details.background && !details?.background) return true;
  if (seed.details.ancestry && !details?.ancestry) return true;
  return false;
}

const FOUNDRY_DEFAULT_PORTRAIT = /default-icons\/(character|npc)\.svg$/i;

function absoluteFoundryAsset(foundryOrigin: string, raw: string): string | undefined {
  if (!raw) return undefined;
  if (/^https?:\/\//i.test(raw)) return raw;
  try {
    const base = foundryOrigin.replace(/\/$/, '');
    return new URL(raw, `${base}/`).href;
  } catch {
    return undefined;
  }
}

/** Prefer a custom actor or token image; skip PF2e placeholder SVGs. */
export function resolveFoundryPortraitUrl(foundryOrigin: string, actor: Record<string, unknown>): string | undefined {
  const candidates: string[] = [];
  const img = typeof actor.img === 'string' ? actor.img.trim() : '';
  if (img && !FOUNDRY_DEFAULT_PORTRAIT.test(img)) candidates.push(img);
  const token = actor.prototypeToken as { texture?: { src?: unknown } } | undefined;
  const tokenSrc = typeof token?.texture?.src === 'string' ? token.texture.src.trim() : '';
  if (tokenSrc && !FOUNDRY_DEFAULT_PORTRAIT.test(tokenSrc)) candidates.push(tokenSrc);
  for (const raw of candidates) {
    const absolute = absoluteFoundryAsset(foundryOrigin, raw);
    if (absolute) return absolute;
  }
  return undefined;
}

function readNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

export type FoundryIdentitySeed = {
  details: NonNullable<Character['details']>;
  operation_data: NonNullable<Character['operation_data']>;
  hp_current?: number;
  hp_temp?: number;
  hero_points?: number;
  matched: Partial<Record<FoundryIdentitySlot, string>>;
  unresolved: { slot: FoundryIdentitySlot; label: string; reason: string }[];
};

/** Map embedded PF2e items onto Wanderer's Guide identity fields when the catalog match is unambiguous. */
export async function buildFoundryIdentitySeed(
  actor: Record<string, unknown>,
  foundryOrigin: string,
  contentSources: number[] = [PATHFINDER_CORE_ID, COMMON_CORE_ID],
  reverse: FoundryReverseLookup | null = null,
): Promise<FoundryIdentitySeed> {
  const [ancestryRow, backgroundRow, classRow] = await Promise.all([
    resolveCatalogRow<Ancestry>('ancestry', foundryItemByType(actor, 'ancestry'), contentSources, reverse),
    resolveCatalogRow<Background>('background', foundryItemByType(actor, 'background'), contentSources, reverse),
    resolveCatalogRow<Class>('class', foundryItemByType(actor, 'class'), contentSources, reverse),
  ]);

  const details: NonNullable<Character['details']> = {};
  let selections: Record<string, string> = {};
  const matched: FoundryIdentitySeed['matched'] = {};
  const unresolved: FoundryIdentitySeed['unresolved'] = [];

  const portrait = resolveFoundryPortraitUrl(foundryOrigin, actor);
  if (portrait) details.image_url = portrait;

  const system = actor.system as { details?: Record<string, unknown>; attributes?: { hp?: { value?: unknown; temp?: unknown } }; resources?: { heroPoints?: { value?: unknown } } } | undefined;
  const rawDetails = system?.details ?? {};
  const readDetail = (key: string) => {
    const value = (rawDetails as Record<string, { value?: unknown } | unknown>)[key];
    if (value && typeof value === 'object' && value !== null && 'value' in value) {
      const inner = (value as { value?: unknown }).value;
      return typeof inner === 'string' && inner.trim() ? inner.trim() : undefined;
    }
    return typeof value === 'string' && value.trim() ? value.trim() : undefined;
  };
  const info: NonNullable<Character['details']>['info'] = { ...(details.info ?? {}) };
  for (const [from, to] of [
    ['gender', 'gender'],
    ['age', 'age'],
    ['height', 'height'],
    ['weight', 'weight'],
    ['ethnicity', 'ethnicity'],
    ['nationality', 'nationality'],
  ] as const) {
    const value = readDetail(from);
    if (value) info[to] = value;
  }
  if (Object.keys(info).length) details.info = info;

  for (const [slot, row] of [
    ['ancestry', ancestryRow],
    ['background', backgroundRow],
    ['class', classRow],
  ] as const) {
    if (row.option) {
      if (slot === 'ancestry') {
        details.ancestry = row.option as Ancestry;
        selections = removeParentSelections('ancestry', selections) ?? {};
      } else if (slot === 'background') {
        details.background = row.option as Background;
        selections = removeParentSelections('background', selections) ?? {};
      } else {
        details.class = row.option as Class;
        details.class_archetype = undefined;
        selections = removeParentSelections('class_', selections) ?? {};
        selections = removeParentSelections('class-feature', selections) ?? {};
      }
      matched[slot] = row.option.name;
    } else if (row.label && row.reason) {
      unresolved.push({ slot, label: row.label, reason: row.reason });
    }
  }

  return {
    details,
    operation_data: { selections },
    hp_current: readNumber(system?.attributes?.hp?.value),
    hp_temp: readNumber(system?.attributes?.hp?.temp),
    hero_points: readNumber(system?.resources?.heroPoints?.value),
    matched,
    unresolved,
  };
}

export function hasFoundryIdentityContent(seed: FoundryIdentitySeed): boolean {
  return Boolean(
    seed.details.ancestry ||
      seed.details.background ||
      seed.details.class ||
      seed.details.image_url ||
      seed.hp_current != null ||
      seed.hp_temp != null ||
      seed.hero_points != null ||
      (seed.details.info && Object.values(seed.details.info).some((value) => value)),
  );
}

/** create-character only seeds name, level, and meta_data; identity is written with update-character. */
export function mergeEnabledContentSources(
  existing: Character['content_sources'] | undefined,
  extra: number[] = [PATHFINDER_CORE_ID, COMMON_CORE_ID],
): Character['content_sources'] {
  const enabled = new Set<number>([...extra, ...(existing?.enabled ?? [])]);
  return { ...(existing ?? {}), enabled: [...enabled] };
}

export function foundryIdentityUpdatePatch(
  seed: FoundryIdentitySeed,
  existing?: Pick<Character, 'details' | 'content_sources'>,
): Record<string, unknown> {
  return {
    details: { ...(existing?.details ?? {}), ...seed.details },
    operation_data: seed.operation_data,
    content_sources: mergeEnabledContentSources(
      existing?.content_sources,
      identityMatchedSourceIds(seed),
    ),
    ...(seed.hp_current != null ? { hp_current: seed.hp_current } : {}),
    ...(seed.hp_temp != null ? { hp_temp: seed.hp_temp } : {}),
    ...(seed.hero_points != null ? { hero_points: seed.hero_points } : {}),
  };
}

export function mergeFoundrySeedIntoCreateBody(
  body: Record<string, unknown>,
  seed: FoundryIdentitySeed,
): Record<string, unknown> {
  const prevDetails = body.details && typeof body.details === 'object' ? (body.details as Record<string, unknown>) : {};
  const merged: Record<string, unknown> = {
    ...body,
    details: { ...prevDetails, ...seed.details },
    operation_data: seed.operation_data,
    content_sources: body.content_sources ?? { enabled: [COMMON_CORE_ID] },
  };
  if (seed.hp_current != null) merged.hp_current = seed.hp_current;
  if (seed.hp_temp != null) merged.hp_temp = seed.hp_temp;
  if (seed.hero_points != null) merged.hero_points = seed.hero_points;
  return merged;
}

export function foundryIdentitySummary(seed: FoundryIdentitySeed): string {
  const parts = (['ancestry', 'background', 'class'] as const)
    .map((slot) => seed.matched[slot])
    .filter(Boolean);
  if (!parts.length && !seed.unresolved.length && !seed.details.image_url) {
    return 'No ancestry, background, or class could be matched from Foundry.';
  }
  const matched = parts.length ? `Matched: ${parts.join(' · ')}.` : '';
  const portrait = seed.details.image_url ? 'Portrait from Foundry; import uploads it to Wanderer\'s Guide.' : '';
  const hp = seed.hp_current != null ? `Current HP ${seed.hp_current} copied.` : '';
  const open = seed.unresolved.length
    ? `Unresolved: ${seed.unresolved.map((row) => `${row.slot} (${row.reason})`).join('; ')}.`
    : parts.length
      ? 'Heritage, feats, skills, and remaining builder slots are mapped from Foundry when the catalog options match.'
      : '';
  return [matched, portrait, hp, open].filter(Boolean).join(' ');
}
