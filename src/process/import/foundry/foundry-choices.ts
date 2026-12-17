import { COMMON_CORE_ID, PATHFINDER_CORE_ID } from '@constants/data';
import { fetchContentPackage, fetchContentSources } from '@content/content-store';
import { executeOperations } from '@operations/operations.main';
import { convertKeyToBasePrefix } from '@operations/operation-utils';
import type { Character, OperationCharacterResultPackage } from '@schemas/content';
import type { OperationResult } from '@schemas/operations';
import { labelToVariable } from '@variables/variable-utils';
import { cloneDeep, uniq } from 'lodash-es';
import { foundryActorItems } from './foundry-identity';
import { reverseRowForItem, type FoundryReverseLookup } from './foundry-reverse';

const LINK_FLAG = 'foundry-wanderersguide-import';

export type FoundryChoicePick = {
  name: string;
  kind: 'block' | 'skill' | 'ability' | 'language' | 'custom';
  variable?: string;
  id?: string;
};

export type FoundryChoiceFill = {
  path: string;
  value: string;
  label: string;
};

export type FoundryChoiceSeed = {
  selections: Record<string, string>;
  matched: string[];
  remaining: number;
  complete: boolean;
};

const SKIP_ITEM_TYPES = new Set(['ancestry', 'background', 'class', 'weapon', 'armor', 'equipment', 'consumable', 'backpack', 'condition']);

function namesEqual(left: string, right: string) {
  return left.localeCompare(right, undefined, { sensitivity: 'accent' }) === 0;
}

function slugToName(slug: string) {
  return slug.replace(/-/g, ' ').replace(/\b\w/g, (letter) => letter.toUpperCase());
}

function flattenBoosts(value: unknown): string[] {
  if (typeof value === 'string' && value.trim()) return [value.trim().toLowerCase()];
  if (Array.isArray(value)) return value.flatMap(flattenBoosts);
  if (value && typeof value === 'object') return Object.values(value as Record<string, unknown>).flatMap(flattenBoosts);
  return [];
}

export function collectFoundryChoicePicks(
  actor: Record<string, unknown>,
  reverse: FoundryReverseLookup | null = null,
): FoundryChoicePick[] {
  const picks: FoundryChoicePick[] = [];
  const seen = new Set<string>();
  const add = (pick: FoundryChoicePick) => {
    const key = `${pick.kind}:${pick.id ?? pick.variable ?? pick.name.toLowerCase()}`;
    if (seen.has(key)) return;
    seen.add(key);
    picks.push(pick);
  };

  for (const item of foundryActorItems(actor)) {
    const type = String(item.type ?? '');
    const name = typeof item.name === 'string' ? item.name.trim() : '';
    const link = item.flags?.[LINK_FLAG];
    const contentId = link?.wgContentId != null ? String(link.wgContentId) : undefined;
    const wgVariable = typeof link?.wgVariable === 'string' ? link.wgVariable : undefined;
    if (!name || SKIP_ITEM_TYPES.has(type)) continue;
    const reverseId = contentId ?? (reverseRowForItem(reverse, item)?.wgId != null
      ? String(reverseRowForItem(reverse, item)!.wgId)
      : undefined);
    if (type === 'heritage' || type === 'feat' || type === 'action') add({ name, kind: 'block', id: reverseId });
    if (type === 'lore') {
      const loreName = /lore$/i.test(name) ? name : `${name} Lore`;
      add({ name: loreName, kind: 'skill', variable: wgVariable ?? `SKILL_${labelToVariable(loreName)}` });
    }
    if (type === 'language') add({ name, kind: 'language', id: contentId });
  }

  const system = actor.system as
    | {
        skills?: Record<string, number | { rank?: unknown }>;
        build?: { attributes?: { boosts?: unknown } };
        details?: { languages?: { value?: unknown } };
      }
    | undefined;

  for (const [slug, data] of Object.entries(system?.skills ?? {})) {
    const rank = typeof data === 'number' ? data : Number((data as { rank?: unknown })?.rank);
    if (!Number.isFinite(rank) || rank < 1) continue;
    const name = slugToName(slug);
    add({ name, kind: 'skill', variable: `SKILL_${labelToVariable(name)}` });
  }

  for (const ability of flattenBoosts(system?.build?.attributes?.boosts)) {
    const label =
      { str: 'Strength', dex: 'Dexterity', con: 'Constitution', int: 'Intelligence', wis: 'Wisdom', cha: 'Charisma' }[ability] ??
      slugToName(ability);
    add({ name: label, kind: 'ability', variable: `ATTRIBUTE_${ability.toUpperCase()}` });
  }

  const languages = system?.details?.languages?.value;
  if (Array.isArray(languages)) {
    for (const row of languages) {
      const name = typeof row === 'string' ? slugToName(row) : '';
      if (name) add({ name, kind: 'language' });
    }
  }

  return picks;
}

