import { describe, expect, it } from 'vitest';
import type { SyndicatedNode } from '../../syndication/nodes';
import { folderUsesHomebrew, levelSpan, ownerFolderDirectory, publicFolderDirectory, publicFolderViewRows, shopFolderPath, type PublicFolderEntry } from './shops-folder';
import type { ShopDraft, ShopStockRow } from './shops-syndicate';

function stock(...levels: number[]): ShopStockRow[] {
  return levels.map((level, index) => ({
    id: index,
    name: `Item ${index}`,
    level,
    rarity: 'common',
    group: 'Gear',
    price: '1 gp',
    bulk: 'L',
    traits: [],
    description: '',
  }));
}

function draft(levels: number[], style?: ShopDraft['style']): ShopDraft {
  return { preset: 'general', settlement: 'village', markup: 1, style, stock: stock(...levels) } as unknown as ShopDraft;
}

function node(partial: Partial<SyndicatedNode<ShopDraft>> & Pick<SyndicatedNode<ShopDraft>, 'id' | 'kind' | 'name'>): SyndicatedNode<ShopDraft> {
  return {
    user_id: 'owner',
    content_kind: 'shop',
    parent_id: null,
    draft: null,
    published: false,
    public_token: null,
    snapshot: null,
    published_at: null,
    ...partial,
  };
}

const folder = node({ id: 'kerse', kind: 'folder', name: 'Kerse' });
const rows = [
  folder,
  node({ id: 'b', kind: 'entry', name: 'B Shop', parent_id: 'kerse', draft: draft([1, 3]), published: true, public_token: 'tok-b', snapshot: draft([1, 3]) }),
  node({ id: 'a', kind: 'entry', name: 'A Shop', parent_id: 'kerse', draft: draft([2]), published: true, public_token: 'tok_a', snapshot: draft([2]) }),
  node({ id: 'draft', kind: 'entry', name: 'Unpublished', parent_id: 'kerse', draft: draft([5]) }),
  node({ id: 'other', kind: 'entry', name: 'Elsewhere', parent_id: 'other-folder', draft: draft([1]) }),
];

describe('owner folder directory', () => {
  it('lists every shop in the folder, drafts included, sorted, linked to the owner view', () => {
    const directory = ownerFolderDirectory(rows, 'kerse');
    expect(directory?.audience).toBe('owner');
    expect(directory?.name).toBe('Kerse');
    expect(directory?.shops.map((shop) => shop.name)).toEqual(['A Shop', 'B Shop', 'Unpublished']);
    expect(directory?.shops.map((shop) => shop.href)).toEqual(['/shops/view/a', '/shops/view/b', '/shops/view/draft']);
  });

  it('is null when the folder is not in the viewer\'s own rows', () => {
    expect(ownerFolderDirectory([], 'kerse')).toBeNull();
    expect(ownerFolderDirectory(rows, 'a')).toBeNull();
  });
});

describe('public folder directory', () => {
  const entry = (id: string, name: string, token: string, levels: number[]): PublicFolderEntry => ({
    id,
    name,
    public_token: token,
    snapshot: draft(levels),
    published_at: null,
    parent_id: 'kerse',
    folder_name: 'Kerse',
  });

  it('lists published shops sorted by name and links each to its public /shops/s/{token} page', () => {
    const directory = publicFolderDirectory([entry('b', 'B Shop', 'tok-b', [1, 3]), entry('a', 'A Shop', 'tok_a', [2])]);
    expect(directory?.audience).toBe('public');
    expect(directory?.name).toBe('Kerse');
    expect(directory?.shops.map((shop) => [shop.name, shop.href, shop.cartKey])).toEqual([
      ['A Shop', '/shops/s/tok_a', 'tok_a'],
      ['B Shop', '/shops/s/tok-b', 'tok-b'],
    ]);
    expect(directory?.shops.map((shop) => levelSpan(shop.stock))).toEqual(['2', '1–3']);
  });

  it('never shows an entry without a token or snapshot, and is null when nothing is published', () => {
    const unpublished = { ...entry('x', 'X', 'tok-x', [1]), snapshot: null };
    expect(publicFolderDirectory([unpublished])).toBeNull();
    expect(publicFolderDirectory([])).toBeNull();
    expect(publicFolderDirectory([unpublished, entry('a', 'A Shop', 'tok_a', [2])])?.shops).toHaveLength(1);
  });
});

describe('folder helpers', () => {
  it('spans levels and picks the homebrew page style by majority', () => {
    expect(levelSpan([])).toBe('—');
    expect(folderUsesHomebrew([{ style: 'homebrew-v3' }, { style: undefined }])).toBe(true);
    expect(folderUsesHomebrew([{ style: 'homebrew-v3' }, { style: undefined }, { style: 'default' }])).toBe(false);
    expect(folderUsesHomebrew([])).toBe(false);
  });
});

describe('public folder view rows', () => {
  it('is empty when the folder is unpublished, even if every child shop is published', () => {
    const entries = publicFolderViewRows(folder, rows);
    expect(folder.published).toBe(false);
    expect(entries).toEqual([]);
    expect(publicFolderDirectory(entries)).toBeNull();
  });

  it('lists published children and hides drafts when the folder is published', () => {
    const publishedFolder = { ...folder, published: true };
    const directory = publicFolderDirectory(publicFolderViewRows(publishedFolder, rows));
    expect(directory?.audience).toBe('public');
    expect(directory?.name).toBe('Kerse');
    expect(directory?.shops.map((shop) => shop.name)).toEqual(['A Shop', 'B Shop']);
    expect(directory?.shops.some((shop) => shop.name === 'Unpublished')).toBe(false);
    expect(directory?.shops.some((shop) => shop.name === 'Elsewhere')).toBe(false);
  });

  it('still shows every shop, including drafts, to the owner if the folder is unpublished', () => {
    expect(folder.published).toBe(false);
    expect(ownerFolderDirectory(rows, 'kerse')?.shops.map((shop) => shop.name)).toEqual(['A Shop', 'B Shop', 'Unpublished']);
  });

  it('uses /shops/folder/{id} as the folder page path', () => {
    expect(shopFolderPath('eb32c84a-597b-425c-ab8e-eae9ae90dfd1')).toBe('/shops/folder/eb32c84a-597b-425c-ab8e-eae9ae90dfd1');
  });
});
