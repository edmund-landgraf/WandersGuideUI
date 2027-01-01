import { describe, expect, it } from 'vitest';
import type { Combatant, Creature } from '@schemas/content';
import { enemyCatalogHref, isCustomCampaignCreature, pf2CreatureSearchUrl } from './phase1-enemy-source';

function creature(partial: Partial<Creature> & Pick<Creature, 'name'>): Creature {
  return {
    id: 1,
    created_at: '',
    level: 1,
    rarity: 'COMMON',
    experience: 0,
    inventory: null,
    hp_current: 16,
    hp_temp: 0,
    stamina_current: 0,
    resolve_current: 0,
    details: { description: '', conditions: [] },
    notes: null,
    roll_history: null,
    spells: null,
    operation_data: null,
    operations: null,
    abilities_base: null,
    abilities_added: null,
    meta_data: null,
    content_source_id: -1,
    deprecated: false,
    version: '1.0',
    ...partial,
  };
}

function combatant(row: Creature): Combatant {
  return {
    _id: 'c1',
    type: 'CREATURE',
    creature: row,
    ally: false,
  } as Combatant;
}

describe('custom encounter enemy links', () => {
  it('sends AMBA custom creatures to PF2 Search instead of Archives of Nethys', () => {
    const row = creature({ name: 'Lesser Cyclopian Scorpion (1)' });
    expect(isCustomCampaignCreature(row)).toBe(true);
    expect(enemyCatalogHref(combatant(row), 'Lesser Cyclopian Scorpion (1)')).toBe(
      pf2CreatureSearchUrl('Lesser Cyclopian Scorpion (1)'),
    );
    expect(enemyCatalogHref(combatant(row), 'Lesser Cyclopian Scorpion (1)')).toContain('pf2.unwhelm.online');
    expect(enemyCatalogHref(combatant(row), 'Lesser Cyclopian Scorpion (1)')).not.toContain('aonprd.com');
  });

  it('uses a stored PF2 monster page when the custom creature already has one', () => {
    const row = creature({
      name: 'Sootbound Custodian',
      details: {
        description: 'Source URL: https://pf2.unwhelm.online/monsters/-1012',
        image_url: 'https://pf2.unwhelm.online/api/user-monsters/1012/image',
      },
    });
    expect(enemyCatalogHref(combatant(row), 'Sootbound Custodian')).toBe('https://pf2.unwhelm.online/monsters/-1012');
  });

  it('ignores an Archives of Nethys URL on a custom creature', () => {
    const row = creature({
      name: 'Lesser Cyclopian Scorpion',
      details: { description: 'https://2e.aonprd.com/Search.aspx?q=Lesser%20Cyclopian%20Scorpion' },
    });
    expect(enemyCatalogHref(combatant(row), 'Lesser Cyclopian Scorpion')).toBe(
      pf2CreatureSearchUrl('Lesser Cyclopian Scorpion'),
    );
  });

  it('keeps Archives of Nethys links for official creatures', () => {
    const row = creature({
      name: 'Goblin Warrior',
      content_source_id: 1,
      details: { description: 'https://2e.aonprd.com/Monsters.aspx?ID=3101' },
    });
    expect(isCustomCampaignCreature(row)).toBe(false);
    expect(enemyCatalogHref(combatant(row), 'Goblin Warrior')).toBe('https://2e.aonprd.com/Monsters.aspx?ID=3101');
  });
});
