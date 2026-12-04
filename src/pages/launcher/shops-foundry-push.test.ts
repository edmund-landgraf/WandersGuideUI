import { describe, expect, it, vi } from 'vitest';
import { formatShopPushResult, pushShopManifestToFoundry } from './shops-foundry-push';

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
  });

  it('explains a missing Foundry pairing', async () => {
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify({ error: 'Foundry is not paired. Publish from AMBA, then try again.' }), { status: 409 }));
    await expect(pushShopManifestToFoundry({}, fetchImpl as typeof fetch)).rejects.toThrow(/not paired/);
  });
});
