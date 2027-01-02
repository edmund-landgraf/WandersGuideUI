import { describe, expect, it } from 'vitest';
import type { Combatant, Creature } from '@schemas/content';
import { archivesCreatureIdUrl, enemyCatalogHref, isCustomCampaignCreature, lookupEnemyCatalogHref } from './phase1-enemy-source';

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

describe('encounter enemy catalog links', () => {
  it('does not invent a search URL when a custom creature has no id', () => {
    const row = creature({ name: 'Vault-Scale Scavenger' });
    expect(isCustomCampaignCreature(row)).toBe(true);
    expect(enemyCatalogHref(combatant(row), 'Vault-Scale Scavenger')).toBeUndefined();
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

  it('ignores Archives of Nethys search URLs', () => {
    expect(archivesCreatureIdUrl('https://2e.aonprd.com/Search.aspx?q=Vault-Scale%20Scavenger')).toBeUndefined();
    const row = creature({
      name: 'Vault-Scale Scavenger',
      details: { description: 'https://2e.aonprd.com/Search.aspx?q=Vault-Scale%20Scavenger' },
    });
    expect(enemyCatalogHref(combatant(row), 'Vault-Scale Scavenger')).toBeUndefined();
  });

  it('keeps Archives of Nethys ID links for official creatures', () => {
    const row = creature({
      name: 'Goblin Warrior',
      content_source_id: 1,
      details: { description: 'https://2e.aonprd.com/Monsters.aspx?ID=3101' },
    });
    expect(isCustomCampaignCreature(row)).toBe(false);
    expect(enemyCatalogHref(combatant(row), 'Goblin Warrior')).toBe('https://2e.aonprd.com/Monsters.aspx?ID=3101');
  });

  it('does not fall back to Archives of Nethys search for an official creature with no id', () => {
    const row = creature({
      name: 'Goblin Warrior',
      content_source_id: 1,
    });
    expect(enemyCatalogHref(combatant(row), 'Goblin Warrior')).toBeUndefined();
  });

  it('looks up a PF2 id for a custom creature and an Archives id for an official creature', async () => {
    const original = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('Vault-Scale')) {
        return new Response(JSON.stringify({ rows: [{ MonsterId: -1040, Name: 'Vault-Scale Scavenger' }] }));
      }
      if (url.includes('Goblin')) {
        return new Response(JSON.stringify({
          rows: [{ MonsterId: 1731, AonId: 232, AonUrl: 'https://2e.aonprd.com/Monsters.aspx?ID=232', Name: 'Goblin Warrior' }],
        }));
      }
      return new Response(JSON.stringify({ rows: [] }));
    }) as typeof fetch;
    try {
      const custom = creature({ name: 'Vault-Scale Scavenger' });
      expect(await lookupEnemyCatalogHref(combatant(custom), 'Vault-Scale Scavenger (1)')).toBe(
        'https://pf2.unwhelm.online/monsters/-1040',
      );
      const official = creature({ name: 'Goblin Warrior', content_source_id: 1 });
      expect(await lookupEnemyCatalogHref(combatant(official), 'Goblin Warrior')).toBe(
        'https://2e.aonprd.com/Monsters.aspx?ID=232',
      );
    } finally {
      globalThis.fetch = original;
    }
  });
});
