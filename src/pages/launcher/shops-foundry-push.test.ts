import { describe, expect, it, vi } from 'vitest';
import type { Item } from '@schemas/content';
import {
  DEFAULT_AMBA_ORIGIN,
  LOCAL_AMBA_ORIGIN,
  SHOP_PUSH_IMPORT_MS,
  SHOP_PUSH_LOST_MESSAGE,
  SHOP_PUSH_NO_REPORT_MESSAGE,
  SHOP_PUSH_NOT_PICKED_UP_MESSAGE,
  SHOP_PUSH_POLL_MS,
  ambaApiOrigin,
  shopManifestSkipped,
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
  it('defaults to the production AMBA API host', () => {
    expect(ambaApiOrigin({}, null)).toBe(DEFAULT_AMBA_ORIGIN);
    expect(ambaApiOrigin({}, { hostname: 'wgui.wandersguide.site' })).toBe(DEFAULT_AMBA_ORIGIN);
    expect(DEFAULT_AMBA_ORIGIN).toBe('https://amba.unwhelm.online');
  });

  it('uses loopback AMBA when the page is local and unset', () => {
    expect(ambaApiOrigin({}, { hostname: 'localhost' })).toBe(LOCAL_AMBA_ORIGIN);
    expect(ambaApiOrigin({}, { hostname: '127.0.0.1' })).toBe(LOCAL_AMBA_ORIGIN);
  });

  it('lets VITE_AMBA_ORIGIN switch a local page to production and a deployed page to local', () => {
    expect(ambaApiOrigin({ VITE_AMBA_ORIGIN: DEFAULT_AMBA_ORIGIN }, { hostname: 'localhost' })).toBe(DEFAULT_AMBA_ORIGIN);
    expect(ambaApiOrigin({ VITE_AMBA_ORIGIN: LOCAL_AMBA_ORIGIN }, { hostname: 'wgui.wandersguide.site' })).toBe(LOCAL_AMBA_ORIGIN);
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

  it('asks for a WGUI sign-in on a bare AMBA 401', async () => {
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify({ error: 'Not authenticated' }), { status: 401 }));
    await expect(pushShopManifestToFoundry({}, fetchImpl as typeof fetch)).rejects.toThrow(/Sign in to WGUI/);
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

  const queuedResponse = () => new Response(JSON.stringify({ id: 'push-3', status: 'queued', folder: 'GST 11-23', title: 'Shop' }), { status: 201 });

  it('sends the WGUI session token as a bearer instead of an AMBA cookie', async () => {
    const calls: RequestInit[] = [];
    const fetchImpl = vi.fn(async (_url: string, init?: RequestInit) => {
      calls.push(init ?? {});
      if (init?.method === 'POST') return queuedResponse();
      return new Response(JSON.stringify({ id: 'push-3', status: 'done', folder: 'GST 11-23', title: 'Shop', result: { ok: true, folder: { name: 'GST 11-23' } } }));
    });
    await pushShopManifestToFoundry({ ambaModuleId: 'wgui-shop' }, { fetchImpl: fetchImpl as typeof fetch, wait: async () => undefined, getAccessToken: async () => 'jwt-1' });
    expect(calls).toHaveLength(2);
    for (const init of calls) {
      expect(init.credentials).toBe('omit');
      expect((init.headers as Record<string, string>).Authorization).toBe('Bearer jwt-1');
    }
  });

  it('falls back to the AMBA cookie when WGUI has no session', async () => {
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify({ error: 'x' }), { status: 400 }));
    await expect(pushShopManifestToFoundry({}, { fetchImpl: fetchImpl as typeof fetch, getAccessToken: async () => null })).rejects.toThrow();
    const init = (fetchImpl.mock.calls[0] as unknown as [string, RequestInit])[1];
    expect(init.credentials).toBe('include');
    expect((init.headers as Record<string, string>).Authorization).toBeUndefined();
  });

  it('says the job was lost when AMBA no longer knows it', async () => {
    const fetchImpl = vi.fn(async (_url: string, init?: RequestInit) => (init?.method === 'POST'
      ? queuedResponse()
      : new Response(JSON.stringify({ error: 'AMBA lost this push. Push again.', code: 'job_lost' }), { status: 404 })));
    await expect(pushShopManifestToFoundry({}, { fetchImpl: fetchImpl as typeof fetch, getAccessToken: async () => 't' })).rejects.toThrow(SHOP_PUSH_LOST_MESSAGE);
  });

  it('names an unpaired world', async () => {
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify({ error: 'Your Foundry world is not paired with AMBA. Open the world as GM.', code: 'not_paired' }), { status: 409 }));
    await expect(pushShopManifestToFoundry({}, { fetchImpl: fetchImpl as typeof fetch, getAccessToken: async () => 't' })).rejects.toThrow(/not paired/);
  });

  it('reports progress, then a taken push that never reports back as lost', async () => {
    let clock = 0;
    const statuses: string[] = [];
    const fetchImpl = vi.fn(async (_url: string, init?: RequestInit) => (init?.method === 'POST'
      ? queuedResponse()
      : new Response(JSON.stringify({ id: 'push-3', status: 'taken', folder: 'GST 11-23', title: 'Shop' }))));
    const status = await pushShopManifestToFoundry({}, {
      fetchImpl: fetchImpl as typeof fetch,
      getAccessToken: async () => 't',
      now: () => clock,
      wait: async () => { clock += 60_000; },
      onStatus: (row) => statuses.push(row.status),
    });
    expect(statuses[0]).toBe('queued');
    expect(statuses).toContain('taken');
    expect(status.status).toBe('lost');
    expect(shopPushResultFailed(status)).toBe(true);
    expect(formatShopPushResult(status)).toBe(SHOP_PUSH_NO_REPORT_MESSAGE);
    expect(clock).toBeLessThanOrEqual(SHOP_PUSH_IMPORT_MS + 60_000);
  });

  it('stops waiting when no GM client picks the push up', async () => {
    let clock = 0;
    const fetchImpl = vi.fn(async (_url: string, init?: RequestInit) => (init?.method === 'POST'
      ? queuedResponse()
      : new Response(JSON.stringify({ id: 'push-3', status: 'queued', folder: 'GST 11-23', title: 'Shop' }))));
    await expect(pushShopManifestToFoundry({}, {
      fetchImpl: fetchImpl as typeof fetch,
      getAccessToken: async () => 't',
      now: () => clock,
      wait: async () => { clock += 30_000; },
    })).rejects.toThrow(SHOP_PUSH_NOT_PICKED_UP_MESSAGE);
  });

  it('lists skipped lines and importer errors in the result', () => {
    const skipped = shopManifestSkipped({ skipped: [{ name: 'Mystery Box', status: 'unresolved' }] });
    const done = { id: 'p', status: 'done' as const, folder: 'GST', title: 'Shop', result: { ok: true, folder: { name: 'GST' }, items: [{ action: 'created' }], errors: ['Rope: not in pf2e.equipment-srd'] } };
    const text = formatShopPushResult(done, skipped);
    expect(text).toContain('Folder GST. 1 created');
    expect(text).toContain('Rope: not in pf2e.equipment-srd');
    expect(text).toContain('Not sent (no Foundry match): Mystery Box.');
    const tooOld = { id: 'p', status: 'done' as const, folder: 'GST', title: 'Shop', result: { ok: false, errors: ['foundry-pf2-import 0.1.4 is too old to import shop items. Update it to 0.1.5 or newer.'] } };
    expect(formatShopPushResult(tooOld)).toMatch(/Import failed\. foundry-pf2-import 0\.1\.4 is too old/);
  });
});
