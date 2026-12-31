import { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import type { SyndicatedNode } from '../../syndication/nodes';
import { deleteOwned, insertNode, listOwned, moveNode, patchOwnedDraft, publishOwned, unpublishOwned, updateOwned, updateOwnedSnapshot } from '../../syndication/store';
import { LauncherHeader } from './launcher-header';
import { shopFolderPath } from './shops-folder';
import { readGroupingsPreference, writeGroupingsPreference } from './shops-public';
import { resolveShopPageStyle, ShopPageStyleToggle } from './shops-style';
import { hydrateShopDraft, SHOP_CONTENT_KIND, shopPublicUrl, shopTraceStart, type ShopDraft } from './shops-syndicate';

type ShopNode = SyndicatedNode<ShopDraft>;

async function shopReadyToPublish(shop: ShopNode) {
  if (!shop.draft) throw new Error('Nothing to publish.');
  const draft = await hydrateShopDraft(shop.draft);
  if (draft === shop.draft) return shop;
  return updateOwned(shop, { draft });
}

export function ShopsLibrary({ embedded = false }: { embedded?: boolean }) {
  const [rows, setRows] = useState<ShopNode[]>([]);
  const [folderName, setFolderName] = useState('');
  const [error, setError] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(true);
  const [dropTarget, setDropTarget] = useState<string | null>(null);
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');
  const [libraryTab, setLibraryTab] = useState<'folders' | 'shops'>('folders');
  const [useGroupings, setUseGroupings] = useState(readGroupingsPreference);
  const reload = async () => {
    const done = shopTraceStart('library list');
    const rows = (await listOwned(SHOP_CONTENT_KIND)) as ShopNode[];
    done({ rows: rows.length });
    setRows(rows);
  };

  useEffect(() => {
    void reload().catch((cause: unknown) => {
      console.error('[wgui shops] library list failed', cause);
      setError(cause instanceof Error ? cause.message : 'Could not load shops.');
    }).finally(() => setBusy(false));
  }, []);

  useEffect(() => {
    const previousCursor = document.body.style.cursor;
    document.body.style.cursor = busy ? 'wait' : previousCursor;
    return () => {
      document.body.style.cursor = previousCursor;
    };
  }, [busy]);

  const folders = rows.filter((row) => row.kind === 'folder');
  const shops = rows.filter((row) => row.kind === 'entry');
  const run = async (work: () => Promise<unknown>, done: string) => {
    setBusy(true);
    setError('');
    setNote('');
    try {
      await work();
      await reload();
      setNote(done);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not update this shop.');
    } finally {
      setBusy(false);
    }
  };
  const folderTreeProps = {
    folders,
    shops,
    showRoot: true as const,
    busy,
    dropTarget,
    renamingId,
    renameDraft,
    onRenameDraft: setRenameDraft,
    onStartRename: (folder: ShopNode) => {
      setRenamingId(folder.id);
      setRenameDraft(folder.name);
    },
    onCancelRename: () => setRenamingId(null),
    onCommitRename: (folder: ShopNode) => {
      const name = renameDraft.trim();
      if (!name || name === folder.name) {
        setRenamingId(null);
        return;
      }
      void run(async () => {
        await updateOwned(folder, { name });
        setRenamingId(null);
      }, 'Folder renamed.');
    },
    onPublishFolder: (folder: ShopNode) => {
      void run(() => publishOwned(folder), 'Published.');
    },
    onUnpublishFolder: (folder: ShopNode) => {
      void run(() => unpublishOwned(folder), 'Unpublished. The public link is off.');
    },
    onDeleteFolder: (folder: ShopNode) => {
      const inside = shops.filter((shop) => shop.parent_id === folder.id);
      const extra = inside.length ? ` ${inside.length} shop${inside.length === 1 ? '' : 's'} inside will be deleted too.` : '';
      if (!window.confirm(`Delete folder “${folder.name}”?${extra}`)) return;
      void run(() => deleteOwned(folder.id), 'Folder deleted.');
    },
    onStartRenameShop: (shop: ShopNode) => {
      setRenamingId(shop.id);
      setRenameDraft(shop.name);
    },
    onCommitRenameShop: (shop: ShopNode) => {
      const name = renameDraft.trim();
      if (!name || name === shop.name) {
        setRenamingId(null);
        return;
      }
      void run(async () => {
        await updateOwned(shop, { name });
        setRenamingId(null);
      }, 'Shop renamed.');
    },
    onDeleteShop: (shop: ShopNode) => {
      const published = shop.published ? ' The public link will stop working.' : '';
      if (!window.confirm(`Delete “${shop.name}”?${published}`)) return;
      void run(() => deleteOwned(shop.id), 'Deleted.');
    },
    onDragTarget: setDropTarget,
    onDropShop: (folderId: string, folderName: string, shopId: string) => {
      const shop = shops.find((row) => row.id === shopId);
      if (!shop) return;
      const parentId = folderId || null;
      if ((shop.parent_id ?? null) === parentId) return;
      void run(() => moveNode(shop, parentId), parentId ? `Moved to ${folderName}.` : 'Moved to Root.');
    },
  };
  const libraryTabClass = (active: boolean) =>
    `rounded-t-lg px-4 py-2 text-sm ${active ? 'bg-white/10 text-foreground' : 'text-muted-foreground'}`;

  const library = (
    <>
            {!embedded && (
              <div>
                <h1 className='font-heading text-4xl text-foreground'>Saved shops</h1>
                <p className='mt-3 max-w-xl text-sm leading-6 text-muted-foreground'>
                  Publish a shop to share a snapshot. Update replaces that snapshot and keeps the same link. Publish a folder to share its /shops/folder/ page; unpublish turns that page off. Shops inside are published separately.
                </p>
              </div>
            )}
            {error && <p className='text-sm text-red-300'>{error}</p>}
            {note && <p className='text-sm text-muted-foreground'>{note}</p>}
            <div className='overflow-hidden rounded-xl bg-white/5 ring-1 ring-white/20' aria-busy={busy}>
              <div className='flex flex-wrap items-center gap-1 border-b border-white/10 px-3 pt-3' role='tablist' aria-label='Saved library'>
                <button className={libraryTabClass(libraryTab === 'folders')} type='button' role='tab' aria-selected={libraryTab === 'folders'} onClick={() => setLibraryTab('folders')}>
                  Folders
                </button>
                <button className={libraryTabClass(libraryTab === 'shops')} type='button' role='tab' aria-selected={libraryTab === 'shops'} onClick={() => setLibraryTab('shops')}>
                  Shops
                </button>
                {libraryTab === 'shops' && (
                  <label className='mb-2 ml-auto flex items-center gap-2 pr-2 text-sm text-muted-foreground'>
                    <input
                      type='checkbox'
                      checked={useGroupings}
                      onChange={(event) => {
                        writeGroupingsPreference(event.target.checked);
                        setUseGroupings(event.target.checked);
                      }}
                    />
                    Use groupings
                  </label>
                )}
              </div>
              {libraryTab === 'folders' ? (
                <div className='grid gap-4 p-4' role='tabpanel'>
                  <form
                    className='flex flex-wrap items-end gap-3'
                    onSubmit={(event) => {
                      event.preventDefault();
                      const name = folderName.trim();
                      if (!name) return;
                      void run(async () => {
                        await insertNode({ content_kind: SHOP_CONTENT_KIND, kind: 'folder', name, parent_id: null, draft: null });
                        setFolderName('');
                      }, 'Folder created.');
                    }}
                  >
                    <label className='grid gap-2 text-sm text-muted-foreground'>
                      New folder
                      <input
                        className='rounded-lg bg-card px-3 py-2 text-foreground ring-1 ring-white/15'
                        value={folderName}
                        onChange={(event) => setFolderName(event.target.value)}
                      />
                    </label>
                    <button className='rounded-lg bg-card px-4 py-2 text-sm text-foreground ring-1 ring-white/15' type='submit' disabled={busy}>
                      Create folder
                    </button>
                  </form>
                  <FolderTree {...folderTreeProps} panel />
                </div>
              ) : (
                <div role='tabpanel'>
                  <ShopsTable
                    shops={shops}
                    folders={folders}
                    busy={busy}
                    useGroupings={useGroupings}
                    run={run}
                  />
                </div>
              )}
            </div>
    </>
  );

  if (embedded) return library;

  return (
    <div className='dark min-h-screen bg-background font-sans text-foreground antialiased'>
      <div className='bg-pattern' />
      <main className='relative z-10 min-h-screen bg-radial from-gray-800 to-gray-900'>
        <LauncherHeader />
        <section className='px-8 pt-10 pb-16'>
          <div className='mx-auto grid max-w-6xl gap-6'>
            {library}
          </div>
        </section>
      </main>
    </div>
  );
}

function ShopsTable({
  shops,
  folders,
  busy,
  useGroupings,
  run,
}: {
  shops: ShopNode[];
  folders: ShopNode[];
  busy: boolean;
  useGroupings: boolean;
  run: (work: () => Promise<unknown>, done: string) => Promise<void>;
}) {
  const sortedShops = useMemo(
    () => [...shops].sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' })),
    [shops],
  );
  const shopGroups = useMemo(() => {
    const byFolder = (parentId: string) =>
      sortedShops.filter((shop) => (shop.parent_id ?? '') === parentId);
    const rootShops = byFolder('');
    return [
      ...(rootShops.length > 0 ? [{ id: '', name: 'Root', shops: rootShops }] : []),
      ...[...folders]
        .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }))
        .map((folder) => ({ id: folder.id, name: folder.name, shops: byFolder(folder.id) }))
        .filter((group) => group.shops.length > 0),
    ];
  }, [sortedShops, folders]);

  const tableHead = (
    <thead className='text-muted-foreground'>
      <tr>
        <th className='px-2 py-1.5 font-medium'>Name</th>
        <th className='px-2 py-1.5 font-medium'>Folder</th>
        <th className='px-2 py-1.5 font-medium'>Status</th>
        <th className='px-2 py-1.5 font-medium'>Style</th>
        <th className='px-2 py-1.5 font-medium'>Actions</th>
        <th className='px-2 py-1.5 font-medium'>External link</th>
      </tr>
    </thead>
  );

  const rowProps = { folders, busy, run };

  if (shops.length === 0) {
    return (
      <div className='overflow-x-auto p-4'>
        <p className='text-sm text-muted-foreground'>No saved shops yet.</p>
      </div>
    );
  }

  if (!useGroupings) {
    return (
      <div className='overflow-x-auto'>
        <table className='w-full text-left text-xs leading-tight'>
          {tableHead}
          <tbody>
            {sortedShops.map((shop) => (
              <ShopTableRow key={shop.id} shop={shop} {...rowProps} />
            ))}
          </tbody>
        </table>
      </div>
    );
  }

  return (
    <div>
      {shopGroups.map((group) => (
        <details className='group border-t border-white/10 open:bg-white/[0.02]' key={group.id || 'root'} open>
          <summary className='cursor-pointer list-none px-4 py-2 text-xs font-medium uppercase tracking-wide text-muted-foreground marker:content-none [&::-webkit-details-marker]:hidden'>
            <span className='mr-2 inline-block w-3 transition-transform group-open:rotate-90' aria-hidden>▸</span>
            {group.name}
            <span className='ml-2 normal-case tracking-normal'>{group.shops.length}</span>
          </summary>
          <div className='overflow-x-auto'>
            <table className='w-full text-left text-xs leading-tight'>
              {tableHead}
              <tbody>
                {group.shops.map((shop) => (
                  <ShopTableRow key={shop.id} shop={shop} {...rowProps} />
                ))}
              </tbody>
            </table>
          </div>
        </details>
      ))}
    </div>
  );
}

