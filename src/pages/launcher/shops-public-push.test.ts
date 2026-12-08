import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ShopStockRow } from './shops-syndicate';
import { ShopDocument, ShopFolderDirectory } from './shops-public';

const listOwnedMock = vi.hoisted(() => vi.fn(async () => [] as unknown[]));
const readPublicFolderMock = vi.hoisted(() => vi.fn(async () => null as unknown));
vi.mock('../../syndication/store', () => ({
  listOwned: listOwnedMock,
  readPublic: async () => null,
  readPublicFolder: readPublicFolderMock,
}));
vi.mock('@content/content-store', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@content/content-store')>();
  return {
    ...actual,
    fetchContentById: async () => null,
  };
});
vi.mock('./launcher-header', () => ({ LauncherHeader: () => null }));
const pushMock = vi.hoisted(() => vi.fn());
vi.mock('./shops-foundry-push', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./shops-foundry-push')>();
  return { ...actual, pushShopManifestToFoundry: pushMock };
});
vi.mock('./shops-export', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./shops-export')>();
  return { ...actual, loadShopFoundryLookup: async () => null };
});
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
    listOwnedMock.mockReset();
    listOwnedMock.mockResolvedValue([]);
    readPublicFolderMock.mockReset();
    readPublicFolderMock.mockResolvedValue(null);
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
    expect(host.textContent).toContain('Make loot actor');
    expect(host.textContent).toContain('Delete loot actor');
  });

  it('upserts the shop loot actor from the detail page', async () => {
    pushMock.mockReset();
    pushMock.mockResolvedValue({
      id: 'p1',
      status: 'done',
      folder: "Wanderer's Guide Shops",
      title: 'Test shop',
      result: { ok: true, actor: { action: 'created', name: 'Test shop' } },
    });
    await renderShop(true);
    await act(async () => {
      button('Make loot actor').click();
    });
    await act(async () => undefined);
    const sent = pushMock.mock.calls[0][0] as { lootActor: string; shopKey: string; actorFolder: string; folder: string; itemFolder: string };
    expect(sent.lootActor).toBe('upsert');
    expect(sent.shopKey).toBe('public-token');
    expect(sent.actorFolder).toBe("Wanderer's Guide Shops");
    expect(sent.folder).toBe("Wanderer's Guide Shops");
    expect(sent.itemFolder).toBe('Test shop');
    expect(host.textContent).toContain('Loot actor created');
  });

  it('pushes from the page without opening the import script', async () => {
    pushMock.mockReset();
    pushMock.mockResolvedValue({
      id: 'p1',
      status: 'done',
      folder: 'Test shop',
      title: 'Test shop',
      result: { ok: true, folder: { name: 'Test shop' }, items: [{ action: 'created' }] },
    });
    await renderShop(true);
    await act(async () => {
      button('Push to Foundry').click();
    });
    await act(async () => undefined);
    expect(host.textContent).not.toContain('Foundry import script');
    expect(pushMock).toHaveBeenCalledTimes(1);
    expect(host.textContent).toMatch(/1 created/);
  });

  function button(label: string, index = 0) {
    const found = [...host.querySelectorAll('button')].filter((node) => node.textContent?.trim() === label);
    const target = found[index];
    if (!target) throw new Error(`No ${label} button`);
    return target;
  }

  async function openDialogAndPush() {
    await act(async () => {
      button('Export to Foundry').click();
    });
    await act(async () => undefined);
    expect(host.textContent).toContain('Foundry import script');
    expect(button('Copy')).toBeTruthy();
    await act(async () => {
      button('Push to Foundry').click();
    });
    await act(async () => undefined);
  }

  it('pushes the dialog manifest and shows the Foundry result', async () => {
    pushMock.mockReset();
    pushMock.mockImplementation(async (manifest: { folder: string }, options: { onStatus?: (s: unknown) => void }) => {
      options.onStatus?.({ id: 'p1', status: 'taken', folder: manifest.folder, title: 'Test shop' });
      return {
        id: 'p1',
        status: 'done',
        folder: manifest.folder,
        title: 'Test shop',
        result: { ok: true, folder: { name: manifest.folder }, items: [{ action: 'created' }, { action: 'updated' }] },
      };
    });
    await renderShop(true);
    await openDialogAndPush();
    expect(pushMock).toHaveBeenCalledTimes(1);
    const sent = pushMock.mock.calls[0][0];
    const script = (host.querySelector('textarea') as HTMLTextAreaElement).value;
    expect(JSON.stringify(sent, null, 2)).toBe(script);
    expect(host.textContent).toMatch(/1 created\. 1 updated/);
    expect(host.textContent).toContain(`Folder ${sent.folder}`);
  });

  it('shows a lost job or an unpaired world as a failure', async () => {
    pushMock.mockReset();
    pushMock.mockRejectedValue(new Error('AMBA lost this push (it restarted or the push expired). Push again.'));
    await renderShop(true);
    await openDialogAndPush();
    expect(host.textContent).toContain('AMBA lost this push');
    expect(host.querySelector('p.text-red-300')).not.toBeNull();
  });
});

