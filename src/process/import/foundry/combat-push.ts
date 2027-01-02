import type { Character, Combatant, Creature, Encounter, Hazard } from '@schemas/content';
import { createHazardCombatant, updateHazardHp } from '@utils/encounter-hazard';
import { findImportedCharacter } from './single-pc';

export type FoundryCombatState = {
  hp?: number;
  hpTemp?: number;
  heroPoints?: number;
  focus?: number;
  conditions: { name: string; value?: number }[];
  spellSlots: { source: string; rank: number; max: number; value: number }[];
};

export type FoundryPushCharacter = {
  kind: 'character';
  actorId: string;
  name: string;
  initiative?: number;
  hp?: number;
  actor?: Record<string, unknown>;
  combat?: FoundryCombatState;
};

export type FoundryPushCreature = {
  kind: 'creature' | 'hazard';
  name: string;
  slug?: string;
  level?: number;
  disposition?: number;
  initiative?: number;
  hp?: number;
  hpMax?: number;
};

export type FoundryPushCombatant = FoundryPushCharacter | FoundryPushCreature;

export type FoundryPushCombat = {
  combatId: string;
  worldId: string;
  name: string;
  combatants: FoundryPushCombatant[];
};

export type PushSkip = { name: string; reason: string };

export function pickExactNamedRow<T extends { name?: string | null }>(rows: readonly T[] | null | undefined, name: string): T | null {
  const matches = (rows ?? []).filter((row) => typeof row.name === 'string' && row.name.localeCompare(name, undefined, { sensitivity: 'accent' }) === 0);
  return matches.length === 1 ? matches[0] : null;
}

export function foundryPushAlly(disposition: number | undefined): boolean {
  return disposition === 1;
}

export function linkedFoundryEncounter<T extends { campaign_id?: number | null; meta_data?: unknown }>(
  encounters: readonly T[],
  worldId: string,
  combatId: string,
): T | undefined {
  return encounters.find((encounter) => {
    if (encounter.campaign_id != null) return false;
    const meta = encounter.meta_data;
    if (!meta || typeof meta !== 'object') return false;
    const foundry = (meta as { foundry?: { worldId?: unknown; combatId?: unknown } }).foundry;
    return foundry?.worldId === worldId && foundry?.combatId === combatId;
  });
}

function withInitiative<T extends Combatant>(combatant: T, initiative: number | undefined): T {
  if (initiative === undefined) return combatant;
  return { ...combatant, initiative };
}

export function characterPushCombatant(
  actorId: string,
  characterId: number,
  initiative: number | undefined,
  hp?: number,
  name?: string,
): Combatant {
  return withInitiative({
    _id: actorId,
    type: 'CHARACTER',
    ally: true,
    character: characterId,
    ...(hp !== undefined ? { data: { name: name ?? '', hp_current: hp } as Combatant['data'] } : {}),
  }, initiative);
}

export function creaturePushCombatant(name: string, creature: Creature, ally: boolean, initiative: number | undefined, hp: number | undefined): Combatant {
  const copy = structuredClone(creature) as Creature & { hp_current?: number };
  if (hp !== undefined) copy.hp_current = hp;
  return withInitiative({
    _id: `creature:${name}:${initiative ?? 'x'}:${hp ?? 'x'}`,
    type: 'CREATURE',
    ally,
    creature: copy,
  }, initiative);
}

export function hazardPushCombatant(name: string, hazard: Hazard, initiative: number | undefined, hp: number | undefined): Combatant {
  const combatant = createHazardCombatant(hazard, `hazard:${name}:${initiative ?? 'x'}`);
  const next = hp !== undefined ? updateHazardHp(combatant, hp) : combatant;
  return withInitiative(next, initiative);
}

export function foundryEncounterMeta(encounter: Encounter | undefined, combat: FoundryPushCombat, origin: string): Encounter['meta_data'] {
  const previous = (encounter?.meta_data ?? {}) as Record<string, unknown>;
  return {
    ...previous,
    foundry: {
      worldId: combat.worldId,
      combatId: combat.combatId,
      combatName: combat.name,
      origin,
    },
  } as Encounter['meta_data'];
}

export function rosterFromPush(input: {
  combat: FoundryPushCombat;
  characters: readonly { id?: number | null; meta_data?: unknown }[];
  characterIds: ReadonlyMap<string, number>;
  creatures: ReadonlyMap<string, Creature | null>;
  hazards: ReadonlyMap<string, Hazard | null>;
}): { list: Combatant[]; skipped: PushSkip[] } {
  const list: Combatant[] = [];
  const skipped: PushSkip[] = [];
  const used = new Map<string, number>();
  for (const row of input.combat.combatants) {
    if (row.kind === 'character') {
      const existing = findImportedCharacter(input.characters, input.combat.worldId, row.actorId);
      const characterId = existing?.id ?? input.characterIds.get(row.actorId);
      if (characterId == null) {
        skipped.push({ name: row.name || row.actorId, reason: 'player character was not imported' });
        continue;
      }
      list.push(characterPushCombatant(row.actorId, characterId, row.initiative, row.hp, row.name));
      continue;
    }
    const catalog = row.kind === 'hazard' ? input.hazards.get(row.name) : input.creatures.get(row.name);
    if (!catalog) {
      skipped.push({ name: row.name, reason: 'no single catalog match' });
      continue;
    }
    const count = (used.get(row.name) ?? 0) + 1;
    used.set(row.name, count);
    const label = count === 1 ? row.name : `${row.name} (${count})`;
    if (row.kind === 'hazard') {
      list.push(hazardPushCombatant(label, catalog as Hazard, row.initiative, row.hp));
    } else {
      list.push(creaturePushCombatant(label, catalog as Creature, foundryPushAlly(row.disposition), row.initiative, row.hp));
    }
  }
  return { list, skipped };
}

/** Later pushes update the fight, not level, abilities, or background. Spell slots already on the sheet are marked spent. */
export function combatUpdateForCharacter(character: Character, combat: FoundryCombatState | undefined): Partial<Character> | null {
  if (!combat) return null;
  const patch: Partial<Character> = {};
  if (combat.hp != null) patch.hp_current = combat.hp;
  if (combat.hpTemp != null) patch.hp_temp = combat.hpTemp;
  if (combat.heroPoints != null) patch.hero_points = combat.heroPoints;
  patch.details = {
    ...(character.details ?? {}),
    conditions: combat.conditions.map((row) => ({
      name: row.name,
      description: '',
      ...(row.value != null ? { value: row.value } : {}),
      for_object: false,
      for_creature: true,
    })),
  };
  if (character.spells) {
    const spent = new Map<string, number>();
    for (const slot of combat.spellSlots) spent.set(`${slot.source}:${slot.rank}`, Math.max(0, slot.max - slot.value));
    const focus = combat.focus != null ? combat.focus : character.spells.focus_point_current;
    const seen = new Map<string, number>();
    patch.spells = {
      ...character.spells,
      focus_point_current: focus,
      slots: character.spells.slots.map((slot) => {
        const key = `${slot.source}:${slot.rank}`;
        const used = seen.get(key) ?? 0;
        const exhausted = used < (spent.get(key) ?? 0);
        seen.set(key, used + 1);
        return { ...slot, exhausted };
      }),
    };
  }
  return patch;
}

export function pushResultMessage(name: string, created: boolean, skipped: PushSkip[]): string {
  const lead = created ? `Created "${name}".` : `Updated "${name}".`;
  if (!skipped.length) return lead;
  return `${lead} Skipped ${skipped.map((row) => `${row.name} (${row.reason})`).join(', ')}.`;
}
