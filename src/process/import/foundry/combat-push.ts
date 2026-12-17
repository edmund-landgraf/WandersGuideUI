import type { Character, Combatant, Creature, Encounter, Hazard } from '@schemas/content';
import { createHazardCombatant, updateHazardHp } from '@utils/encounter-hazard';
import { findImportedCharacter } from './single-pc';

export type FoundryPushCharacter = {
  kind: 'character';
  actorId: string;
  name: string;
  initiative?: number;
  hp?: number;
  actor: Record<string, unknown>;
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

export function characterPushCombatant(actorId: string, characterId: number, initiative: number | undefined): Combatant {
  return withInitiative({
    _id: actorId,
    type: 'CHARACTER',
    ally: true,
    character: characterId,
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
      list.push(characterPushCombatant(row.actorId, characterId, row.initiative));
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

export function pushResultMessage(name: string, created: boolean, skipped: PushSkip[]): string {
  const lead = created ? `Created "${name}".` : `Updated "${name}".`;
  if (!skipped.length) return lead;
  return `${lead} Skipped ${skipped.map((row) => `${row.name} (${row.reason})`).join(', ')}.`;
}
