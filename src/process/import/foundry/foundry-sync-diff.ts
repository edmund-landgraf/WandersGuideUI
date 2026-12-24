import type { Character, InventoryItem } from '@schemas/content';
import { foundryActorItems, foundryItemByType, type FoundryIdentitySeed } from './foundry-identity';
import { readFoundryCoins, type FoundryLoadoutSeed } from './foundry-loadout';
import { reverseRowForItem, slugForWgId, type FoundryReverseLookup, type ReverseRow } from './foundry-reverse';
import type { FoundryChoiceSeed } from './foundry-choices';
import type { SinglePcPlan } from './single-pc';

export const NO_CONVERSION = "No Wanderer's Guide conversion for this Foundry value yet.";

export type SyncDiffStatus = 'equal' | 'different' | 'only-foundry' | 'only-wg';

export type SyncApply =
  | { kind: 'name'; value: string }
  | { kind: 'level'; value: number }
  | { kind: 'hp_current'; value: number }
  | { kind: 'hp_temp'; value: number }
  | { kind: 'hero_points'; value: number }
  | { kind: 'portrait'; value: string }
  | { kind: 'info'; field: 'gender' | 'age' | 'height' | 'weight' | 'ethnicity' | 'nationality'; value: string }
  | { kind: 'identity'; slot: 'ancestry' | 'background' | 'class'; wgId: number }
  | { kind: 'coins'; coins: { cp: number; sp: number; gp: number; pp: number } }
  | { kind: 'item'; wgId: number; name: string }
  | { kind: 'spell'; wgId: number; name: string; rank: number }
  | { kind: 'condition'; name: string }
  | { kind: 'choice'; path: string; value: string };

export type SyncFoundryApply =
  | { kind: 'name'; value: string }
  | { kind: 'hp_current'; value: number }
  | { kind: 'hp_temp'; value: number }
  | { kind: 'hero_points'; value: number }
  | { kind: 'coins'; coins: { cp: number; sp: number; gp: number; pp: number } }
  | { kind: 'item'; slug: string; name: string }
  | { kind: 'spell'; slug: string; name: string }
  | { kind: 'feat'; slug: string; name: string }
  | { kind: 'identity'; slot: 'ancestry' | 'background' | 'class' | 'heritage'; slug: string };

export const SYNC_TABS = ['Details', 'Skills', 'Inventory', 'Spells', 'Feats'] as const;
export type SyncTab = (typeof SYNC_TABS)[number];

export type WgSyncSheet = {
  skills: { name: string; rank: string }[];
  feats: { id: number; name: string; kind: 'feat' | 'class-feature' | 'archetype' }[];
  heritage: string | null;
  heritageId: number | null;
};

const FOUNDRY_SKILL_RANKS = ['Untrained', 'Trained', 'Expert', 'Master', 'Legendary'] as const;
const BUILD_DATA = 'Build data stays on the sheet. This row is for comparison.';

export type SyncDiffRow = {
  id: string;
  group: 'identity' | 'loadout' | 'choices';
  tab: SyncTab;
  label: string;
  wgValue: string | null;
  foundryValue: string | null;
  status: SyncDiffStatus;
  arrow: boolean;
  arrowToFoundry: boolean;
  message?: string;
  apply: SyncApply | null;
  applyToFoundry: SyncFoundryApply | null;
};

export type FoundrySyncBundle = {
  plan: SinglePcPlan;
  actor: Record<string, unknown>;
  identitySeed: FoundryIdentitySeed;
  loadoutSeed: FoundryLoadoutSeed;
  choiceSeed: FoundryChoiceSeed;
};

const INFO_FIELDS = ['gender', 'age', 'height', 'weight', 'ethnicity', 'nationality'] as const;

function text(value: unknown): string | null {
  if (value == null) return null;
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  if (typeof value === 'string' && value.trim()) return value.trim();
  return null;
}

function statusOf(wgValue: string | null, foundryValue: string | null): SyncDiffStatus {
  if (wgValue && foundryValue) return wgValue === foundryValue ? 'equal' : 'different';
  if (foundryValue) return 'only-foundry';
  return 'only-wg';
}

