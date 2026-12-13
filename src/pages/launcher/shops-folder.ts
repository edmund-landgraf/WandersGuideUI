import { publicPath, type SyndicatedNode } from '../../syndication/nodes';
import { folderShopSheetVariant, shopSheetVariant } from './shops-style';
import { SHOP_PUBLIC_PREFIX, type ShopDraft, type ShopPageStyle, type ShopStockRow } from './shops-syndicate';

export function shopFolderPath(id: string) {
  return `/shops/folder/${encodeURIComponent(id)}`;
}

/** One published shop as the anonymous folder view returns it (supabase/syndicated-public-folder.sql). */
export type PublicFolderEntry = {
  id: string;
  name: string;
  public_token: string;
  snapshot: ShopDraft | null;
  published_at: string | null;
  parent_id: string;
  folder_name: string;
};

/** What the folder directory page renders, whether the viewer is the owner or the public. */
export type FolderDirectoryShop = {
  id: string;
  name: string;
  style: ShopPageStyle | undefined;
  stock: ShopStockRow[];
  href: string;
  /** Same key the shop page uses, so a line added here is the same cart line. */
  cartKey: string;
};

export type FolderDirectory = {
  name: string;
  shops: FolderDirectoryShop[];
  /** Owner sees every shop in the folder, drafts included. Public sees published shops only. */
  audience: 'owner' | 'public';
};

function byName(left: { name: string }, right: { name: string }) {
  return left.name.localeCompare(right.name);
}

/** Mirrors syndicated_public_folder_entries: published shops in a published folder only. */
export function publicFolderViewRows(
  folder: Pick<SyndicatedNode<ShopDraft>, 'id' | 'kind' | 'name' | 'published' | 'content_kind'>,
  rows: Array<SyndicatedNode<ShopDraft>>,
): PublicFolderEntry[] {
  if (folder.kind !== 'folder' || !folder.published) return [];
  return rows.flatMap((row) => {
    if (
      row.kind !== 'entry'
      || row.parent_id !== folder.id
      || row.content_kind !== folder.content_kind
      || !row.published
      || !row.public_token
      || !row.snapshot
    ) {
      return [];
    }
    return [{
      id: row.id,
      name: row.name,
      public_token: row.public_token,
      snapshot: row.snapshot,
      published_at: row.published_at,
      parent_id: folder.id,
      folder_name: folder.name,
    }];
  });
}

/** Owner view: every shop in the folder (published or not), linked to the owner draft view. */
export function ownerFolderDirectory(rows: Array<SyndicatedNode<ShopDraft>>, folderId: string): FolderDirectory | null {
  const folder = rows.find((row) => row.id === folderId && row.kind === 'folder');
  if (!folder) return null;
  const shops = rows
    .filter((row) => row.kind === 'entry' && row.parent_id === folderId)
    .sort(byName)
    .map((shop) => ({
      id: shop.id,
      name: shop.name,
      style: shop.draft?.style,
      stock: shop.draft?.stock ?? [],
      href: `/shops/view/${encodeURIComponent(shop.id)}`,
      cartKey: shop.id,
    }));
  return { name: folder.name, shops, audience: 'owner' };
}

/** Public view: only published shops, linked to their existing public /shops/s/{token} pages. */
export function publicFolderDirectory(entries: PublicFolderEntry[]): FolderDirectory | null {
  const published = entries.filter((entry) => entry.public_token && entry.snapshot);
  if (published.length === 0) return null;
  const shops = published
    .slice()
    .sort(byName)
    .map((entry) => ({
      id: entry.id,
      name: entry.name,
      style: entry.snapshot?.style,
      stock: entry.snapshot?.stock ?? [],
      href: publicPath(SHOP_PUBLIC_PREFIX, encodeURIComponent(entry.public_token)),
      cartKey: entry.public_token,
    }));
  return { name: published[0].folder_name, shops, audience: 'public' };
}

export function levelSpan(stock: ShopStockRow[]) {
  if (stock.length === 0) return '—';
  const levels = stock.map((row) => row.level);
  const low = Math.min(...levels);
  const high = Math.max(...levels);
  return low === high ? String(low) : `${low}–${high}`;
}

export function folderUsesHomebrew(shops: Array<Pick<FolderDirectoryShop, 'style'>>) {
  return folderShopSheetVariant(shops) === 'homebrew';
}

export function folderShopVariant(shops: Array<Pick<FolderDirectoryShop, 'style'>>) {
  return folderShopSheetVariant(shops);
}

export function shopStyleToSheetVariant(style: ShopPageStyle | undefined) {
  return shopSheetVariant(style);
}