function ShopTableRow({
  shop,
  folders,
  busy,
  run,
}: {
  shop: ShopNode;
  folders: ShopNode[];
  busy: boolean;
  run: (work: () => Promise<unknown>, done: string) => Promise<void>;
}) {
  return (
    <tr className='border-t border-white/10'>
      <td className='max-w-[14rem] px-2 py-1'>
        <a
          className='cursor-grab underline active:cursor-grabbing'
          href={`/shops?id=${encodeURIComponent(shop.id)}`}
          draggable
          onDragStart={(event) => {
            event.dataTransfer.setData('application/x-wgui-shop', shop.id);
            event.dataTransfer.effectAllowed = 'move';
          }}
        >
          {shop.name}
        </a>
      </td>
      <td className='px-2 py-1'>
        <select
          className='max-w-[9rem] rounded bg-card px-1.5 py-0.5 text-xs text-foreground ring-1 ring-white/15'
          value={shop.parent_id ?? ''}
          disabled={busy}
          onChange={(event) => {
            const parentId = event.target.value || null;
            void run(() => moveNode(shop, parentId), 'Folder updated.');
          }}
        >
          <option value=''>Root</option>
          {folders.map((folder) => (
            <option key={folder.id} value={folder.id}>{folder.name}</option>
          ))}
        </select>
      </td>
      <td className='whitespace-nowrap px-2 py-1'>{shop.published ? 'Published' : 'Draft'}</td>
      <td className='px-2 py-1'>
        <ShopPageStyleToggle
          size='sm'
          disabled={busy || !shop.draft}
          value={resolveShopPageStyle(shop.draft?.style)}
          onChange={(style) => {
            void run(() => patchOwnedDraft(shop, { style }), 'Style updated.');
          }}
        />
      </td>
      <td className='whitespace-nowrap px-2 py-1'>
        <div className='flex items-center gap-0.5'>
          {shop.published ? (
            <>
              <button className='shop-action' type='button' disabled={busy} onClick={() => void run(async () => updateOwnedSnapshot(await shopReadyToPublish(shop)), 'Snapshot updated. The public link is unchanged.')}>
                Update
              </button>
              <button className='shop-action' type='button' disabled={busy} onClick={() => void run(() => unpublishOwned(shop), 'Unpublished. The public link is off.')}>
                Unpublish
              </button>
            </>
          ) : (
            <button className='shop-action' type='button' disabled={busy} onClick={() => void run(async () => publishOwned(await shopReadyToPublish(shop)), 'Published.')}>
              Publish
            </button>
          )}
          <button
            className='shop-action'
            type='button'
            disabled={busy}
            onClick={() => {
              const published = shop.published ? ' The public link will stop working.' : '';
              if (!window.confirm(`Delete “${shop.name}”?${published}`)) return;
              void run(() => deleteOwned(shop.id), 'Deleted.');
            }}
          >
            Delete
          </button>
        </div>
      </td>
      <td className='max-w-[16rem] px-2 py-1'>
        <a className='underline' href={`/shops/view/${encodeURIComponent(shop.id)}`} target='_blank' rel='noreferrer'>
          Preview
        </a>
        {shop.published && shop.public_token ? (
          <>
            {' · '}
            <a
              className='underline'
              href={shopPublicUrl(shop.public_token)}
              target='_blank'
              rel='noreferrer'
              title={shopPublicUrl(shop.public_token)}
            >
              <span className='inline-block max-w-[12rem] truncate align-bottom'>
                {shopPublicUrl(shop.public_token)}
              </span>
            </a>
          </>
        ) : null}
      </td>
    </tr>
  );
}

