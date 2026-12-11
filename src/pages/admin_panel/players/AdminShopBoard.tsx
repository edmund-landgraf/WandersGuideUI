import { Folder, Minus, Plus, Store } from 'lucide-react';
import { useState } from 'react';
import { DndProvider, useDrag, useDrop } from 'react-dnd';
import { HTML5Backend } from 'react-dnd-html5-backend';
import { useQueryClient } from '@tanstack/react-query';
import { shopFolderPath } from '@pages/launcher/shops-folder';
import { isPublishedCampaignOwner, pinPublishedCampaignOwners } from './admin-config';
import { AdminPlayer, AdminShopNode, reassignOwnership, useAdminPlayerShops } from './admin-api';

const SHOP_TYPE = 'admin-shop';
const FOLDER_TYPE = 'admin-folder';

function dndRef<T extends HTMLElement>(connector: (element: T | null) => unknown) {
  return (node: T | null) => {
    connector(node);
  };
}

interface DragItem {
  kind: 'shop' | 'folder';
  id: string;
  label: string;
  fromUserId: string;
}

/** Same two columns as campaign ownership. Shops move onto the published-campaigns account, not a separate user. */
export function AdminShopBoard({ players }: { players: AdminPlayer[] }) {
  const ordered = pinPublishedCampaignOwners(players);
  return (
    <DndProvider backend={HTML5Backend}>
      <div className='grid gap-4 md:grid-cols-2' data-testid='admin-shop-board'>
        <ShopColumn title='From' hint='Drag a shop or a folder.' players={ordered} />
        <ShopColumn title='To' hint='Drop on a player. A folder brings its shops.' players={ordered} />
      </div>
    </DndProvider>
  );
}

function ShopColumn({ title, hint, players }: { title: string; hint: string; players: AdminPlayer[] }) {
  return (
    <section className='flex min-h-0 flex-col border border-p1-border bg-p1-surface'>
      <header className='border-b border-p1-border px-3 py-2'>
        <h2 className='text-sm font-semibold'>{title}</h2>
        <p className='text-xs text-p1-muted'>{hint}</p>
      </header>
      <div className='max-h-[70vh] divide-y divide-p1-border overflow-y-auto'>
        {players.map((player) => (
          <ShopPlayer key={`${title}-${player.user_id}`} player={player} />
        ))}
      </div>
    </section>
  );
}

