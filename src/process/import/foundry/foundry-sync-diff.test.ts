import { describe, expect, it, vi } from 'vitest';
import type { Character } from '@schemas/content';
import { buildFoundrySyncPatch } from './foundry-sync-apply';
import { buildFoundrySyncDiff, NO_CONVERSION, type FoundrySyncBundle } from './foundry-sync-diff';
import { indexReverseRows, pickReverseRow } from './foundry-reverse';
import { shouldApplyFoundryIdentitySeed } from './foundry-identity';

vi.mock('@content/content-store', () => ({
  fetchContentById: vi.fn(async (kind: string, id: number) => {
    if (kind === 'ancestry' && id === 7) return { id: 7, name: 'Elf', content_source_id: 1 };
    if (kind === 'item' && id === 12) return { id: 12, name: 'Dagger', content_source_id: 1, meta_data: {} };
    if (kind === 'spell' && id === 40) return { id: 40, name: 'Magic Missile', content_source_id: 1 };
    return null;
  }),
}));

vi.mock('@conditions/condition-handler', () => ({
  getConditionByName: (name: string) => (name === 'Frightened' ? { name, value: 1 } : undefined),
}));

vi.mock('@pages/phase1/phase1-api', () => ({
  phase1Request: vi.fn(),
}));

function sheet(partial: Partial<Character> = {}): Character {
  return {
    id: 1,
    name: 'Wanderer',
    level: 1,
    hp_current: 10,
    hp_temp: 0,
    hero_points: 1,
    details: {
      ancestry: { id: 7, name: 'Elf' },
      class: { id: 25, name: 'Rogue' },
      info: {},
    },
    inventory: { coins: { cp: 0, sp: 0, gp: 1, pp: 0 }, items: [{ id: 'keep', item: { id: 99, name: 'Rope' }, is_formula: false, is_equipped: false, is_invested: false, is_implanted: false, container_contents: [] }] },
    spells: { slots: [], list: [], focus_point_current: 0, innate_casts: [] },
    operation_data: { selections: {} },
    ...partial,
  } as Character;
}

function bundle(partial: Partial<FoundrySyncBundle> = {}): FoundrySyncBundle {
  return {
    plan: { name: 'Wanderer', level: 1, worldId: 'world', actorId: 'actor', rows: [], leftovers: {}, counts: { mapped: 0, included: 0, unresolved: 0, 'leftover-preserved': 0, dropped: 0 } },
    actor: {
      items: [
        { _id: 'anc', type: 'ancestry', name: 'Elf', system: { slug: 'elf' } },
        { _id: 'cls', type: 'class', name: 'Rogue', system: { slug: 'rogue' } },
        { _id: 'dag', type: 'weapon', name: 'Dagger', system: { slug: 'dagger' } },
        { _id: 'home', type: 'equipment', name: 'Mystery Relic', system: { slug: 'mystery-relic' } },
      ],
      system: { currency: { gp: { value: 1 } } },
    },
    identitySeed: {
      details: { ancestry: { id: 7, name: 'Elf' }, class: { id: 25, name: 'Rogue' } },
      operation_data: { selections: {} },
      matched: { ancestry: 'Elf', class: 'Rogue' },
      unresolved: [],
    },
    loadoutSeed: { matchedItems: ['Dagger'], unresolvedItems: [{ name: 'Mystery Relic', reason: 'missing' }], featLabels: [], matchedSpells: [], unresolvedSpells: [] },
    choiceSeed: { selections: {}, matched: [], remaining: 0, complete: true },
    ...partial,
  };
}

const reverse = indexReverseRows([
  { sourceTable: 'ancestry', slug: 'elf', wgId: 7 },
  { sourceTable: 'class', slug: 'rogue', wgId: 25 },
  { sourceTable: 'item', slug: 'dagger', wgId: 12 },
]);

