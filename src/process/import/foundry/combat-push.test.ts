import { describe, expect, it } from 'vitest';
import type { Creature } from '@schemas/content';
import { combatUpdateForCharacter, foundryEncounterMeta, foundryPushAlly, linkedFoundryEncounter, pickExactNamedRow, pushResultMessage, rosterFromPush, type FoundryPushCombat } from './combat-push';

const combat: FoundryPushCombat = {
  combatId: 'combat1',
  worldId: 'world-a',
  name: 'Ambush',
  combatants: [
    { kind: 'character', actorId: 'actor1', name: 'Val', initiative: 12, hp: 8, actor: { name: 'Val' } },
    { kind: 'creature', name: 'Goblin Warrior', disposition: -1, initiative: 8, hp: 4 },
    { kind: 'creature', name: 'Two Names', disposition: 1 },
  ],
};

describe('foundry combat push roster', () => {
  it('keeps one exact catalog name and skips an ambiguous name', () => {
    expect(pickExactNamedRow([{ name: 'Goblin Warrior' }, { name: 'goblin warrior' }], 'Goblin Warrior')).toBeNull();
    expect(pickExactNamedRow([{ name: 'Goblin Warrior', id: 3 }, { name: 'Wolf' }], 'Goblin Warrior')).toEqual({ name: 'Goblin Warrior', id: 3 });
  });

  it('copies an already imported character and does not invent a monster', () => {
    const roster = rosterFromPush({
      combat,
      characters: [{ id: 9, meta_data: { foundry: { worldId: 'world-a', actorId: 'actor1' } } }],
      characterIds: new Map(),
      creatures: new Map<string, Creature | null>([
        ['Goblin Warrior', { name: 'Goblin Warrior', id: 3 } as Creature],
        ['Two Names', null],
      ]),
      hazards: new Map(),
    });
    expect(roster.list[0]).toMatchObject({ type: 'CHARACTER', character: 9, ally: true, initiative: 12, data: { hp_current: 8, name: 'Val' } });
    expect(roster.list[1]).toMatchObject({ type: 'CREATURE', ally: false, initiative: 8 });
    expect((roster.list[1].creature as { hp_current?: number }).hp_current).toBe(4);
    expect(roster.skipped).toEqual([{ name: 'Two Names', reason: 'no single catalog match' }]);
    expect(pushResultMessage('Ambush', true, roster.skipped)).toContain('Skipped Two Names');
  });

  it('uses a newly imported character id and treats a friendly monster as an ally', () => {
    const roster = rosterFromPush({
      combat: {
        ...combat,
        combatants: [
          { kind: 'character', actorId: 'actor2', name: 'New', actor: {} },
          { kind: 'creature', name: 'Wolf', disposition: 1, initiative: 3 },
          { kind: 'character', actorId: 'missing', name: 'Gone', actor: {} },
        ],
      },
      characters: [],
      characterIds: new Map([['actor2', 15]]),
      creatures: new Map<string, Creature | null>([['Wolf', { name: 'Wolf', id: 8 } as Creature]]),
      hazards: new Map(),
    });
    expect(roster.list[0]).toMatchObject({ type: 'CHARACTER', character: 15, ally: true });
    expect(roster.list[1]).toMatchObject({ type: 'CREATURE', ally: true, initiative: 3 });
    expect(foundryPushAlly(1)).toBe(true);
    expect(foundryPushAlly(-1)).toBe(false);
    expect(roster.skipped).toEqual([{ name: 'Gone', reason: 'player character was not imported' }]);
    expect(pushResultMessage('Ambush', false, [])).toBe('Updated "Ambush".');
  });

  it('keeps the previous encounter description when storing the Foundry combat id', () => {
    const meta = foundryEncounterMeta(
      { meta_data: { description: 'Keep me' } } as never,
      combat,
      'http://localhost:30000',
    );
    expect(meta).toMatchObject({
      description: 'Keep me',
      foundry: { worldId: 'world-a', combatId: 'combat1', combatName: 'Ambush', origin: 'http://localhost:30000' },
    });
  });

  it('finds a previous standalone encounter for the same Foundry combat', () => {
    const row = { id: 4, campaign_id: null, meta_data: { foundry: { worldId: 'world-a', combatId: 'combat1' } } };
    expect(linkedFoundryEncounter([row, { id: 5, campaign_id: 1, meta_data: row.meta_data }], 'world-a', 'combat1')).toBe(row);
    expect(linkedFoundryEncounter([row], 'world-a', 'other')).toBeUndefined();
  });

  it('updates hit points, conditions, and spent slots without touching level', () => {
    const patch = combatUpdateForCharacter({
      id: 9,
      level: 5,
      details: { image_url: 'keep' },
      spells: {
        slots: [
          { rank: 1, source: 'Arcane', exhausted: false },
          { rank: 1, source: 'Arcane', exhausted: false },
        ],
        list: [],
        focus_point_current: 2,
        innate_casts: [],
      },
    } as never, {
      hp: 8,
      hpTemp: 2,
      heroPoints: 1,
      focus: 0,
      conditions: [{ name: 'Frightened', value: 1 }],
      spellSlots: [{ source: 'Arcane', rank: 1, max: 2, value: 1 }],
    });
    expect(patch).toMatchObject({
      hp_current: 8,
      hp_temp: 2,
      hero_points: 1,
      details: { image_url: 'keep', conditions: [{ name: 'Frightened', value: 1 }] },
    });
    expect(patch?.spells?.slots.map((slot) => slot.exhausted)).toEqual([true, false]);
    expect(patch?.spells?.focus_point_current).toBe(0);
    expect(patch).not.toHaveProperty('level');
  });
});
