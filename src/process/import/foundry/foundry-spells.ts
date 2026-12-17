import { fetchContent, fetchContentById } from '@content/content-store';
import type { Character, Spell } from '@schemas/content';
import { labelToVariable } from '@variables/variable-utils';
import { foundryActorItems, pickFoundryCatalogRow } from './foundry-identity';
import { reverseRowForItem, type FoundryReverseLookup } from './foundry-reverse';

type SpellRef = {
  name: string;
  slug: string;
  rank: number;
  source: string;
  innate: boolean;
  tradition: string;
  castsMax: number;
  castsCurrent: number;
};

function numberValue(raw: unknown, fallback = 0): number {
  const value = raw && typeof raw === 'object' && 'value' in raw ? (raw as { value?: unknown }).value : raw;
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

export function collectFoundrySpellRefs(actor: Record<string, unknown>): SpellRef[] {
  const items = foundryActorItems(actor);
  const entries = new Map<string, { name: string; innate: boolean; tradition: string }>();
  for (const row of items) {
    if (row.type !== 'spellcastingEntry') continue;
    const id = typeof row._id === 'string' ? row._id : '';
    if (!id) continue;
    const system = row.system as { prepared?: { value?: unknown }; tradition?: { value?: unknown } } | undefined;
    const prepared = String(system?.prepared?.value ?? '');
    entries.set(id, {
      name: typeof row.name === 'string' && row.name.trim() ? row.name.trim() : 'Spells',
      innate: prepared === 'innate',
      tradition: String(system?.tradition?.value ?? ''),
    });
  }
  const refs: SpellRef[] = [];
  for (const row of items) {
    if (row.type !== 'spell') continue;
    const name = typeof row.name === 'string' ? row.name.trim() : '';
    if (!name) continue;
    const system = row.system as {
      slug?: unknown;
      rank?: unknown;
      level?: unknown;
      location?: { value?: unknown; uses?: { max?: unknown; value?: unknown } };
    } | undefined;
    const entryId = typeof system?.location?.value === 'string' ? system.location.value : '';
    const entry = entries.get(entryId);
    const rank = numberValue(system?.rank ?? system?.level, 1);
    const castsMax = numberValue(system?.location?.uses?.max, 1);
    refs.push({
      name,
      slug: typeof system?.slug === 'string' ? system.slug : '',
      rank: rank > 0 ? rank : 1,
      source: labelToVariable(entry?.name ?? 'Foundry'),
      innate: entry?.innate === true,
      tradition: entry?.tradition ?? '',
      castsMax: castsMax > 0 ? castsMax : 1,
      castsCurrent: numberValue(system?.location?.uses?.value, castsMax > 0 ? castsMax : 1),
    });
  }
  return refs;
}

export async function buildFoundrySpellBook(
  actor: Record<string, unknown>,
  contentSources: number[],
  reverse: FoundryReverseLookup | null,
): Promise<{ spells?: NonNullable<Character['spells']>; matched: string[]; unresolved: { name: string; reason: string }[] }> {
  const refs = collectFoundrySpellRefs(actor);
  const matched: string[] = [];
  const unresolved: { name: string; reason: string }[] = [];
  const list: NonNullable<Character['spells']>['list'] = [];
  const innate: NonNullable<Character['spells']>['innate_casts'] = [];
  const seen = new Set<string>();

  for (const ref of refs) {
    const reverseRow = reverseRowForItem(reverse, { type: 'spell', system: { slug: ref.slug } });
    let spell: Spell | null = null;
    if (reverseRow?.sourceTable === 'spell') {
      spell = await fetchContentById<Spell>('spell', reverseRow.wgId);
    }
    if (!spell) {
      const rows = await fetchContent<Spell>('spell', { name: ref.name, content_sources: contentSources }, { skipCache: true });
      const exact = rows.filter((row) => row.name.localeCompare(ref.name, undefined, { sensitivity: 'accent' }) === 0);
      spell = pickFoundryCatalogRow(exact.length ? exact : rows, contentSources);
    }
    if (!spell) {
      unresolved.push({ name: ref.name, reason: `"${ref.name}" is not in your enabled books` });
      continue;
    }
    const key = `${spell.id}:${ref.rank}:${ref.source}:${ref.innate}`;
    if (seen.has(key)) continue;
    seen.add(key);
    matched.push(spell.name);
    if (ref.innate) {
      innate.push({
        spell_id: spell.id,
        rank: ref.rank,
        tradition: ref.tradition || 'ARCANE',
        casts_max: ref.castsMax,
        casts_current: ref.castsCurrent,
      });
    } else {
      list.push({ spell_id: spell.id, rank: ref.rank, source: ref.source });
    }
  }

  if (!list.length && !innate.length) return { matched, unresolved };
  const focus = numberValue((actor.system as { resources?: { focus?: unknown } } | undefined)?.resources?.focus, 0);
  return {
    matched,
    unresolved,
    spells: { slots: [], list, focus_point_current: focus, innate_casts: innate },
  };
}
