import { COMMON_CORE_ID } from '@constants/data';
import { fetchContent } from '@content/content-store';
import { removeParentSelections } from '@operations/selection-tree';
import type { Ancestry, Background, Character, Class } from '@schemas/content';

export type FoundryIdentitySlot = 'ancestry' | 'background' | 'class';

type FoundryItem = {
  type?: unknown;
  name?: unknown;
  system?: { slug?: unknown };
};

export function foundryActorItems(actor: Record<string, unknown>): FoundryItem[] {
  return Array.isArray(actor.items) ? (actor.items as FoundryItem[]) : [];
}

export function foundryItemByType(actor: Record<string, unknown>, type: string): FoundryItem | undefined {
  return foundryActorItems(actor).find((item) => item.type === type);
}

function exactNameMatch<T extends { name: string }>(rows: T[], name: string): T | null {
  const matches = rows.filter(
    (row) => row.name.localeCompare(name, undefined, { sensitivity: 'accent' }) === 0,
  );
  if (matches.length === 1) return matches[0];
  return null;
}

async function resolveCatalogRow<T extends { id: number; name: string }>(
  kind: FoundryIdentitySlot,
  item: FoundryItem | undefined,
  contentSources: number[],
): Promise<{ option: T | null; label: string | null; reason: string | null }> {
  const name = typeof item?.name === 'string' ? item.name.trim() : '';
  if (!item || !name) return { option: null, label: null, reason: null };
  const rows = await fetchContent<T>(kind, { name, content_sources: contentSources }, { skipCache: true });
  const exact = exactNameMatch(rows, name);
  if (exact) return { option: exact, label: name, reason: null };
  if (rows.length > 1) {
    return { option: null, label: name, reason: `${rows.length} catalog rows match "${name}"` };
  }
  if (rows.length === 1 && rows[0].name === name) return { option: rows[0], label: name, reason: null };
  return { option: null, label: name, reason: `"${name}" is not in your enabled books` };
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
  hero_points?: number;
  matched: Partial<Record<FoundryIdentitySlot, string>>;
  unresolved: { slot: FoundryIdentitySlot; label: string; reason: string }[];
};

/** Map embedded PF2e items onto Wanderer's Guide identity fields when the catalog match is unambiguous. */
export async function buildFoundryIdentitySeed(
  actor: Record<string, unknown>,
  foundryOrigin: string,
  contentSources: number[] = [COMMON_CORE_ID],
): Promise<FoundryIdentitySeed> {
  const [ancestryRow, backgroundRow, classRow] = await Promise.all([
    resolveCatalogRow<Ancestry>('ancestry', foundryItemByType(actor, 'ancestry'), contentSources),
    resolveCatalogRow<Background>('background', foundryItemByType(actor, 'background'), contentSources),
    resolveCatalogRow<Class>('class', foundryItemByType(actor, 'class'), contentSources),
  ]);

  const details: NonNullable<Character['details']> = {};
  let selections: Record<string, string> = {};
  const matched: FoundryIdentitySeed['matched'] = {};
  const unresolved: FoundryIdentitySeed['unresolved'] = [];

  const portrait = resolveFoundryPortraitUrl(foundryOrigin, actor);
  if (portrait) details.image_url = portrait;

  const system = actor.system as { details?: Record<string, unknown>; attributes?: { hp?: { value?: unknown } }; resources?: { heroPoints?: { value?: unknown } } } | undefined;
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
      seed.hero_points != null ||
      (seed.details.info && Object.values(seed.details.info).some((value) => value)),
  );
}

/** create-character only seeds name, level, and meta_data; identity is written with update-character. */
export function mergeEnabledContentSources(
  existing: Character['content_sources'] | undefined,
  extra: number[] = [COMMON_CORE_ID],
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
    content_sources: mergeEnabledContentSources(existing?.content_sources),
    ...(seed.hp_current != null ? { hp_current: seed.hp_current } : {}),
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
      ? 'Open the builder to finish heritage, feats, and gear.'
      : '';
  return [matched, portrait, hp, open].filter(Boolean).join(' ');
}