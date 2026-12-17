import type { Character, Creature, Encounter, Hazard } from '@schemas/content';
import { ensurePhase1PublicUser, phase1Request, savePhase1Encounter } from '@pages/phase1/phase1-api';
import { GUIDE_BLUE } from '@constants/data';
import {
  buildFoundryIdentitySeed,
  foundryIdentityHintSources,
  foundryIdentityUpdatePatch,
  hasFoundryIdentityContent,
  mergeEnabledContentSources,
} from './foundry-identity';
import { buildFoundryLoadoutSeed, mergeLoadoutIntoUpdatePatch } from './foundry-loadout';
import { fillFoundryBuilderChoices } from './foundry-choices';
import { loadFoundryReverseLookup } from './foundry-reverse';
import { findImportedCharacter, foundryMeta, planImportWrite, planSinglePc } from './single-pc';
import {
  combatUpdateForCharacter,
  foundryEncounterMeta,
  linkedFoundryEncounter,
  pickExactNamedRow,
  pushResultMessage,
  rosterFromPush,
  type FoundryPushCombat,
  type FoundryPushCreature,
} from './combat-push';

async function catalogRow<T extends { name?: string | null }>(name: string, type?: 'hazard'): Promise<T | null> {
  const rows = await phase1Request<T[]>('find-creature', type ? { name, type } : { name });
  return pickExactNamedRow(rows, name);
}

/** First push imports the actor. A later push only returns the existing character id. */
export async function characterIdForPush(
  row: { actorId: string; name: string; actor: Record<string, unknown>; hp?: number },
  worldId: string,
  characters: Character[],
  accessToken: string | undefined,
): Promise<number | null> {
  const existing = findImportedCharacter(characters, worldId, row.actorId);
  if (existing?.id != null) {
    const patch = combatUpdateForCharacter(existing, row.combat);
    if (patch) await phase1Request('update-character', { id: existing.id, ...patch }, accessToken);
    return existing.id;
  }
  if (!row.actor) return null;
  const plan = planSinglePc(row.actor, worldId);
  const decision = planImportWrite(plan, undefined);
  if (decision.action !== 'create') return null;
  await ensurePhase1PublicUser(accessToken);
  const created = await phase1Request<Character>('create-character', decision.body, accessToken);
  const reverse = await loadFoundryReverseLookup();
  const seed = await buildFoundryIdentitySeed(row.actor, '', foundryIdentityHintSources(undefined), reverse);
  if (row.hp != null) seed.hp_current = row.hp;
  const loadout = await buildFoundryLoadoutSeed(row.actor, foundryIdentityHintSources(undefined), reverse);
  const draft = {
    ...created,
    name: plan.name ?? created.name,
    level: plan.level ?? created.level ?? 1,
    details: { ...(created.details ?? {}), ...seed.details },
    inventory: loadout.inventory ?? created.inventory,
    content_sources: mergeEnabledContentSources(created.content_sources),
    operation_data: seed.operation_data,
  } as Character;
  const choices = await fillFoundryBuilderChoices(draft, row.actor, reverse);
  const identity = hasFoundryIdentityContent(seed) ? foundryIdentityUpdatePatch(seed, created) : {};
  const withLoadout = mergeLoadoutIntoUpdatePatch(identity, loadout);
  await phase1Request('update-character', {
    id: created.id,
    meta_data: foundryMeta(plan, created.meta_data ?? undefined),
    ...withLoadout,
    operation_data: {
      ...(withLoadout.operation_data as Character['operation_data'] | undefined),
      selections: choices.selections,
    },
  }, accessToken);
  return created.id ?? null;
}

export async function applyFoundryCombatPush(input: {
  combat: FoundryPushCombat;
  origin: string;
  characters: Character[];
  encounters: Encounter[];
  accessToken?: string;
}): Promise<{ encounter: Encounter; created: boolean; message: string }> {
  const characterIds = new Map<string, number>();
  const creatures = new Map<string, Creature | null>();
  const hazards = new Map<string, Hazard | null>();
  for (const row of input.combat.combatants) {
    if (row.kind === 'character') {
      const id = await characterIdForPush(row, input.combat.worldId, input.characters, input.accessToken);
      if (id != null) characterIds.set(row.actorId, id);
      continue;
    }
    const creature = row as FoundryPushCreature;
    if (creature.kind === 'hazard') {
      if (!hazards.has(creature.name)) hazards.set(creature.name, await catalogRow<Hazard>(creature.name, 'hazard'));
    } else if (!creatures.has(creature.name)) {
      creatures.set(creature.name, await catalogRow<Creature>(creature.name));
    }
  }
  const roster = rosterFromPush({
    combat: input.combat,
    characters: input.characters,
    characterIds,
    creatures,
    hazards,
  });
  const previous = linkedFoundryEncounter(input.encounters, input.combat.worldId, input.combat.combatId);
  const meta = foundryEncounterMeta(previous, input.combat, input.origin);
  const encounter = previous
    ? await savePhase1Encounter({
      ...previous,
      name: input.combat.name || previous.name,
      combatants: { list: roster.list },
      meta_data: meta,
    })
    : await phase1Request<Encounter>('create-encounter', {
      id: -1,
      name: input.combat.name || 'Encounter',
      icon: 'combat',
      color: GUIDE_BLUE,
      campaign_id: null,
      combatants: { list: roster.list },
      meta_data: meta,
    }, input.accessToken);
  return {
    encounter,
    created: !previous,
    message: pushResultMessage(input.combat.name || 'Encounter', !previous, roster.skipped),
    linkedActorIds: [...characterIds.keys()],
  };
}