function FolderTree({
  folders,
  shops,
  showRoot,
  busy,
  dropTarget,
  renamingId,
  renameDraft,
  onRenameDraft,
  onStartRename,
  onCancelRename,
  onCommitRename,
  onPublishFolder,
  onUnpublishFolder,
  onDeleteFolder,
  onStartRenameShop,
  onCommitRenameShop,
  onDeleteShop,
  onDragTarget,
  onDropShop,
  panel = false,
}: {
  folders: ShopNode[];
  shops: ShopNode[];
  showRoot: boolean;
  busy: boolean;
  panel?: boolean;
  dropTarget: string | null;
  renamingId: string | null;
  renameDraft: string;
  onRenameDraft: (value: string) => void;
  onStartRename: (folder: ShopNode) => void;
  onCancelRename: () => void;
  onCommitRename: (folder: ShopNode) => void;
  onPublishFolder: (folder: ShopNode) => void;
  onUnpublishFolder: (folder: ShopNode) => void;
  onDeleteFolder: (folder: ShopNode) => void;
  onStartRenameShop: (shop: ShopNode) => void;
  onCommitRenameShop: (shop: ShopNode) => void;
  onDeleteShop: (shop: ShopNode) => void;
  onDragTarget: (id: string | null) => void;
  onDropShop: (folderId: string, folderName: string, shopId: string) => void;
}) {
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(() => new Set());
  const [menu, setMenu] = useState<{ x: number; y: number; shop: ShopNode } | null>(null);

  useEffect(() => {
    if (!menu) return;
    const close = () => setMenu(null);
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') close();
    };
    window.addEventListener('click', close);
    window.addEventListener('contextmenu', close);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('click', close);
      window.removeEventListener('contextmenu', close);
      window.removeEventListener('keydown', onKey);
    };
  }, [menu]);
  const branches = [
    ...(showRoot ? [{ id: '', name: 'Root', node: null as ShopNode | null }] : []),
    ...folders.map((folder) => ({ id: folder.id, name: folder.name, node: folder })),
  ];
  const inner = (
    <>
      <ul className='grid gap-1'>
        {branches.map((branch) => {
          const children = shops.filter((shop) => (shop.parent_id ?? '') === branch.id);
          const open = !collapsed.has(branch.id);
          return (
            <li key={branch.id || 'root'}>
              <div
                className={`flex items-center gap-2 rounded-lg px-2 py-1.5 text-sm ring-1 ${dropTarget === branch.id ? 'bg-white/15 ring-white/50' : 'bg-card ring-white/15'}`}
                onDragOver={(event) => {
                  if (!event.dataTransfer.types.includes('application/x-wgui-shop')) return;
                  event.preventDefault();
                  event.dataTransfer.dropEffect = 'move';
                  onDragTarget(branch.id);
                }}
                onDragLeave={() => onDragTarget(dropTarget === branch.id ? null : dropTarget)}
                onDrop={(event) => {
                  event.preventDefault();
                  onDragTarget(null);
                  const shopId = event.dataTransfer.getData('application/x-wgui-shop');
                  if (shopId) onDropShop(branch.id, branch.name, shopId);
                }}
              >
                <button
                  className='text-muted-foreground'
                  type='button'
                  aria-expanded={open}
                  aria-label={`${open ? 'Collapse' : 'Expand'} ${branch.name}`}
                  onClick={() => {
                    setCollapsed((current) => {
                      const next = new Set(current);
                      if (next.has(branch.id)) next.delete(branch.id);
                      else next.add(branch.id);
                      return next;
                    });
                  }}
                >
                  {open ? '▾' : '▸'}
                </button>
                {branch.node && renamingId === branch.node.id ? (
                  <input
                    className='min-w-0 flex-1 rounded bg-background px-2 py-1 text-foreground ring-1 ring-white/20'
                    value={renameDraft}
                    autoFocus
                    onChange={(event) => onRenameDraft(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter') onCommitRename(branch.node!);
                      if (event.key === 'Escape') onCancelRename();
                    }}
                  />
                ) : (
                  <span className='min-w-0 flex-1 truncate'>
                    {branch.name}
                  </span>
                )}
                <span className='text-xs text-muted-foreground'>{children.length}</span>
                {branch.node && renamingId === branch.node.id ? (
                  <>
                    <button className='text-xs underline' type='button' disabled={busy} onClick={() => onCommitRename(branch.node!)}>Save</button>
                    <button className='text-xs underline' type='button' onClick={onCancelRename}>Cancel</button>
                  </>
                ) : branch.node ? (
                  <>
                    <a className='text-xs underline' href={shopFolderPath(branch.node.id)} target='_blank' rel='noreferrer' title={branch.node.published ? 'Published link' : 'Preview'}>View</a>
                    {branch.node.published ? (
                      <button className='text-xs underline' type='button' disabled={busy} onClick={() => onUnpublishFolder(branch.node!)}>Unpublish</button>
                    ) : (
                      <button className='text-xs underline' type='button' disabled={busy} onClick={() => onPublishFolder(branch.node!)}>Publish</button>
                    )}
                    <button className='text-xs underline' type='button' disabled={busy} onClick={() => onStartRename(branch.node!)}>Rename</button>
                    <button className='text-xs underline' type='button' disabled={busy} onClick={() => onDeleteFolder(branch.node!)}>Delete</button>
                  </>
                ) : null}
              </div>
              {open && children.length > 0 && (
                <ul className='ml-6 border-l border-white/15 py-1 pl-3'>
                  {children.map((shop) => (
                    <li key={shop.id} className='truncate py-0.5 text-sm text-muted-foreground'>
                      {renamingId === shop.id ? (
                        <input
                          className='w-full rounded bg-background px-2 py-0.5 text-foreground ring-1 ring-white/20'
                          value={renameDraft}
                          autoFocus
                          onChange={(event) => onRenameDraft(event.target.value)}
                          onKeyDown={(event) => {
                            if (event.key === 'Enter') event.currentTarget.blur();
                            if (event.key === 'Escape') {
                              event.currentTarget.dataset.cancel = '1';
                              onCancelRename();
                            }
                          }}
                          onBlur={(event) => {
                            if (event.currentTarget.dataset.cancel) return;
                            onCommitRenameShop(shop);
                          }}
                        />
                      ) : (
                        <>
                          <a
                            className='underline'
                            href={`/shops?id=${encodeURIComponent(shop.id)}`}
                            onContextMenu={(event) => {
                              event.preventDefault();
                              event.stopPropagation();
                              setMenu({ x: event.clientX, y: event.clientY, shop });
                            }}
                          >
                            {shop.name}
                          </a>
                          {' '}
                          <a
                            href={shop.published && shop.public_token ? shopPublicUrl(shop.public_token) : `/shops/view/${encodeURIComponent(shop.id)}`}
                            target='_blank'
                            rel='noreferrer'
                            title={shop.published && shop.public_token ? 'Published link' : 'Preview'}
                            onClick={(event) => event.stopPropagation()}
                          >
                            (link)
                          </a>
                        </>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </li>
          );
        })}
      </ul>
      {menu && createPortal(
        <div
          className='fixed z-50 min-w-32 rounded-lg bg-[#1c1c1c] py-1 shadow-2xl ring-1 ring-white/25'
          style={{ left: menu.x, top: menu.y }}
          role='menu'
          onClick={(event) => event.stopPropagation()}
          onContextMenu={(event) => event.preventDefault()}
        >
          <button
            className='block w-full px-3 py-2 text-left text-sm text-foreground hover:bg-white/10'
            type='button'
            role='menuitem'
            disabled={busy}
            onClick={() => {
              onStartRenameShop(menu.shop);
              setMenu(null);
            }}
          >
            Rename
          </button>
          <button
            className='block w-full px-3 py-2 text-left text-sm text-foreground hover:bg-white/10'
            type='button'
            role='menuitem'
            disabled={busy}
            onClick={() => {
              const shop = menu.shop;
              setMenu(null);
              onDeleteShop(shop);
            }}
          >
            Delete
          </button>
        </div>,
        document.body,
      )}
    </>
  );

  if (panel) return inner;

  return (
    <div className='w-full rounded-xl bg-white/5 p-3 ring-1 ring-white/20'>
      <p className='px-2 pb-2 text-xs uppercase tracking-wide text-muted-foreground'>Folders</p>
      {inner}
    </div>
  );
}
