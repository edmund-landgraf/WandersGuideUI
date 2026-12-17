import { describe, expect, it, vi } from 'vitest';
import { buildFoundryLoadoutSeed } from './foundry-loadout';
import { indexReverseRows } from './foundry-reverse';

vi.mock('@content/content-store', () => ({
  fetchContentById: vi.fn(async (_kind: string, id: number) => (
    id === 7785 ? { id, name: 'Sling Bullets', content_source_id: 1, meta_data: {} } : null
  )),
  fetchContent: vi.fn(async (_kind: string, data: { name?: string }) => {
    const name = data.name ?? '';
    const table: Record<string, { id: number; name: string; content_source_id: number }[]> = {
      Rapier: [
        { id: 1, name: 'Rapier', content_source_id: 1 },
        { id: 11, name: 'Rapier', content_source_id: 88 },
      ],
      Backpack: [{ id: 2, name: 'Backpack', content_source_id: 1 }],
      Rope: [{ id: 3, name: 'Rope', content_source_id: 1 }],
      'Magic Missile': [{ id: 40, name: 'Magic Missile', content_source_id: 1 }],
    };
    return (table[name] ?? []).map((row) => ({ ...row, meta_data: {} }));
  }),
}));

vi.mock('@conditions/condition-handler', () => ({
  getConditionByName: (name: string) => (name === 'Frightened' ? { name, value: 1 } : undefined),
}));

describe('buildFoundryLoadoutSeed', () => {
  it('maps gear and nests backpack contents', async () => {
    const seed = await buildFoundryLoadoutSeed({
      items: [
        { _id: 'bp', type: 'backpack', name: 'Backpack' },
        { _id: 'rope', type: 'equipment', name: 'Rope', system: { containerId: 'bp' } },
        { _id: 'rapier', type: 'weapon', name: 'Rapier', system: { equipped: { carryType: 'held' } } },
        { type: 'condition', name: 'Frightened' },
        { type: 'feat', name: 'Nimble Dodge' },
      ],
    });
    expect(seed.matchedItems).toEqual(expect.arrayContaining(['Rapier', 'Backpack', 'Rope']));
    expect(seed.inventory?.items).toHaveLength(2);
    const backpack = seed.inventory?.items.find((row) => row.item.name === 'Backpack');
    expect(backpack?.container_contents).toHaveLength(1);
    expect(seed.inventory?.items.find((row) => row.item.name === 'Rapier')?.is_equipped).toBe(true);
    expect(seed.conditions?.[0]?.name).toBe('Frightened');
    expect(seed.featLabels).toContain('Nimble Dodge');
  });

  it('applies a wgi_rules slug match before the display name', async () => {
    const reverse = indexReverseRows([{ sourceTable: 'item', slug: 'sling-bullets', wgId: 7785 }]);
    const seed = await buildFoundryLoadoutSeed({
      items: [{ _id: 'ammo', type: 'ammo', name: 'Bullets', system: { slug: 'sling-bullets', quantity: { value: 10 } } }],
    }, undefined, reverse);
    expect(seed.matchedItems).toEqual(['Sling Bullets']);
    expect(seed.unresolvedItems).toEqual([]);
  });

  it('keeps coins and world gear, and writes a known spell', async () => {
    const seed = await buildFoundryLoadoutSeed({
      system: { currency: { cp: { value: 8 }, gp: 12 }, resources: { focus: { value: 1 } } },
      items: [
        { _id: 'home', type: 'weapon', name: 'Heirloom Blade', foundrySource: 'world' },
        { _id: 'miss', type: 'weapon', name: 'Unknown Sword', foundrySource: 'compendium' },
        {
          _id: 'entry',
          type: 'spellcastingEntry',
          name: 'Arcane Spells',
          system: { prepared: { value: 'spontaneous' }, tradition: { value: 'arcane' } },
        },
        {
          _id: 'missile',
          type: 'spell',
          name: 'Magic Missile',
          system: { slug: 'magic-missile', rank: { value: 1 }, location: { value: 'entry' } },
        },
      ],
    });
    expect(seed.inventory?.coins).toEqual({ cp: 8, sp: 0, gp: 12, pp: 0 });
    expect(seed.inventory?.items.map((row) => row.item.name)).toEqual(['Heirloom Blade']);
    expect(seed.unresolvedItems.map((row) => row.name)).toEqual(['Unknown Sword']);
    expect(seed.spells?.list).toEqual([{ spell_id: 40, rank: 1, source: 'ARCANE_SPELLS' }]);
    expect(seed.spells?.focus_point_current).toBe(1);
    expect(seed.matchedSpells).toEqual(['Magic Missile']);
  });
});