function optionLabel(option: { name?: unknown; variable?: unknown }) {
  return typeof option.name === 'string' ? option.name.trim() : '';
}

type SelectOption = { name?: unknown; variable?: unknown; _select_uuid?: unknown; id?: unknown };

function pickMatchesOption(pick: FoundryChoicePick, option: SelectOption) {
  const label = optionLabel(option);
  const variable = typeof option.variable === 'string' ? option.variable : '';
  const uuid = typeof option._select_uuid === 'string' ? option._select_uuid : String(option.id ?? '');
  const optionId = option.id != null ? String(option.id) : '';
  if (pick.id && (pick.id === uuid || (optionId && pick.id === optionId))) return true;
  if (pick.kind === 'block' || pick.kind === 'custom' || pick.kind === 'language') return namesEqual(pick.name, label);
  if (pick.kind === 'skill' || pick.kind === 'ability') {
    return (pick.variable && pick.variable === variable) || namesEqual(pick.name, label);
  }
  return false;
}

export function takeMatchingOption(options: SelectOption[], picks: FoundryChoicePick[]) {
  for (const option of options) {
    const label = optionLabel(option);
    const uuid = typeof option._select_uuid === 'string' ? option._select_uuid : String(option.id ?? '');
    if (!uuid) continue;
    const index = picks.findIndex((pick) => pickMatchesOption(pick, option));
    if (index < 0) continue;
    const [pick] = picks.splice(index, 1);
    return { uuid, label: label || pick.name };
  }
  return null;
}

function countChoices(results: OperationResult[] | undefined): { current: number; max: number } {
  let current = 0;
  let max = 0;
  for (const result of results ?? []) {
    if (!result) continue;
    if (result.selection) {
      max += 1;
      if (result.result?.source) current += 1;
    }
    const nested = countChoices(result.result?.results);
    current += nested.current;
    max += nested.max;
  }
  return { current, max };
}

function remainingChoices(character: Character, ors: OperationCharacterResultPackage) {
  const add = (...rows: { current: number; max: number }[]) =>
    rows.reduce((sum, row) => ({ current: sum.current + row.current, max: sum.max + row.max }), { current: 0, max: 0 });
  const levels = Array.from({ length: (character.level ?? 0) + 1 }, (_, index) => index);
  const total = add(
    ...levels.map((level) => {
      if (level === 0) {
        return add(
          countChoices(ors.ancestryResults),
          countChoices(ors.backgroundResults),
          countChoices(ors.classResults),
          countChoices(ors.class2Results),
          ...ors.contentSourceResults.map((row) => countChoices(row.baseResults)),
          ...ors.itemResults.map((row) => countChoices(row.baseResults)),
          countChoices(ors.characterResults),
        );
      }
      return add(
        ...ors.ancestrySectionResults.filter((row) => row.baseSource.level === level).map((row) => countChoices(row.baseResults)),
        ...ors.classFeatureResults.filter((row) => row.baseSource.level === level).map((row) => countChoices(row.baseResults)),
      );
    }),
  );
  return Math.max(0, total.max - total.current);
}