function row(partial: Omit<SyncDiffRow, 'status' | 'arrow' | 'arrowToFoundry' | 'apply' | 'applyToFoundry'> & { apply?: SyncApply | null; applyToFoundry?: SyncFoundryApply | null; convertible?: boolean }): SyncDiffRow {
  const status = statusOf(partial.wgValue, partial.foundryValue);
  const convertible = partial.convertible !== false && Boolean(partial.apply);
  const arrow = convertible && status !== 'equal' && status !== 'only-wg';
  const arrowToFoundry = Boolean(partial.applyToFoundry) && status !== 'equal' && status !== 'only-foundry';
  return {
    id: partial.id,
    group: partial.group,
    tab: partial.tab,
    label: partial.label,
    wgValue: partial.wgValue,
    foundryValue: partial.foundryValue,
    status,
    arrow,
    arrowToFoundry,
    message: partial.message ?? (!convertible && !arrowToFoundry && partial.foundryValue && status !== 'equal' ? NO_CONVERSION : undefined),
    apply: arrow ? partial.apply ?? null : null,
    applyToFoundry: arrowToFoundry ? partial.applyToFoundry ?? null : null,
  };
}

function inventoryItems(character: Character): InventoryItem[] {
  const roots = character.inventory?.items ?? [];
  const out: InventoryItem[] = [];
  const walk = (items: InventoryItem[]) => {
    for (const item of items) {
      out.push(item);
      if (item.container_contents?.length) walk(item.container_contents);
    }
  };
  walk(roots);
  return out;
}

function catalogName(value: unknown): string | null {
  if (value && typeof value === 'object' && 'name' in value && typeof (value as { name?: unknown }).name === 'string') {
    return (value as { name: string }).name;
  }
  return null;
}

function catalogId(value: unknown): number | null {
  if (value && typeof value === 'object' && 'id' in value && typeof (value as { id?: unknown }).id === 'number') {
    return (value as { id: number }).id;
  }
  return null;
}

function namesEqual(left: string, right: string) {
  return left.localeCompare(right, undefined, { sensitivity: 'accent' }) === 0;
}

function skillKey(name: string) {
  return name.replace(/^skill\s+/i, '').trim().toLowerCase();
}

function slugToName(slug: string) {
  return slug.replace(/-/g, ' ').replace(/\b\w/g, (letter) => letter.toUpperCase());
}

function foundrySkillRank(data: unknown): string | null {
  const rank = typeof data === 'number' ? data : Number((data as { rank?: unknown } | undefined)?.rank);
  if (!Number.isFinite(rank) || rank < 1) return null;
  return FOUNDRY_SKILL_RANKS[Math.min(4, Math.max(1, rank))] ?? 'Trained';
}

function compareRow(partial: {
  id: string;
  tab: SyncTab;
  group: SyncDiffRow['group'];
  label: string;
  wgValue: string | null;
  foundryValue: string | null;
  convertible?: boolean;
  message?: string;
  applyToFoundry?: SyncFoundryApply | null;
}): SyncDiffRow {
  return row({
    ...partial,
    apply: null,
    convertible: false,
    message: partial.message ?? (!partial.applyToFoundry && partial.foundryValue && partial.wgValue !== partial.foundryValue ? BUILD_DATA : undefined),
  });
}

