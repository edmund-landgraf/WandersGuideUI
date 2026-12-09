import { describe, expect, it, vi } from 'vitest';
import { isStoredPublicPortrait, persistFoundryPortraitUrl } from './foundry-portrait';

vi.mock('@pages/phase1/phase1-api', () => ({
  phase1Request: vi.fn(async () => ({ url: 'https://storage.example/storage/v1/object/public/portraits/u1/art.png' })),
}));

describe('foundry portrait persist', () => {
  it('detects portraits already in public storage', () => {
    expect(isStoredPublicPortrait('/portraits/u1/face.png')).toBe(true);
    expect(isStoredPublicPortrait('https://foundry.example/assets/a.png')).toBe(false);
  });

  it('uploads bytes fetched through the relay when direct fetch fails', async () => {
    const png = Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 0]);
    const fetchImpl = vi.fn(async (url: string) => {
      if (String(url).includes('/foundry-relay/v1/asset')) {
        return new Response(JSON.stringify({ mime: 'image/png', data: btoa(String.fromCharCode(...png)) }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      throw new Error('cors');
    });

    const url = await persistFoundryPortraitUrl('https://foundry.example/assets/wanderer.png', {
      relayUrl: 'https://wgui.example',
      foundryOrigin: 'https://foundry.example',
      code: '1111111111111111',
      fetchImpl,
    });

    expect(url).toContain('/storage/v1/object/public/portraits/');
    expect(fetchImpl).toHaveBeenCalled();
  });
});