function ShopPlayer({ player }: { player: AdminPlayer }) {
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const queryClient = useQueryClient();
  const shops = useAdminPlayerShops(player.user_id, open);
  const name = player.display_name ?? 'Unknown User';

  const [{ isOver, canDrop }, drop] = useDrop(() => ({
    accept: [SHOP_TYPE, FOLDER_TYPE],
    canDrop: (item: DragItem) => item.fromUserId !== player.user_id,
    drop: (item: DragItem) => {
      void assign(item);
    },
    collect: (monitor) => ({ isOver: monitor.isOver(), canDrop: monitor.canDrop() }),
  }), [player.user_id, player.display_name]);

  async function assign(item: DragItem) {
    if (item.fromUserId === player.user_id || pending) return;
    const what = item.kind === 'folder' ? `${item.label} and every shop inside it` : item.label;
    if (!window.confirm(`Give ${what} to ${name}?`)) return;
    setPending(true);
    setError(null);
    try {
      await reassignOwnership({ kind: item.kind, id: item.id, to_user_id: player.user_id });
      await queryClient.invalidateQueries({ queryKey: ['admin-list-player-shops'] });
      await queryClient.refetchQueries({ queryKey: ['admin-list-player-shops'] });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not change ownership.');
    } finally {
      setPending(false);
    }
  }

  const nodes = shops.data ?? [];
  const folders = nodes.filter((node) => node.kind === 'folder');
  const folderIds = new Set(folders.map((folder) => folder.id));
  const loose = nodes.filter((node) => node.kind === 'entry' && (!node.parent_id || !folderIds.has(node.parent_id)));

  return (
    <div ref={dndRef(drop)} data-testid='admin-shop-player' className={`${isPublishedCampaignOwner(player) ? 'bg-emerald-900/35' : ''}${isOver && canDrop ? ' bg-p1-hover' : ''}`}>
      <div className='flex w-full items-center gap-3 px-2 py-2'>
        <button type='button' className='icon-button' aria-expanded={open} aria-label={open ? `Collapse ${name}` : `Expand ${name}`} onClick={() => setOpen((value) => !value)}>
          {open ? <Minus size={15} /> : <Plus size={15} />}
        </button>
        <span className='min-w-0 flex-1'>
          <span className='block truncate text-base font-semibold'>{name}</span>
          <span className='block truncate text-xs text-p1-muted'>{isOver && canDrop ? 'Drop to assign' : 'Shops'}</span>
        </span>
      </div>
      {error && <p className='px-10 pb-2 text-sm text-red-400'>{error}</p>}
      {open && (
        <div className='border-t border-p1-border px-8 py-2'>
          {shops.isPending ? (
            <p className='py-2 text-sm text-p1-muted'>Loading…</p>
          ) : shops.error ? (
            <p className='py-2 text-sm text-red-400'>{(shops.error as Error).message}</p>
          ) : !nodes.length ? (
            <p className='py-2 text-sm text-p1-muted'>(no shops)</p>
          ) : (
            <>
              {folders.map((folder) => (
                <FolderBlock key={folder.id} folder={folder} shops={nodes.filter((node) => node.parent_id === folder.id)} ownerId={player.user_id} />
              ))}
              {loose.map((shop) => (
                <ShopCard key={shop.id} shop={shop} ownerId={player.user_id} />
              ))}
            </>
          )}
        </div>
      )}
    </div>
  );
}

function openShopTab(event: { preventDefault: () => void; stopPropagation: () => void }, path: string) {
  event.preventDefault();
  event.stopPropagation();
  window.open(path, '_blank', 'noopener');
}

function FolderBlock({ folder, shops, ownerId }: { folder: AdminShopNode; shops: AdminShopNode[]; ownerId: string }) {
  const [{ isDragging }, drag] = useDrag(() => ({
    type: FOLDER_TYPE,
    item: { kind: 'folder', id: folder.id, label: folder.name, fromUserId: ownerId } satisfies DragItem,
    collect: (monitor) => ({ isDragging: monitor.isDragging() }),
  }), [folder.id, folder.name, ownerId]);
  return (
    <div className={isDragging ? 'opacity-40' : ''}>
      <div ref={dndRef(drag)} className='flex cursor-grab items-center gap-2 py-2' onContextMenu={(event) => openShopTab(event, shopFolderPath(folder.id))}>
        <Folder size={18} className='shrink-0 text-p1-muted' />
        <span className='truncate font-semibold'>{folder.name}</span>
        <span className='text-xs text-p1-muted'>{shops.length} shop{shops.length === 1 ? '' : 's'}</span>
      </div>
      {shops.map((shop) => (
        <ShopCard key={shop.id} shop={shop} ownerId={ownerId} nested />
      ))}
    </div>
  );
}

function ShopCard({ shop, ownerId, nested = false }: { shop: AdminShopNode; ownerId: string; nested?: boolean }) {
  const [{ isDragging }, drag] = useDrag(() => ({
    type: SHOP_TYPE,
    item: { kind: 'shop', id: shop.id, label: shop.name, fromUserId: ownerId } satisfies DragItem,
    collect: (monitor) => ({ isDragging: monitor.isDragging() }),
  }), [shop.id, shop.name, ownerId]);
  return (
    <div ref={dndRef(drag)} className={`flex cursor-grab items-center gap-2 py-1${nested ? ' pl-6' : ''}${isDragging ? ' opacity-40' : ''}`} onContextMenu={(event) => openShopTab(event, `/shops/view/${encodeURIComponent(shop.id)}`)}>
      <Store size={16} className='shrink-0 text-p1-muted' />
      <span className='truncate'>{shop.name}</span>
    </div>
  );
}