export function buildFoundrySyncDiff(
  character: Character,
  bundle: FoundrySyncBundle,
  reverse: FoundryReverseLookup | null,
  sheet: WgSyncSheet | null = null,
  reverseRows: readonly ReverseRow[] = [],
): SyncDiffRow[] {
  const rows: SyncDiffRow[] = [];
  const { plan, actor, identitySeed } = bundle;

  rows.push(row({
    id: 'identity:name',
    group: 'identity',
    tab: 'Details',
    label: 'Name',
    wgValue: text(character.name),
    foundryValue: text(plan.name),
    apply: plan.name ? { kind: 'name', value: plan.name } : null,
    applyToFoundry: character.name ? { kind: 'name', value: character.name } : null,
    convertible: Boolean(plan.name),
  }));
  rows.push(row({
    id: 'identity:level',
    group: 'identity',
    tab: 'Details',
    label: 'Level',
    wgValue: text(character.level),
    foundryValue: text(plan.level),
    apply: plan.level != null ? { kind: 'level', value: plan.level } : null,
    convertible: plan.level != null,
  }));

  for (const slot of ['ancestry', 'background', 'class'] as const) {
    const item = foundryItemByType(actor, slot);
    const reverseRow = reverseRowForItem(reverse, item ?? {});
    const foundryName = catalogName(identitySeed.details[slot]) ?? text(item?.name);
    const wgName = catalogName(character.details?.[slot]);
    const wgId = catalogId(character.details?.[slot]);
    const convertedId = reverseRow?.sourceTable === slot ? reverseRow.wgId : null;
    const wgSlug = wgId != null ? slugForWgId(reverseRows, slot, wgId) : null;
    const identityRow = row({
      id: `identity:${slot}`,
      group: 'identity',
      tab: 'Details',
      label: slot[0].toUpperCase() + slot.slice(1),
      wgValue: wgName,
      foundryValue: foundryName,
      apply: convertedId != null ? { kind: 'identity', slot, wgId: convertedId } : null,
      applyToFoundry: wgSlug ? { kind: 'identity', slot, slug: wgSlug } : null,
      convertible: convertedId != null,
      message: foundryName && convertedId == null ? NO_CONVERSION : undefined,
    });
    if (convertedId != null && wgId === convertedId) {
      rows.push({ ...identityRow, status: 'equal', arrow: false, arrowToFoundry: false, apply: null, applyToFoundry: null });
    } else if (convertedId != null && wgId != null && wgId !== convertedId) {
      rows.push({
        ...identityRow,
        status: foundryName ? 'different' : identityRow.status,
        arrow: Boolean(foundryName),
        apply: foundryName ? { kind: 'identity', slot, wgId: convertedId } : null,
        arrowToFoundry: Boolean(wgSlug),
        applyToFoundry: wgSlug ? { kind: 'identity', slot, slug: wgSlug } : null,
      });
    } else {
      rows.push(identityRow);
    }
  }

  const foundryHeritage = foundryItemByType(actor, 'heritage');
  const heritageName = text(foundryHeritage?.name) ?? sheet?.heritage ?? null;
  if (heritageName || sheet?.heritage) {
    rows.push(compareRow({
      id: 'identity:heritage',
      group: 'identity',
      tab: 'Details',
      label: 'Heritage',
      wgValue: sheet?.heritage ?? null,
      foundryValue: text(foundryHeritage?.name),
    }));
  }

  const wgArchetype = catalogName(character.details?.class_archetype);
  const foundryArchetypeName = foundryActorItems(actor)
    .map((item) => (item.type === 'classfeature' || item.type === 'feat' ? text(item.name) : null))
    .find((name) => Boolean(name && wgArchetype && namesEqual(name, wgArchetype)))
    ?? null;
  if (wgArchetype || foundryArchetypeName) {
    rows.push(compareRow({
      id: 'identity:class-archetype',
      group: 'identity',
      tab: 'Feats',
      label: 'Class archetype',
      wgValue: wgArchetype,
      foundryValue: foundryArchetypeName,
    }));
  }

  rows.push(row({
    id: 'identity:portrait',
    group: 'identity',
    tab: 'Details',
    label: 'Portrait',
    wgValue: text(character.details?.image_url),
    foundryValue: text(identitySeed.details.image_url),
    apply: identitySeed.details.image_url ? { kind: 'portrait', value: identitySeed.details.image_url } : null,
    convertible: Boolean(identitySeed.details.image_url),
  }));
  rows.push(row({
    id: 'identity:hp_current',
    group: 'identity',
    tab: 'Details',
    label: 'Current HP',
    wgValue: text(character.hp_current),
    foundryValue: text(identitySeed.hp_current),
    apply: identitySeed.hp_current != null ? { kind: 'hp_current', value: identitySeed.hp_current } : null,
    applyToFoundry: character.hp_current != null ? { kind: 'hp_current', value: character.hp_current } : null,
    convertible: identitySeed.hp_current != null,
  }));
  rows.push(row({
    id: 'identity:hp_temp',
    group: 'identity',
    tab: 'Details',
    label: 'Temp HP',
    wgValue: text(character.hp_temp),
    foundryValue: text(identitySeed.hp_temp),
    apply: identitySeed.hp_temp != null ? { kind: 'hp_temp', value: identitySeed.hp_temp } : null,
    applyToFoundry: character.hp_temp != null ? { kind: 'hp_temp', value: character.hp_temp } : null,
    convertible: identitySeed.hp_temp != null,
  }));
  rows.push(row({
    id: 'identity:hero_points',
    group: 'identity',
    tab: 'Details',
    label: 'Hero points',
    wgValue: text(character.hero_points),
    foundryValue: text(identitySeed.hero_points),
    apply: identitySeed.hero_points != null ? { kind: 'hero_points', value: identitySeed.hero_points } : null,
    applyToFoundry: character.hero_points != null ? { kind: 'hero_points', value: character.hero_points } : null,
    convertible: identitySeed.hero_points != null,
  }));

  for (const field of INFO_FIELDS) {
    const foundryValue = text(identitySeed.details.info?.[field]);
    const wgValue = text(character.details?.info?.[field]);
    if (!foundryValue && !wgValue) continue;
    rows.push(row({
      id: `identity:info:${field}`,
      group: 'identity',
      tab: 'Details',
      label: field[0].toUpperCase() + field.slice(1),
      wgValue,
      foundryValue,
      apply: foundryValue ? { kind: 'info', field, value: foundryValue } : null,
      convertible: Boolean(foundryValue),
    }));
  }

  const wgItems = inventoryItems(character);
  const seenItemIds = new Set<number>();
  for (const item of foundryActorItems(actor)) {
    const type = String(item.type ?? '');
    if (!['weapon', 'armor', 'equipment', 'consumable', 'backpack', 'shield', 'treasure', 'ammo', 'kit'].includes(type)) continue;
    const name = text(item.name);
    if (!name) continue;
    const reverseRow = reverseRowForItem(reverse, item);
    const convertedId = reverseRow?.sourceTable === 'item' ? reverseRow.wgId : null;
    const wgMatch = convertedId != null ? wgItems.find((entry) => entry.item.id === convertedId) : wgItems.find((entry) => entry.item.name === name);
    if (convertedId != null) seenItemIds.add(convertedId);
    rows.push(row({
      id: `loadout:item:${typeof item._id === 'string' ? item._id : name}`,
      group: 'loadout',
      tab: 'Inventory',
      label: name,
      wgValue: wgMatch ? wgMatch.item.name : null,
      foundryValue: name,
      apply: convertedId != null ? { kind: 'item', wgId: convertedId, name } : null,
      convertible: convertedId != null,
      message: convertedId == null ? NO_CONVERSION : undefined,
    }));
  }
  for (const entry of wgItems) {
    if (seenItemIds.has(entry.item.id)) continue;
    if (rows.some((item) => item.group === 'loadout' && item.wgValue === entry.item.name && item.foundryValue)) continue;
    const slug = slugForWgId(reverseRows, 'item', entry.item.id);
    rows.push(row({
      id: `loadout:wg-item:${entry.id}`,
      group: 'loadout',
      tab: 'Inventory',
      label: entry.item.name,
      wgValue: entry.item.name,
      foundryValue: null,
      apply: null,
      applyToFoundry: slug ? { kind: 'item', slug, name: entry.item.name } : null,
      convertible: false,
    }));
  }

  const wgSpellIds = new Set([
    ...(character.spells?.list ?? []).map((entry) => entry.spell_id),
    ...(character.spells?.innate_casts ?? []).map((entry) => entry.spell_id),
  ]);
  const seenSpellIds = new Set<number>();
  for (const item of foundryActorItems(actor)) {
    if (item.type !== 'spell') continue;
    const name = text(item.name);
    if (!name) continue;
    const reverseRow = reverseRowForItem(reverse, item);
    const convertedId = reverseRow?.sourceTable === 'spell' ? reverseRow.wgId : null;
    const rankRaw = (item.system as { rank?: unknown; level?: unknown } | undefined)?.rank
      ?? (item.system as { level?: unknown } | undefined)?.level;
    const rank = typeof rankRaw === 'number' && rankRaw > 0 ? rankRaw : 1;
    if (convertedId != null) seenSpellIds.add(convertedId);
    rows.push(row({
      id: `loadout:spell:${typeof item._id === 'string' ? item._id : name}`,
      group: 'loadout',
      tab: 'Spells',
      label: name,
      wgValue: convertedId != null && wgSpellIds.has(convertedId) ? name : null,
      foundryValue: name,
      apply: convertedId != null ? { kind: 'spell', wgId: convertedId, name, rank } : null,
      convertible: convertedId != null,
      message: convertedId == null ? NO_CONVERSION : undefined,
    }));
  }
  for (const spellId of wgSpellIds) {
    if (seenSpellIds.has(spellId)) continue;
    const slug = slugForWgId(reverseRows, 'spell', spellId);
    rows.push(row({
      id: `loadout:wg-spell:${spellId}`,
      group: 'loadout',
      tab: 'Spells',
      label: `Spell ${spellId}`,
      wgValue: `Spell ${spellId}`,
      foundryValue: null,
      apply: null,
      applyToFoundry: slug ? { kind: 'spell', slug, name: `Spell ${spellId}` } : null,
      convertible: false,
    }));
  }

  const foundryCoins = readFoundryCoins(actor);
  const wgCoins = character.inventory?.coins ?? { cp: 0, sp: 0, gp: 0, pp: 0 };
  const coinText = (coins: { cp: number; sp: number; gp: number; pp: number }) =>
    `${coins.pp} pp, ${coins.gp} gp, ${coins.sp} sp, ${coins.cp} cp`;
  rows.push(row({
    id: 'loadout:coins',
    group: 'loadout',
    tab: 'Inventory',
    label: 'Coins',
    wgValue: coinText(wgCoins),
    foundryValue: coinText(foundryCoins),
    apply: { kind: 'coins', coins: foundryCoins },
    applyToFoundry: { kind: 'coins', coins: wgCoins },
    convertible: true,
  }));

  const wgSkills = new Map((sheet?.skills ?? []).map((skill) => [skillKey(skill.name), skill]));
  const seenSkills = new Set<string>();
  const system = actor.system as { skills?: Record<string, unknown> } | undefined;
  for (const [slug, data] of Object.entries(system?.skills ?? {})) {
    const rank = foundrySkillRank(data);
    if (!rank) continue;
    const name = slugToName(slug);
    const key = skillKey(name);
    seenSkills.add(key);
    const wgSkill = wgSkills.get(key);
    rows.push(compareRow({
      id: `skills:${key}`,
      group: 'choices',
      tab: 'Skills',
      label: name,
      wgValue: wgSkill?.rank ?? null,
      foundryValue: rank,
    }));
  }
  for (const item of foundryActorItems(actor)) {
    if (item.type !== 'lore') continue;
    const raw = text(item.name);
    if (!raw) continue;
    const name = /lore$/i.test(raw) ? raw : `${raw} Lore`;
    const key = skillKey(name);
    if (seenSkills.has(key)) continue;
    seenSkills.add(key);
    const loreRank = foundrySkillRank((item.system as { proficient?: unknown } | undefined)?.proficient) ?? 'Trained';
    rows.push(compareRow({
      id: `skills:${key}`,
      group: 'choices',
      tab: 'Skills',
      label: name,
      wgValue: wgSkills.get(key)?.rank ?? null,
      foundryValue: loreRank,
    }));
  }
  for (const skill of sheet?.skills ?? []) {
    const key = skillKey(skill.name);
    if (seenSkills.has(key)) continue;
    rows.push(compareRow({
      id: `skills:wg:${key}`,
      group: 'choices',
      tab: 'Skills',
      label: skill.name,
      wgValue: skill.rank,
      foundryValue: null,
    }));
  }

  const wgFeats = sheet?.feats ?? [];
  const seenFeats = new Set<string>();
  for (const item of foundryActorItems(actor)) {
    const type = String(item.type ?? '');
    if (type !== 'feat' && type !== 'classfeature') continue;
    const name = text(item.name);
    if (!name) continue;
    if (wgArchetype && namesEqual(name, wgArchetype)) continue;
    const key = name.toLowerCase();
    seenFeats.add(key);
    const wgFeat = wgFeats.find((feat) => namesEqual(feat.name, name));
    const reverseRow = reverseRowForItem(reverse, item);
    rows.push(compareRow({
      id: `feats:${typeof item._id === 'string' ? item._id : name}`,
      group: 'choices',
      tab: 'Feats',
      label: type === 'classfeature' ? `${name} · class feature` : name,
      wgValue: wgFeat?.name ?? null,
      foundryValue: name,
      message: !wgFeat && !reverseRow ? NO_CONVERSION : undefined,
    }));
  }
  for (const feat of wgFeats) {
    const key = feat.name.toLowerCase();
    if (seenFeats.has(key)) continue;
    if (wgArchetype && namesEqual(feat.name, wgArchetype)) continue;
    const slug = slugForWgId(reverseRows, 'ability_block', feat.id);
    rows.push(compareRow({
      id: `feats:wg:${key}`,
      group: 'choices',
      tab: 'Feats',
      label: feat.kind === 'class-feature' ? `${feat.name} · class feature` : feat.name,
      wgValue: feat.name,
      foundryValue: null,
      applyToFoundry: slug ? { kind: 'feat', slug, name: feat.name } : null,
    }));
  }

  return rows.filter((entry) => entry.wgValue || entry.foundryValue);
}