export function matchUnfilledSelects(prefix: string, results: OperationResult[] | undefined, picks: FoundryChoicePick[]): FoundryChoiceFill[] {
  const fills: FoundryChoiceFill[] = [];
  for (const result of results ?? []) {
    if (!result?.selection) continue;
    const path = `${prefix}_${result.selection.id}`;
    const source = result.result?.source as SelectOption | undefined;
    if (!source) {
      const match = takeMatchingOption(result.selection.options ?? [], picks);
      if (match) fills.push({ path, value: match.uuid, label: match.label });
      continue;
    }
    const held = picks.findIndex((pick) => pickMatchesOption(pick, source));
    if (held >= 0) {
      picks.splice(held, 1);
    } else {
      const match = takeMatchingOption(result.selection.options ?? [], picks);
      if (match) {
        fills.push({ path, value: match.uuid, label: match.label });
        continue;
      }
    }
    const nested = result.result?.results;
    if (!nested?.length) continue;
    const selectionUUID = result.selection.id ?? '';
    const resultUUID = result.result?.source?._select_uuid ?? '';
    fills.push(...matchUnfilledSelects(`${prefix}_${selectionUUID}_${resultUUID}`, nested, picks));
  }
  return fills;
}

function collectSelectionPaths(prefix: string, results: OperationResult[] | undefined, into: Set<string>) {
  for (const result of results ?? []) {
    if (!result?.selection) continue;
    const path = `${prefix}_${result.selection.id}`;
    into.add(path);
    if (!result.result?.source) continue;
    const nested = result.result.results;
    if (!nested?.length) continue;
    const selectionUUID = result.selection.id ?? '';
    const resultUUID = result.result?.source?._select_uuid ?? '';
    collectSelectionPaths(`${prefix}_${selectionUUID}_${resultUUID}`, nested, into);
  }
}

/** A stored path is live when that node is still in the tree, or a child under it is. */
export function selectionStillOpen(path: string, livePaths: ReadonlySet<string>): boolean {
  if (livePaths.has(path)) return true;
  const prefix = `${path}_`;
  for (const live of livePaths) {
    if (live.startsWith(prefix)) return true;
  }
  return false;
}

/** Drop selections whose node closed because an upstream choice changed. */
export function pruneClosedSelections(selections: Record<string, string>, livePaths: ReadonlySet<string>): Record<string, string> {
  const next: Record<string, string> = {};
  for (const [path, value] of Object.entries(selections)) {
    if (selectionStillOpen(path, livePaths)) next[path] = value;
  }
  return next;
}

export function collectPackageSelectionPaths(ors: OperationCharacterResultPackage): Set<string> {
  const prefix = convertKeyToBasePrefix;
  const paths = new Set<string>();
  const walk = (key: string, results: OperationResult[] | undefined) => collectSelectionPaths(prefix(key), results, paths);
  walk('characterResults', ors.characterResults);
  walk('ancestryResults', ors.ancestryResults);
  walk('backgroundResults', ors.backgroundResults);
  walk('classResults', ors.classResults);
  walk('class2Results', ors.class2Results);
  for (const row of ors.contentSourceResults) collectSelectionPaths(prefix('contentSourceResults', row.baseSource.id), row.baseResults, paths);
  for (const row of ors.itemResults) collectSelectionPaths(prefix('itemResults', row.baseSource.id), row.baseResults, paths);
  for (const row of ors.ancestrySectionResults) collectSelectionPaths(prefix('ancestrySectionResults', row.baseSource.id), row.baseResults, paths);
  for (const row of ors.classFeatureResults) collectSelectionPaths(prefix('classFeatureResults', row.baseSource.id), row.baseResults, paths);
  return paths;
}

