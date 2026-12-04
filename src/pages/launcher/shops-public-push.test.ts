import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ShopStockRow } from './shops-syndicate';
import { ShopDocument } from './shops-public';

vi.mock('../../syndication/store', () => ({
  listOwned: async () => [],
  readPublic: async () => null,
  readPublicFolder: async () => null,
}));
vi.mock('@content/content-store', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@content/content-store')>();
  return {
    ...actual,
    fetchContentById: async () => null,
  };
});
vi.mock('./launcher-header', () => ({ LauncherHeader: () => null }));
vi.mock('./shops-pf2e', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./shops-pf2e')>();
  return {
    ...actual,
    loadShopAonIndex: () => Promise.resolve(new Map()),
    loadShopPriceIndex: () => Promise.resolve(new Map()),
    fetchPf2eEquipmentText: async () => '',
  };
});

const stock: ShopStockRow[] = [{
  id: 1,
  name: 'Dagger',
  level: 1,
  rarity: 'COMMON',
  group: 'WEAPON',
  price: '2 sp',
  quantity: 1,
  bulk: 'L',
  traits: [],
  description: '',
}];

describe('ShopDocument Foundry push visibility', () => {
  let root: Root;
  let host: HTMLDivElement;

  beforeEach(() => {
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
  });

  afterEach(() => {
    act(() => {
      root.unmount();
    });
    host.remove();
  });

  async function renderShop(allowFoundryPush = false) {
    await act(async () => {
      root.render(createElement(ShopDocument, {
        cartKey: 'public-token',
        name: 'Test shop',
        stock,
        homebrew: false,
        allowFoundryPush,
      }));
    });
    await act(async () => undefined);
  }

  it('keeps Export but hides Push on public shop pages', async () => {
    await renderShop(false);
    const text = host.textContent ?? '';
    expect(text).toContain('Export to Foundry');
    expect(text).not.toContain('Push to Foundry');
  });

  it('shows Push when the owner may queue to AMBA', async () => {
    await renderShop(true);
    expect(host.textContent).toContain('Push to Foundry');
  });
});