describe('folder directory Foundry actions', () => {
  let root: Root;
  let host: HTMLDivElement;

  beforeEach(() => {
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    listOwnedMock.mockReset();
  });

  afterEach(() => {
    act(() => {
      root.unmount();
    });
    host.remove();
  });

  const folderRows = [
    {
      id: 'kerse',
      user_id: 'owner',
      content_kind: 'shop',
      kind: 'folder',
      name: 'Kerse',
      parent_id: null,
      draft: null,
      published: true,
      public_token: null,
      snapshot: null,
      published_at: null,
    },
  ];

  async function renderFolder() {
    listOwnedMock.mockResolvedValue(folderRows);
    await act(async () => {
      root.render(createElement(ShopFolderDirectory, { id: 'kerse' }));
    });
    await act(async () => undefined);
  }

  it('offers loot actor buttons on each owned shop', async () => {
    listOwnedMock.mockResolvedValue([
      ...folderRows,
      {
        id: 'arena',
        user_id: 'owner',
        content_kind: 'shop',
        kind: 'entry',
        name: "Fighters' Exchange",
        parent_id: 'kerse',
        draft: { stock },
        published: true,
        public_token: 'tok',
        snapshot: { stock },
        published_at: null,
      },
    ]);
    pushMock.mockReset();
    pushMock.mockResolvedValue({
      id: 'p1',
      status: 'done',
      folder: "Wanderer's Guide Shops",
      title: "Fighters' Exchange",
      result: { ok: true, actor: { action: 'deleted' } },
    });
    await act(async () => {
      root.render(createElement(ShopFolderDirectory, { id: 'kerse' }));
    });
    await act(async () => undefined);
    expect(host.textContent).toContain('Loot');
    expect(host.textContent).toContain('Delete loot');
    const deleteButton = [...host.querySelectorAll('button')].find((node) => node.textContent?.trim() === 'Delete loot');
    if (!deleteButton) throw new Error('No Delete loot button');
    await act(async () => {
      deleteButton.click();
    });
    await act(async () => undefined);
    const sent = pushMock.mock.calls[0][0] as { lootActor: string; shopKey: string };
    expect(sent.lootActor).toBe('delete');
    expect(sent.shopKey).toBe('arena');
    expect(host.textContent).toContain('Loot actor deleted');
  });

  it('shows Export and Push for the folder owner', async () => {
    await renderFolder();
    const text = host.textContent ?? '';
    expect(text).toContain('Export to Foundry');
    expect(text).toContain('Push to Foundry');
  });

  it('keeps Export and hides Push on a public folder page', async () => {
    listOwnedMock.mockResolvedValue([]);
    readPublicFolderMock.mockResolvedValue([{
      id: 'arena',
      name: "Fighters' Exchange",
      public_token: 'tok',
      snapshot: { stock: [] },
      published_at: null,
      parent_id: 'kerse',
      folder_name: 'Kerse',
    }]);
    await act(async () => {
      root.render(createElement(ShopFolderDirectory, { id: 'kerse' }));
    });
    await act(async () => undefined);
    const text = host.textContent ?? '';
    expect(text).toContain('Export to Foundry');
    expect(text).not.toContain('Push to Foundry');
  });
});