export function matchPackageSelections(ors: OperationCharacterResultPackage, picks: FoundryChoicePick[]): FoundryChoiceFill[] {
  const prefix = convertKeyToBasePrefix;
  return [
    ...matchUnfilledSelects(prefix('characterResults'), ors.characterResults, picks),
    ...matchUnfilledSelects(prefix('ancestryResults'), ors.ancestryResults, picks),
    ...matchUnfilledSelects(prefix('backgroundResults'), ors.backgroundResults, picks),
    ...matchUnfilledSelects(prefix('classResults'), ors.classResults, picks),
    ...matchUnfilledSelects(prefix('class2Results'), ors.class2Results, picks),
    ...ors.contentSourceResults.flatMap((row) =>
      matchUnfilledSelects(prefix('contentSourceResults', row.baseSource.id), row.baseResults, picks),
    ),
    ...ors.itemResults.flatMap((row) => matchUnfilledSelects(prefix('itemResults', row.baseSource.id), row.baseResults, picks)),
    ...ors.ancestrySectionResults.flatMap((row) =>
      matchUnfilledSelects(prefix('ancestrySectionResults', row.baseSource.id), row.baseResults, picks),
    ),
    ...ors.classFeatureResults.flatMap((row) =>
      matchUnfilledSelects(prefix('classFeatureResults', row.baseSource.id), row.baseResults, picks),
    ),
  ];
}

export function storedFoundrySelections(actor: Record<string, unknown>): Record<string, string> | null {
  const raw = (actor.flags as Record<string, { wgSelections?: unknown }> | undefined)?.[LINK_FLAG]?.wgSelections;
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const selections: Record<string, string> = {};
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (!key || value == null || value === '') continue;
    selections[key] = String(value);
  }
  return Object.keys(selections).length ? selections : null;
}

export async function fillFoundryBuilderChoices(
  character: Character,
  actor: Record<string, unknown>,
  reverse: FoundryReverseLookup | null = null,
): Promise<FoundryChoiceSeed> {
  const picks = collectFoundryChoicePicks(actor, reverse);
  const sources = uniq([PATHFINDER_CORE_ID, COMMON_CORE_ID, ...(character.content_sources?.enabled ?? [])]);
  await fetchContentSources(sources);
  const content = await fetchContentPackage(sources, { fetchSources: true, fetchCreatures: false });
  content.defaultSources = { PAGE: sources, INFO: sources };

  const stored = storedFoundrySelections(actor);
  let selections = { ...(stored ?? {}), ...(character.operation_data?.selections ?? {}) };
  const claimed = new Map<string, string>();
  let remaining = 0;

  // Each pass re-runs the builder. Filling a node opens its children; changing
  // one closes the previous branch. Closed paths are removed before the next pass.
  for (let pass = 0; pass < 48; pass += 1) {
    const next: Character = {
      ...character,
      operation_data: { ...character.operation_data, selections },
    };
    const ors = await executeOperations<OperationCharacterResultPackage>(
      { type: 'CHARACTER', data: { character: cloneDeep(next), content, context: 'CHARACTER-BUILDER' } },
      { directExecution: true, silent: true },
    );
    const live = collectPackageSelectionPaths(ors);
    const pruned = pruneClosedSelections(selections, live);
    for (const path of [...claimed.keys()]) {
      if (!selectionStillOpen(path, live)) claimed.delete(path);
    }
    const treeChanged = Object.keys(pruned).length !== Object.keys(selections).length;
    selections = pruned;
    remaining = remainingChoices(next, ors);
    if (treeChanged) continue;

    const claimedLabels = new Set(claimed.values());
    const claimedIds = new Set(Object.values(selections));
    const available = picks.filter((pick) => {
      if (pick.id && claimedIds.has(pick.id)) return false;
      if (claimedLabels.has(pick.name)) return false;
      return true;
    });
    const fills = matchPackageSelections(ors, available);
    if (!fills.length) break;
    for (const fill of fills) {
      selections[fill.path] = fill.value;
      claimed.set(fill.path, fill.label);
    }
  }

  const matched = [...new Set(claimed.values())];
  return { selections, matched, remaining, complete: remaining === 0 };
}

export function foundryChoiceSummary(seed: FoundryChoiceSeed | undefined) {
  if (!seed) return '';
  const mapped = seed.matched.length
    ? `Builder choices mapped: ${seed.matched.slice(0, 8).join(', ')}${seed.matched.length > 8 ? '…' : ''}.`
    : 'No builder choices could be mapped from Foundry.';
  const left = seed.complete
    ? 'Every builder choice is selected.'
    : `${seed.remaining} builder choice${seed.remaining === 1 ? '' : 's'} still open. Import stays unfinished until those are selected.`;
  return `${mapped} ${left}`;
}
