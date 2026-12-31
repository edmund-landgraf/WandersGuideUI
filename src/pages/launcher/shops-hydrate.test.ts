import { afterEach, describe, expect, it, vi } from 'vitest';
import { hydrateShopDraft } from './shops-syndicate';
import type { ShopDraft } from './shops-syndicate';

const truncated: ShopDraft = {
  preset: 'general',
  settlement: 'village',
  markup: 0,
  stock: [{
    id: 1683,
    name: 'Potion of Expeditious Retreat',
    level: 1,
    rarity: 'COMMON',
    group: 'GENERAL',
    price: '3 gp',
    bulk: 'L',
    traits: [],
    description: 'When you drink this potion, you become …',
    source: 'pf2e',
  }],
};

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('hydrateShopDraft', () => {
  it('replaces a truncated PF2e summary with the detail text', async () => {
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      expect(String(input)).toContain('/api/equipment/1683');
      return new Response(JSON.stringify({
        RawText: 'When you drink this potion, you become fleeing for 1 minute.',
      }), { status: 200, headers: { 'content-type': 'application/json' } });
    }));
    const draft = await hydrateShopDraft(truncated);
    expect(draft.stock[0].description).toContain('fleeing for 1 minute');
    expect(draft.stock[0].description).not.toMatch(/…$/);
  });

  it('leaves a complete description alone', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const draft = await hydrateShopDraft({
      ...truncated,
      stock: [{ ...truncated.stock[0], description: 'Full rules text already.' }],
    });
    expect(draft.stock[0].description).toBe('Full rules text already.');
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
