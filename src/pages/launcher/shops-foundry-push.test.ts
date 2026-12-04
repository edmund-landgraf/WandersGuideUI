import { describe, expect, it, vi } from 'vitest';
import type { Item } from '@schemas/content';
import {
  DEFAULT_AMBA_ORIGIN,
  LOCAL_AMBA_ORIGIN,
  SHOP_PUSH_POLL_MS,
  ambaApiOrigin,
  formatShopPushResult,
  pushShopManifestToFoundry,
  shopPushRequestUrl,
  shopPushResultFailed,
} from './shops-foundry-push';
import { shopFoundryManifest } from './shops-export';

function item(partial: Partial<Item> & Pick<Item, 'id' | 'name'>): Item {
  return {
    group: 'GENERAL',
    level: 1,
    rarity: 'COMMON',
    traits: [],
    meta_data: {},
    price: { gp: 1 },
    description: '',
    ...partial,
  } as Item;
}

describe('ambaApiOrigin', () => {
  it('defaults to production AMBA on wandersguide.site', () => {
    expect(ambaApiOrigin({}, null)).toBe(DEFAULT_AMBA_ORIGIN);
    expect(ambaApiOrigin({}, { hostname: 'wgui.wandersguide.site' })).toBe(DEFAULT_AMBA_ORIGIN);
    expect(DEFAULT_AMBA_ORIGIN).toBe('https://amba.wandersguide.site');
  });

  it('uses loopback AMBA when the page is local and unset', () => {
    expect(ambaApiOrigin({}, { hostname: 'localhost' })).toBe(LOCAL_AMBA_ORIGIN);
  });

  it('honors VITE_AMBA_ORIGIN without trailing /api', () => {
    expect(ambaApiOrigin({ VITE_AMBA_ORIGIN: 'https://amba.example/api/v1' })).toBe('https://amba.example');
    expect(shopPushRequestUrl(undefined, { VITE_AMBA_ORIGIN: 'https://amba.example' })).toBe('https://amba.example/api/foundry/shop-pushes');
  });
});

describe('builder Foundry manifest lookup', () => {
  it('matches catalog rows when lookup is loaded', () => {
    const lookup = { version: 1 as const, rows: [{ wgId: 1, pack: 'pf2e.equipment-srd', slug: 'dagger', status: 'active' as const }] };
    const without = shopFoundryManifest('Shop', [item({ id: 1, name: 'Dagger', meta_data: { quantity: 1, bulk: {} } })], new Date(2026, 10, 23), null);
    const withLookup = shopFoundryManifest('Shop', [item({ id: 1, name: 'Dagger', meta_data: { quantity: 1, bulk: {} } })], new Date(2026, 10, 23), lookup);
    expect(without.items).toEqual([]);
    expect(withLookup.items).toHaveLength(1);
    expect(withLookup.lookupStatus).toBe('catalog-loaded');
  });
});

describe('pushShopManifestToFoundry', () => {
  it('posts the manifest and waits for the import result', async () => {
    const fetchImpl = vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.method === 'POST') {
        expect(JSON.parse(String(init.body)).manifest.ambaModuleId).toBe('wgui-shop');
        return new Response(JSON.stringify({ id: 'push-1', status: 'queued', folder: 'GST 11-23', title: 'Shop' }), { status: 201 });
      }
      expect(String(url)).toContain('/api/foundry/shop-pushes/push-1');
      return new Response(JSON.stringify({
        id: 'push-1',
        status: 'done',
        folder: 'GST 11-23',
        result: { ok: true, folder: { name: 'GST 11-23' }, items: [{ action: 'created' }] },
      }));
    });
    const status = await pushShopManifestToFoundry({ ambaModuleId: 'wgui-shop' }, fetchImpl as typeof fetch, async () => undefined);
    expect(formatShopPushResult(status)).toBe('Folder GST 11-23. 1 created');
    expect(shopPushResultFailed(status)).toBe(false);
  });

  it('explains a missing Foundry pairing', async () => {
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify({ error: 'Foundry is not paired. Publish from AMBA, then try again.' }), { status: 409 }));
    await expect(pushShopManifestToFoundry({}, fetchImpl as typeof fetch)).rejects.toThrow(/not paired/);
  });

  it('surfaces an empty manifest rejection from AMBA', async () => {
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify({ error: 'Nothing to push. The shop manifest is missing or invalid.' }), { status: 400 }));
    await expect(pushShopManifestToFoundry({ ambaModuleId: 'wgui-shop', items: [] }, fetchImpl as typeof fetch)).rejects.toThrow(/Nothing to push/);
  });

  it('keeps a specific 401 body instead of the pairing hint', async () => {
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify({ error: 'Verify your email to continue' }), { status: 401 }));
    await expect(pushShopManifestToFoundry({}, fetchImpl as typeof fetch)).rejects.toThrow(/Verify your email/);
  });

  it('uses the pairing hint for a bare AMBA 401', async () => {
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify({ error: 'Not authenticated' }), { status: 401 }));
    await expect(pushShopManifestToFoundry({}, fetchImpl as typeof fetch)).rejects.toThrow(/Sign in to AMBA/);
  });

  it('reports a failed import from the poll result', async () => {
    const fetchImpl = vi.fn(async (_url: string, init?: RequestInit) => {
      if (init?.method === 'POST') {
        return new Response(JSON.stringify({ id: 'push-2', status: 'queued', folder: 'GST 11-23', title: 'Shop' }), { status: 201 });
      }
      return new Response(JSON.stringify({
        id: 'push-2',
        status: 'done',
        folder: 'GST 11-23',
        result: { ok: false, errors: ['Enable foundry-pf2-import to push shop items.'] },
      }));
    });
    const status = await pushShopManifestToFoundry({ ambaModuleId: 'wgui-shop', items: [{ pack: 'pf2e.equipment-srd', slug: 'dagger', qty: 1 }] }, fetchImpl as typeof fetch, async () => undefined);
    expect(shopPushResultFailed(status)).toBe(true);
    expect(formatShopPushResult(status)).toMatch(/Import failed/);
    expect(formatShopPushResult(status)).toMatch(/foundry-pf2-import/);
  });

  it('polls longer than the old 30s client cap', () => {
    expect(SHOP_PUSH_POLL_MS).toBeGreaterThan(60_000);
  });
});