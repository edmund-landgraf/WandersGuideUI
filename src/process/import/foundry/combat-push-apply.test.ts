import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Character, Encounter } from '@schemas/content';
import { phase1Request, savePhase1Encounter } from '@pages/phase1/phase1-api';
import { uniqueMonsterCatalogMatch } from '@pages/phase1/phase1-monster-image';
import { applyFoundryCombatPush } from './combat-push-apply';
import type { FoundryPushCombat } from './combat-push';

vi.mock('@pages/phase1/phase1-api', () => ({
  ensurePhase1PublicUser: vi.fn(async () => undefined),
  phase1Request: vi.fn(),
  savePhase1Encounter: vi.fn(),
}));

vi.mock('@pages/phase1/phase1-monster-image', () => ({
  uniqueMonsterCatalogMatch: vi.fn(async (name: string) => name === 'Goblin Warrior'),
}));

const request = vi.mocked(phase1Request);
const save = vi.mocked(savePhase1Encounter);

const combat: FoundryPushCombat = {
  combatId: 'combat1',
  worldId: 'world-a',
  name: 'Ambush',
  combatants: [
    { kind: 'character', actorId: 'actor1', name: 'Val', initiative: 12, hp: 8 },
    { kind: 'creature', name: 'Goblin Warrior', disposition: -1, initiative: 8, hp: 4 },
    { kind: 'creature', name: 'Two Names', disposition: -1 },
  ],
};

const imported: Character = {
  id: 9,
  name: 'Val',
  meta_data: { foundry: { worldId: 'world-a', actorId: 'actor1' } },
} as Character;

beforeEach(() => {
  request.mockReset();
  save.mockReset();
  request.mockImplementation(async (name, body) => {
    if (name === 'find-creature') {
      const row = body as { name?: string; type?: string };
      if (row.name === 'Goblin Warrior' && !row.type) return [{ name: 'Goblin Warrior', id: 3 }] as never;
      return [{ name: 'Alpha' }, { name: 'Beta' }] as never;
    }
    if (name === 'update-character') return body as never;
    if (name === 'create-encounter') {
      return { ...(body as object), id: 11, campaign_id: null } as Encounter;
    }
    throw new Error(`unexpected ${name}`);
  });
  save.mockImplementation(async (encounter) => encounter);
});

describe('applyFoundryCombatPush', () => {
  it('creates a standalone encounter, copies an imported PC, and skips an ambiguous monster', async () => {
    const result = await applyFoundryCombatPush({
      combat,
      origin: 'http://localhost:30000',
      characters: [imported],
      encounters: [],
    });
    expect(result.created).toBe(true);
    expect(result.encounter.id).toBe(11);
    expect(result.encounter.campaign_id).toBeNull();
    expect(result.encounter.combatants.list).toHaveLength(2);
    expect(result.encounter.combatants.list[0]).toMatchObject({ type: 'CHARACTER', character: 9, initiative: 12, data: { hp_current: 8 } });
    expect(result.encounter.combatants.list[1]).toMatchObject({ type: 'CREATURE', ally: false, initiative: 8 });
    expect(uniqueMonsterCatalogMatch).toHaveBeenCalledWith('Goblin Warrior');
    expect(result.message).toContain('Skipped Two Names');
    expect(result.linkedActorIds).toEqual(['actor1']);
    expect(request).toHaveBeenCalledWith('create-encounter', expect.objectContaining({ campaign_id: null }), undefined);
    expect(save).not.toHaveBeenCalled();
  });

  it('updates the previous standalone encounter for the same Foundry combat', async () => {
    const previous = {
      id: 44,
      name: 'Old',
      campaign_id: null,
      combatants: { list: [] },
      meta_data: { description: 'Keep me', foundry: { worldId: 'world-a', combatId: 'combat1' } },
    } as Encounter;
    const result = await applyFoundryCombatPush({
      combat,
      origin: 'http://localhost:30000',
      characters: [imported],
      encounters: [previous, { id: 45, campaign_id: 2, meta_data: previous.meta_data } as Encounter],
    });
    expect(result.created).toBe(false);
    expect(result.encounter.id).toBe(44);
    expect(result.encounter.name).toBe('Ambush');
    expect(result.encounter.meta_data).toMatchObject({
      description: 'Keep me',
      foundry: { worldId: 'world-a', combatId: 'combat1' },
    });
    expect(save).toHaveBeenCalled();
    expect(request).not.toHaveBeenCalledWith('create-encounter', expect.anything(), expect.anything());
    expect(request).not.toHaveBeenCalledWith('update-character', expect.anything(), expect.anything());
    expect(request).not.toHaveBeenCalledWith('create-character', expect.anything(), expect.anything());
  });
});
