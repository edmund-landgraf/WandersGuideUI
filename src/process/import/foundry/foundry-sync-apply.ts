import { fetchContentById } from '@content/content-store';
import { getConditionByName } from '@conditions/condition-handler';
import { phase1Request } from '@pages/phase1/phase1-api';
import { removeParentSelections } from '@operations/selection-tree';
import type { Ancestry, Background, Character, Class, InventoryItem, Item, Spell } from '@schemas/content';
import type { SyncApply } from './foundry-sync-diff';

function cloneInventoryItem(catalog: Item): InventoryItem {
  return {
    id: crypto.randomUUID(),
    item: structuredClone(catalog),
    is_formula: false,
    is_equipped: false,
    is_invested: false,
    is_implanted: false,
    container_contents: [],
  };
}

function hasItem(items: InventoryItem[] | undefined, wgId: number): boolean {
  for (const entry of items ?? []) {
    if (entry.item.id === wgId) return true;
    if (hasItem(entry.container_contents, wgId)) return true;
  }
  return false;
}

/** Build a one-row character patch. Does not call applyFoundryPlans. */
export async function buildFoundrySyncPatch(
  character: Character,
  apply: SyncApply,
): Promise<Record<string, unknown>> {
  switch (apply.kind) {
    case 'name':
      return { name: apply.value };
    case 'level':
      return { level: apply.value };
    case 'hp_current':
      return { hp_current: apply.value };
    case 'hp_temp':
      return { hp_temp: apply.value };
    case 'hero_points':
      return { hero_points: apply.value };
    case 'portrait':
      return { details: { ...(character.details ?? {}), image_url: apply.value } };
    case 'info':
      return {
        details: {
          ...(character.details ?? {}),
          info: { ...(character.details?.info ?? {}), [apply.field]: apply.value },
        },
      };
    case 'identity': {
      const kind = apply.slot;
      const option = await fetchContentById<Ancestry | Background | Class>(kind, apply.wgId);
      if (!option) throw new Error(`Wanderer's Guide has no ${kind} ${apply.wgId}.`);
      let selections = { ...(character.operation_data?.selections ?? {}) };
      if (kind === 'ancestry') selections = removeParentSelections('ancestry', selections) ?? {};
      if (kind === 'background') selections = removeParentSelections('background', selections) ?? {};
      if (kind === 'class') {
        selections = removeParentSelections('class_', selections) ?? {};
        selections = removeParentSelections('class-feature', selections) ?? {};
      }
      return {
        details: {
          ...(character.details ?? {}),
          [kind]: option,
          ...(kind === 'class' ? { class_archetype: undefined } : {}),
        },
        operation_data: { ...(character.operation_data ?? {}), selections },
      };
    }
    case 'coins':
      return {
        inventory: {
          coins: apply.coins,
          items: character.inventory?.items ?? [],
        },
      };
    case 'item': {
      const catalog = await fetchContentById<Item>('item', apply.wgId);
      if (!catalog) throw new Error(`Wanderer's Guide has no item ${apply.wgId}.`);
      const items = [...(character.inventory?.items ?? [])];
      if (!hasItem(items, apply.wgId)) items.push(cloneInventoryItem(catalog));
      return {
        inventory: {
          coins: character.inventory?.coins ?? { cp: 0, sp: 0, gp: 0, pp: 0 },
          items,
        },
      };
    }
    case 'spell': {
      const spell = await fetchContentById<Spell>('spell', apply.wgId);
      if (!spell) throw new Error(`Wanderer's Guide has no spell ${apply.wgId}.`);
      const current = character.spells ?? { slots: [], list: [], focus_point_current: 0, innate_casts: [] };
      const list = current.list.some((entry) => entry.spell_id === apply.wgId)
        ? current.list
        : [...current.list, { spell_id: apply.wgId, rank: apply.rank, source: 'FOUNDRY' }];
      return { spells: { ...current, list } };
    }
    case 'condition': {
      const condition = getConditionByName(apply.name);
      if (!condition) throw new Error(`No Wanderer's Guide conversion for this Foundry value yet.`);
      const existing = character.details?.conditions ?? [];
      const conditions = existing.some((row) => row.name === condition.name) ? existing : [...existing, condition];
      return { details: { ...(character.details ?? {}), conditions } };
    }
    case 'choice':
      return {
        operation_data: {
          ...(character.operation_data ?? {}),
          selections: { ...(character.operation_data?.selections ?? {}), [apply.path]: apply.value },
        },
      };
  }
}

export async function applyFoundrySyncRow(
  character: Character,
  apply: SyncApply,
  accessToken: string | undefined,
): Promise<Character> {
  const patch = await buildFoundrySyncPatch(character, apply);
  return phase1Request<Character>('update-character', { id: character.id, ...patch }, accessToken);
}