describe('buildFoundrySyncDiff', () => {
  it('marks equal, different, one-sided, and unmapped rows', () => {
    const rows = buildFoundrySyncDiff(
      sheet({ name: 'Old Name', details: { ancestry: { id: 7, name: 'Elf' }, class: { id: 25, name: 'Rogue' } } as Character['details'] }),
      bundle({ plan: { name: 'Wanderer', level: 2, worldId: 'world', actorId: 'actor', rows: [], leftovers: {}, counts: { mapped: 0, included: 0, unresolved: 0, 'leftover-preserved': 0, dropped: 0 } } }),
      reverse,
    );
    expect(rows.find((row) => row.id === 'identity:ancestry')?.status).toBe('equal');
    expect(rows.find((row) => row.id === 'identity:name')).toMatchObject({ status: 'different', arrow: true });
    expect(rows.find((row) => row.id === 'identity:level')).toMatchObject({ status: 'different', arrow: true });
    expect(rows.find((row) => row.id === 'loadout:item:dag')).toMatchObject({ status: 'only-foundry', arrow: true, tab: 'Inventory' });
    expect(rows.find((row) => row.id === 'loadout:wg-item:keep')).toMatchObject({ status: 'only-wg', arrow: false, tab: 'Inventory' });
    const unmapped = rows.find((row) => row.id === 'loadout:item:home');
    expect(unmapped?.arrow).toBe(false);
    expect(unmapped?.message).toBe(NO_CONVERSION);
    expect(rows.every((row) => row.tab)).toBe(true);
    expect(rows.some((row) => row.id.startsWith('loadout:condition'))).toBe(false);
  });

  it('puts skill ranks and feats on their sheet tabs without calculated totals', () => {
    const rows = buildFoundrySyncDiff(
      sheet(),
      bundle({
        actor: {
          items: [
            { _id: 'anc', type: 'ancestry', name: 'Elf', system: { slug: 'elf' } },
            { _id: 'cls', type: 'class', name: 'Rogue', system: { slug: 'rogue' } },
            { _id: 'feat', type: 'feat', name: 'Trap Finder', system: { slug: 'trap-finder' } },
            { _id: 'arch', type: 'classfeature', name: 'Palatine Detective', system: { slug: 'palatine-detective' } },
          ],
          system: { skills: { stealth: { rank: 1 }, society: { rank: 2 } }, currency: { gp: { value: 1 } } },
        },
      }),
      reverse,
      {
        skills: [{ name: 'Stealth', rank: 'Trained' }],
        feats: [{ id: 50, name: 'Trap Finder', kind: 'feat' }],
        heritage: null,
        heritageId: null,
      },
    );
    expect(rows.find((row) => row.id === 'skills:stealth')).toMatchObject({ tab: 'Skills', status: 'equal', wgValue: 'Trained', foundryValue: 'Trained', arrow: false });
    expect(rows.find((row) => row.id === 'skills:society')).toMatchObject({ tab: 'Skills', status: 'only-foundry', foundryValue: 'Expert', arrow: false });
    expect(rows.find((row) => row.id === 'feats:feat')).toMatchObject({ tab: 'Feats', status: 'equal', arrow: false });
    expect(rows.find((row) => row.id === 'feats:arch')).toMatchObject({ tab: 'Feats', foundryValue: 'Palatine Detective', arrow: false });
    expect(rows.some((row) => /\+\d/.test(row.wgValue ?? '') || /\+\d/.test(row.foundryValue ?? ''))).toBe(false);
  });

  it('queues a Wanderer\'s Guide feat back to Foundry when the catalog has a slug', () => {
    const rows = buildFoundrySyncDiff(
      sheet(),
      bundle(),
      reverse,
      {
        skills: [],
        feats: [{ id: 50, name: 'Nimble Dodge', kind: 'feat' }],
        heritage: null,
        heritageId: null,
      },
      [{ sourceTable: 'ability_block', slug: 'nimble-dodge', wgId: 50 }],
    );
    expect(rows.find((row) => row.id === 'feats:wg:nimble dodge')).toMatchObject({
      tab: 'Feats',
      arrowToFoundry: true,
      applyToFoundry: { kind: 'feat', slug: 'nimble-dodge', name: 'Nimble Dodge' },
    });
  });
});

describe('pickReverseRow', () => {
  it('picks Player Core Acolyte when a Starfinder homonym shares the slug', () => {
    const picked = pickReverseRow([
      { sourceTable: 'background', slug: 'acolyte', wgId: 725, contentSourceId: 1 },
      { sourceTable: 'background', slug: 'acolyte', wgId: 1663, contentSourceId: 731 },
    ]);
    expect(picked?.wgId).toBe(725);
    const lookup = indexReverseRows([
      { sourceTable: 'background', slug: 'acolyte', wgId: 725, contentSourceId: 1 },
      { sourceTable: 'background', slug: 'acolyte', wgId: 1663, contentSourceId: 731 },
    ]);
    expect(lookup.byKey.get('background:acolyte')?.wgId).toBe(725);
  });
});

describe('buildFoundrySyncPatch', () => {
  it('writes ancestry on a playable PC and leaves the rest of the inventory alone', async () => {
    const playable = sheet();
    expect(shouldApplyFoundryIdentitySeed({
      details: { ancestry: { id: 8, name: 'Dwarf' } },
      operation_data: { selections: {} },
      matched: {},
      unresolved: [],
    }, playable, true)).toBe(false);

    const ancestry = await buildFoundrySyncPatch(playable, { kind: 'identity', slot: 'ancestry', wgId: 7 });
    expect((ancestry.details as { ancestry?: { id: number } }).ancestry?.id).toBe(7);

    const item = await buildFoundrySyncPatch(playable, { kind: 'item', wgId: 12, name: 'Dagger' });
    const items = (item.inventory as { items: { item: { id: number; name: string } }[] }).items;
    expect(items.map((entry) => entry.item.name)).toEqual(['Rope', 'Dagger']);
  });
});
