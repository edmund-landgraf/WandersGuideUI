import '../phase1/phase1.css';
import './shops-ui.css';
import { ENABLED_OAUTH_PROVIDERS, signInWithOAuthProvider } from '@auth/campaign-auth';
import { fetchContentAll, fetchContentById, fetchContentSources } from '@content/content-store';
import { StrictMode, useEffect, useId, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { createRoot } from 'react-dom/client';
import type { ContentSource, Item, Trait } from '@schemas/content';
import { supabase } from '../../supabase-client';
import { LauncherHeader } from './launcher-header';
import { compileWgText } from '@pages/phase1/phase1-markdown';
import { toStandard2eProse } from '@utils/foundry-text';
import {
  asShopLine,
  formatShopOffer,
  isShopFormula,
  activeShopRarities,
  DEFAULT_SHOP_EXCLUDED_GROUPS,
  listShopPool,
  SETTLEMENT_LEVELS,
  shopCeiling,
  type ShopLevelSpread,
  groupShopStock,
  shopLineQuantity,
  shopShelf,
  SHOP_PRESETS,
  SHOP_SHELVES,
  SHOP_RARITIES,
  STOCK_COUNT,
  stockShop,
  type SettlementId,
  type ShopPresetId,
  type ShopRarity,
  type ShopStockItem,
} from './shops-generate';
import { fetchPf2eEquipmentText, fetchPf2eShopCatalog, isPf2eShopItem, mergeShopCatalog, pf2eTraits, shopAonHref, shopAonIndex } from './shops-pf2e';
import { ShopPopout } from './shop-popout';
import { collectShopCards, loadShopFoundryLookup, shopExportHtml, shopFoundryManifest, type ShopFoundryLookup } from './shops-export';
import { formatShopPushResult, pushShopManifestToFoundry, shopManifestSkipped, shopPushResultFailed } from './shops-foundry-push';
import { ShopsLibrary } from './shops-library';
import { readGroupingsPreference, ShopDocument, ShopFolderDirectory, ShopProse, ShopsPublic, writeGroupingsPreference } from './shops-public';
import {
  DEFAULT_SHOP_PAGE_STYLE,
  applyShopUiChrome,
  readShopUiChrome,
  resolveShopPageStyle,
  ShopPageStyleToggle,
  ShopUiChromeToggle,
  ShopWguHeader,
  ShopWguShell,
  writeShopUiChrome,
  type ShopUiChrome,
} from './shops-style';
import { SHOP_CONTENT_KIND, shopDraft, shopPublicUrl, shopTrace, shopTraceStart, stockCatalogId, stockSource, type ShopDraft, type ShopPageStyle } from './shops-syndicate';
import { insertNode, listOwned, readPublicTokenById, updateOwned } from '../../syndication/store';

/** Foundry equipment rows often have no Wanderer's Guide id. Keep those ids negative so they never collide with catalog ids. */
function foundryCatalogId(pack: string | undefined, slug: string | undefined, wgId: number | undefined) {
  if (Number.isFinite(wgId)) return wgId as number;
  let hash = 0;
  const key = `${pack ?? ''}:${slug ?? ''}`;
  for (let index = 0; index < key.length; index += 1) hash = (Math.imul(hash, 33) + key.charCodeAt(index)) | 0;
  const id = hash === 0 ? 1 : Math.abs(hash);
  return -id;
}
import './launcher.css';

const BOOK_GROUPS = [
  { key: 'pathfinder-core', label: 'Pathfinder Core' },
  { key: 'starfinder-core', label: 'Starfinder Core' },
  { key: 'adventure-path', label: 'Adventure Paths' },
  { key: 'standalone-adventure', label: 'Standalone Adventures' },
  { key: 'lost-omens', label: 'Lost Omens' },
  { key: 'legacy', label: 'Core Backports' },
  { key: 'playtest', label: 'Playtest' },
  { key: 'misc', label: 'Miscellaneous' },
] as const;

async function readySession() {
  const { data } = await supabase.auth.getSession();
  const session = data.session;
  if (!session) return false;
  const expiresAt = (session.expires_at ?? 0) * 1000;
  if (expiresAt < Date.now() + 60_000) {
    const refreshed = await supabase.auth.refreshSession();
    return Boolean(refreshed.data.session);
  }
  return true;
}

function itemCardText(value: string) {
  return toStandard2eProse(compileWgText(value)).trim();
}

function ShopItemName({ item, traits, markup, aonIndex }: { item: Item; traits: Trait[]; markup: number; aonIndex?: ReadonlyMap<string, string> }) {
  const traitNames = (item.traits ?? [])
    .map((id) => traits.find((trait) => trait.id === id)?.name)
    .filter((name): name is string => Boolean(name));
  const description = itemCardText(item.description);

  return (
    <ShopPopout
      label={item.name}
      href={shopAonHref(item, aonIndex)}
      cardClassName='w-[360px] max-h-[min(50vh,420px)] overflow-y-auto rounded-xl bg-[#1c1c1c] p-4 text-left text-[#fafafa] shadow-2xl ring-1 ring-white/25'
      titleClassName='font-heading text-base text-[#fafafa]'
    >
      <p className='text-[11px] uppercase tracking-wide text-[#b5b5b5]'>
        Level {item.level} · {item.rarity} · {isShopFormula(item) ? 'FORMULA' : (item.group ?? '').replaceAll('_', ' ')}
      </p>
      {traitNames.length > 0 && (
        <div className='mt-2 flex flex-wrap gap-1'>
          {traitNames.map((name) => (
            <span key={name} className='rounded bg-white/10 px-1.5 py-0.5 text-[10px] uppercase text-[#d4d4d4]'>
              {name}
            </span>
          ))}
        </div>
      )}
      <p className='mt-3 text-xs text-[#b5b5b5]'>
        {formatShopOffer(asShopLine(item), markup)}
        {item.bulk ? ` · Bulk ${item.bulk}` : ''}
      </p>
      {description && <ShopProse text={description} className='mt-3 text-sm leading-6 text-[#f4f4f5]' />}
    </ShopPopout>
  );
}

function ShopAddItem({
  items,
  enabledBooks,
  stockIds,
  markup,
  onAdd,
}: {
  items: Item[];
  enabledBooks: number[];
  stockIds: Set<number>;
  markup: number;
  onAdd: (item: Item) => void;
}) {
  const listId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const books = useMemo(() => new Set(enabledBooks), [enabledBooks]);
  const matches = useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (needle.length < 2) return [];
    const found: Item[] = [];
    for (const item of items) {
      if (!item.name.toLowerCase().includes(needle)) continue;
      if (books.size > 0 && !books.has(item.content_source_id)) continue;
      found.push(item);
    }
    return found;
  }, [books, items, query]);

  const choose = (item: Item) => {
    if (stockIds.has(item.id)) return;
    onAdd(item);
    setQuery('');
    setOpen(false);
    setActive(0);
    inputRef.current?.focus();
  };

  return (
    <div className='relative grid gap-2 p-4'>
      <label className='grid gap-2 text-sm text-muted-foreground' htmlFor={`${listId}-input`}>
        Add an item
        <input
          ref={inputRef}
          id={`${listId}-input`}
          className='rounded-lg bg-card px-3 py-2 text-foreground ring-1 ring-white/15'
          role='combobox'
          aria-expanded={open && matches.length > 0}
          aria-controls={listId}
          aria-autocomplete='list'
          aria-activedescendant={open && matches[active] ? `${listId}-${matches[active].id}` : undefined}
          placeholder='Search by name'
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
            setOpen(true);
            setActive(0);
          }}
          onFocus={() => setOpen(true)}
          onKeyDown={(event) => {
            if (event.key === 'ArrowDown') {
              event.preventDefault();
              setOpen(true);
              setActive((index) => Math.min(index + 1, Math.max(matches.length - 1, 0)));
            } else if (event.key === 'ArrowUp') {
              event.preventDefault();
              setActive((index) => Math.max(index - 1, 0));
            } else if (event.key === 'Enter' && open && matches[active]) {
              event.preventDefault();
              choose(matches[active]);
            } else if (event.key === 'Escape') {
              setOpen(false);
            }
          }}
        />
      </label>
      <p className='text-xs text-muted-foreground'>
        {books.size > 0 ? 'From checked books.' : 'From the loaded catalog.'}
        {query.trim().length >= 2 ? ` ${matches.length.toLocaleString()} match${matches.length === 1 ? '' : 'es'}.` : ''}
      </p>
      {open && matches.length > 0 && (
        <ul
          id={listId}
          role='listbox'
          className='absolute top-full z-20 mt-1 max-h-72 w-[min(100%,28rem)] overflow-y-auto rounded-lg bg-[#1c1c1c] py-1 shadow-2xl ring-1 ring-white/25'
        >
          {matches.map((item, index) => {
            const stocked = stockIds.has(item.id);
            return (
              <li
                id={`${listId}-${item.id}`}
                key={item.id}
                role='option'
                aria-selected={index === active}
                aria-disabled={stocked}
                className={`flex items-baseline justify-between gap-3 px-3 py-2 text-sm ${index === active ? 'bg-white/10' : ''} ${stocked ? 'text-muted-foreground' : 'cursor-pointer text-foreground'}`}
                onMouseEnter={() => setActive(index)}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => choose(item)}
              >
                <span>
                  {item.name}
                  <span className='ml-2 text-xs text-muted-foreground'>
                    {item.level} · {item.rarity} · {formatShopOffer(asShopLine(item), markup)}
                  </span>
                </span>
                {stocked && <span className='shrink-0 text-xs'>In stock</span>}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

const PICKER_CAP = 40;

function ShopAddItemPicker({
  items,
  traits,
  stockKeys,
  markup,
  onAdd,
  onClose,
}: {
  items: Item[];
  traits: Trait[];
  stockKeys: Set<string>;
  markup: number;
  onAdd: (item: Item) => void;
  onClose: () => void;
}) {
  const [tab, setTab] = useState<'search' | 'groups'>('search');
  const [query, setQuery] = useState('');
  const [shelves, setShelves] = useState<string[]>([]);
  const wanderersGuide = useMemo(() => items.filter((item) => !isPf2eShopItem(item)), [items]);
  const pf2e = useMemo(() => items.filter(isPf2eShopItem), [items]);
  const shelfSet = useMemo(() => new Set(shelves), [shelves]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const take = (source: Item[]) => {
    if (tab === 'search') {
      const needle = query.trim().toLowerCase();
      if (needle.length < 2) return [];
      const found: Item[] = [];
      for (const item of source) {
        if (!item.name.toLowerCase().includes(needle)) continue;
        found.push(item);
        if (found.length >= PICKER_CAP) break;
      }
      return found;
    }
    if (shelfSet.size === 0) return [];
    const found: Item[] = [];
    for (const item of source) {
      if (!shelfSet.has(shopShelf(item, traits))) continue;
      found.push(item);
      if (found.length >= PICKER_CAP) break;
    }
    return found;
  };

  const wgMatches = take(wanderersGuide);
  const pf2eMatches = take(pf2e);

  const hint = (source: Item[], matches: Item[], offLabel: string) => {
    if (source.length === 0) return `${offLabel} is off.`;
    if (tab === 'groups' && shelfSet.size === 0) return 'Pick a group.';
    if (tab === 'search' && query.trim().length < 2) return 'Type at least two letters.';
    if (matches.length === 0) return 'No matches.';
    return '';
  };

  const choose = (item: Item) => {
    if (stockKeys.has(String(item.id))) return;
    onAdd(item);
  };

  return (
    <div className='fixed inset-0 z-40 flex items-start justify-center bg-background/80 p-6 pt-16' onClick={onClose}>
      <section
        role='dialog'
        aria-modal='true'
        aria-labelledby='shop-add-item-title'
        className='flex max-h-[min(80vh,44rem)] w-full max-w-4xl flex-col rounded-xl bg-card shadow-2xl ring-1 ring-white/20'
        onClick={(event) => event.stopPropagation()}
      >
        <div className='flex items-center justify-between gap-3 border-b border-white/10 px-4 py-3'>
          <h2 id='shop-add-item-title' className='text-base font-semibold'>Add item</h2>
          <button className='shop-action' type='button' onClick={onClose}>Close</button>
        </div>
        <div className='flex gap-1 border-b border-white/10 px-4 pt-2' role='tablist'>
          <button
            className={`rounded-t-lg px-3 py-2 text-sm ${tab === 'search' ? 'bg-white/10 text-foreground' : 'text-muted-foreground'}`}
            type='button'
            role='tab'
            aria-selected={tab === 'search'}
            onClick={() => setTab('search')}
          >
            Search
          </button>
          <button
            className={`rounded-t-lg px-3 py-2 text-sm ${tab === 'groups' ? 'bg-white/10 text-foreground' : 'text-muted-foreground'}`}
            type='button'
            role='tab'
            aria-selected={tab === 'groups'}
            onClick={() => setTab('groups')}
          >
            Groups
          </button>
        </div>
        <div className='min-h-0 flex-1 overflow-y-auto p-4'>
          {tab === 'search' ? (
            <label className='grid gap-2 text-sm text-muted-foreground'>
              Search by name
              <input
                className='rounded-lg bg-background px-3 py-2 text-foreground ring-1 ring-white/15'
                autoFocus
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder='Search by name'
              />
            </label>
          ) : (
            <div className='grid gap-2'>
              <div className='flex items-center justify-between'>
                <p className='text-sm text-muted-foreground'>Item groups</p>
                <button className='shop-action text-xs' type='button' onClick={() => setShelves([...SHOP_SHELVES])}>All</button>
              </div>
              <div className='flex flex-wrap gap-2'>
                {SHOP_SHELVES.map((shelf) => (
                  <label key={shelf} className='flex items-center gap-2 rounded-lg bg-background px-2 py-1 text-xs text-foreground ring-1 ring-white/15'>
                    <input
                      className='size-3.5 accent-sky-400'
                      type='checkbox'
                      checked={shelfSet.has(shelf)}
                      onChange={(event) => {
                        setShelves((current) => (
                          event.target.checked ? [...current, shelf] : current.filter((name) => name !== shelf)
                        ));
                      }}
                    />
                    {shelf}
                  </label>
                ))}
              </div>
            </div>
          )}
          <div className='mt-4 grid gap-4 md:grid-cols-2'>
            <PickerSourceList
              title='Wanderer’s Guide'
              hint={hint(wanderersGuide, wgMatches, 'Wanderer’s Guide')}
              items={wgMatches}
              stockKeys={stockKeys}
              markup={markup}
              onChoose={choose}
            />
            <PickerSourceList
              title='PF2e'
              hint={hint(pf2e, pf2eMatches, 'PF2e')}
              items={pf2eMatches}
              stockKeys={stockKeys}
              markup={markup}
              onChoose={choose}
            />
          </div>
        </div>
      </section>
    </div>
  );
}

function PickerSourceList({
  title,
  hint,
  items,
  stockKeys,
  markup,
  onChoose,
}: {
  title: string;
  hint: string;
  items: Item[];
  stockKeys: Set<string>;
  markup: number;
  onChoose: (item: Item) => void;
}) {
  return (
    <div className='min-h-48 rounded-lg bg-background/60 ring-1 ring-white/10'>
      <p className='border-b border-white/10 px-3 py-2 text-xs font-medium uppercase tracking-wide text-muted-foreground'>
        {title}
      </p>
      {hint ? (
        <p className='px-3 py-3 text-sm text-muted-foreground'>{hint}</p>
      ) : (
        <ul className='max-h-72 overflow-y-auto py-1'>
          {items.map((item) => {
            const stocked = stockKeys.has(String(item.id));
            return (
              <li key={`${item.id}-${isPf2eShopItem(item) ? 'pf2e' : 'wg'}`}>
                <button
                  type='button'
                  disabled={stocked}
                  className={`flex w-full items-baseline justify-between gap-3 px-3 py-2 text-left text-sm ${stocked ? 'text-muted-foreground' : 'text-foreground hover:bg-white/10'}`}
                  onClick={() => onChoose(item)}
                >
                  <span>
                    {item.name}
                    <span className='ml-2 text-xs text-muted-foreground'>
                      {item.level} · {item.rarity} · {formatShopOffer(asShopLine(item), markup)}
                    </span>
                  </span>
                  {stocked && <span className='shrink-0 text-xs'>In stock</span>}
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

function ShopsPage() {
  const [preset, setPreset] = useState<ShopPresetId>('general');
  const [settlement, setSettlement] = useState<SettlementId>('village');
  const [levelMin, setLevelMin] = useState(1);
  const [levelMax, setLevelMax] = useState(2);
  const [levelSpread, setLevelSpread] = useState<ShopLevelSpread>('bell');
  const [useSettlement, setUseSettlement] = useState(true);
  const [generatorTab, setGeneratorTab] = useState<'general' | 'advanced'>('general');
  const [shelves, setShelves] = useState<string[]>(() => [...SHOP_SHELVES]);
  const [rarities, setRarities] = useState<ShopRarity[]>([]);
  const [items, setItems] = useState<Item[]>([]);
  const [traits, setTraits] = useState<Trait[]>([]);
  const [books, setBooks] = useState<ContentSource[]>([]);
  const [enabledBooks, setEnabledBooks] = useState<number[]>([]);
  const [drawFromWanderersGuide, setDrawFromWanderersGuide] = useState(true);
  const [drawFromPf2e, setDrawFromPf2e] = useState(true);
  const [drawFromFoundry, setDrawFromFoundry] = useState(false);
  const [foundryItems, setFoundryItems] = useState<Item[]>([]);
  const [pf2eError, setPf2eError] = useState('');
  const [panel, setPanel] = useState<'stock' | 'books'>('stock');
  const [stock, setStock] = useState<ShopStockItem[] | null>(null);
  const lastStockIds = useRef<Set<number>>(new Set());
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [needsSignIn, setNeedsSignIn] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [exportNote, setExportNote] = useState('');
  const [foundryNote, setFoundryNote] = useState('');
  const [foundryCustomOnUnmatched, setFoundryCustomOnUnmatched] = useState(false);
  const [foundryDraft, setFoundryDraft] = useState<{ title: string; stock: ShopStockItem[]; when: Date; lookup: ShopFoundryLookup | null } | null>(null);
  const [foundryCopied, setFoundryCopied] = useState(false);
  const [foundryPushing, setFoundryPushing] = useState(false);
  const [foundryPushNote, setFoundryPushNote] = useState('');
  const [foundryPushFailed, setFoundryPushFailed] = useState(false);
  const foundryPushAbort = useRef<AbortController | null>(null);
  const foundryScriptRef = useRef<HTMLTextAreaElement>(null);
  const [stockCount, setStockCount] = useState(STOCK_COUNT);
  const [markup, setMarkup] = useState(0);
  const [game, setGame] = useState<'pathfinder' | 'starfinder'>('pathfinder');
  const [pageStyle, setPageStyle] = useState<ShopPageStyle>(DEFAULT_SHOP_PAGE_STYLE);
  const [shopName, setShopName] = useState('');
  const [shopDescription, setShopDescription] = useState('');
  const [descriptionFull, setDescriptionFull] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveNote, setSaveNote] = useState('');
  const [openedId, setOpenedId] = useState<string | null>(null);
  const [campaignId, setCampaignId] = useState<number | null>(null);
  const [edited, setEdited] = useState(false);
  const [useGroupings, setUseGroupings] = useState(readGroupingsPreference);
  const [removed, setRemoved] = useState<{ item: ShopStockItem; index: number } | null>(null);
  const [picking, setPicking] = useState(false);
  const [aonIndex, setAonIndex] = useState<ReadonlyMap<string, string>>(() => new Map());

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const done = shopTraceStart('catalog load');
      try {
        const signedIn = await readySession();
        shopTrace('catalog session', { signedIn });
        if (!signedIn) {
          if (!cancelled) setNeedsSignIn(true);
          done({ signedIn: false });
          return;
        }
        const sources = (await fetchContentSources('ALL-OFFICIAL-PUBLIC')).filter((book) => book.deprecated !== true);
        const sourceIds = sources.map((source) => source.id);
        const [itemList, traitList] = await Promise.all([
          fetchContentAll<Item>('item', sourceIds),
          fetchContentAll<Trait>('trait', sourceIds),
        ]);
        let pf2eList: Item[] = [];
        try {
          pf2eList = await fetchPf2eShopCatalog();
        } catch (cause) {
          if (!cancelled) setPf2eError(cause instanceof Error ? cause.message : 'Could not load the PF2E catalog.');
        }
        if (cancelled) return;
        const combinedItems = mergeShopCatalog(itemList, pf2eList);
        let foundryList: Item[] = [];
        try {
          const response = await fetch('/data/shop-foundry-lookup.json');
          if (response.ok) {
            const lookup = await response.json() as { foundryItems?: Array<{ wgId?: number; name?: string; level?: number; rarity?: string; pack?: string; slug?: string; status?: string; type?: string; category?: string; itemGroup?: string; traits?: string }> };
            foundryList = (lookup.foundryItems ?? []).filter((row) => row.pack && row.slug).map((row) => ({
              id: foundryCatalogId(row.pack, row.slug, row.wgId),
              name: row.name ?? row.slug ?? 'Foundry item',
              level: row.level ?? 0,
              rarity: (row.rarity ?? 'COMMON').toUpperCase(),
              group: 'FOUNDRY',
              description: '',
              traits: [],
              content_source_id: 0,
              meta_data: {
                category: row.type === 'ammo' ? 'ammo' : row.category,
                group: row.itemGroup,
                foundry: {
                  catalog: 'FOUNDRY',
                  pack: row.pack,
                  slug: row.slug,
                  type: row.type,
                  traits: (row.traits ?? '').split(',').map((trait) => trait.trim()).filter(Boolean),
                },
              },
            } as unknown as Item));
            setFoundryItems(foundryList);
          }
        } catch { /* Foundry is optional. */ }
        const combinedTraits = [...traitList, ...pf2eTraits(pf2eList)];
        if (combinedItems.length === 0) {
          setError('The item catalog came back empty.');
          done({ items: 0 });
          return;
        }
        setAonIndex(shopAonIndex(pf2eList));
        setItems([...combinedItems, ...foundryList]);
        setTraits(combinedTraits);
        setBooks(sources);
        const defaults = sources
          .filter((book) => !DEFAULT_SHOP_EXCLUDED_GROUPS.has(book.group ?? ''))
          .map((book) => book.id);
        setEnabledBooks(defaults.length > 0 ? defaults : sourceIds);
        done({ items: combinedItems.length, traits: combinedTraits.length, books: sources.length });
      } catch (cause) {
        console.error('[wgui shops] catalog load failed', cause);
        if (!cancelled) setError(cause instanceof Error ? cause.message : 'Could not load items.');
        done({ failed: true });
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const activeItems = useMemo(
    () => items.filter((item) => {
      if (item.content_source_id === 0) return drawFromFoundry;
      if (isPf2eShopItem(item)) return drawFromPf2e;
      return drawFromWanderersGuide && enabledBooks.includes(item.content_source_id);
    }),
    [drawFromFoundry, drawFromPf2e, drawFromWanderersGuide, enabledBooks, items],
  );
  const sourceCounts = useMemo(() => {
    const books = new Set(enabledBooks);
    let wanderersGuide = 0;
    let pf2e = 0;
    let foundry = 0;
    for (const item of items) {
      if (item.content_source_id === 0) foundry += 1;
      else if (isPf2eShopItem(item)) pf2e += 1;
      else if (books.has(item.content_source_id)) wanderersGuide += 1;
    }
    return { wanderersGuide, pf2e, foundry };
  }, [enabledBooks, items]);

  const closeFoundryDialog = () => {
    foundryPushAbort.current?.abort();
    foundryPushAbort.current = null;
    setFoundryDraft(null);
  };
  const openFoundryDialog = async () => {
    if (!stock || stock.length === 0) return;
    const presetLabel = SHOP_PRESETS.find((row) => row.id === preset)?.label ?? 'Shop';
    const settlementLabel = SETTLEMENT_LEVELS.find((row) => row.id === settlement)?.label ?? settlement;
    const title = shopName.trim() || `${presetLabel} — ${settlementLabel}`;
    setFoundryCopied(false);
    setFoundryPushNote('');
    setFoundryPushFailed(false);
    setFoundryNote('');
    setFoundryCustomOnUnmatched(false);
    const lookup = await loadShopFoundryLookup();
    setFoundryDraft({ title, stock, when: new Date(), lookup });
  };
  const foundryManifest = foundryDraft
    ? shopFoundryManifest(foundryDraft.title, foundryDraft.stock, foundryDraft.when, foundryDraft.lookup, foundryNote, { customOnUnmatched: foundryCustomOnUnmatched })
    : null;
  const foundryScript = foundryManifest ? JSON.stringify(foundryManifest, null, 2) : null;
  const pushFoundry = async () => {
    if (!foundryManifest) return;
    foundryPushAbort.current?.abort();
    const abort = new AbortController();
    foundryPushAbort.current = abort;
    setFoundryPushing(true);
    setFoundryPushNote('');
    setFoundryPushFailed(false);
    try {
      const status = await pushShopManifestToFoundry(foundryManifest, {
        signal: abort.signal,
        onStatus: (progress) => {
          if (!abort.signal.aborted) setFoundryPushNote(formatShopPushResult(progress));
        },
      });
      setFoundryPushNote(formatShopPushResult(status, shopManifestSkipped(foundryManifest)));
      setFoundryPushFailed(shopPushResultFailed(status));
    } catch (cause) {
      if (abort.signal.aborted) return;
      setFoundryPushNote(cause instanceof Error ? cause.message : 'Could not push to Foundry.');
      setFoundryPushFailed(true);
    } finally {
      if (foundryPushAbort.current === abort) foundryPushAbort.current = null;
      setFoundryPushing(false);
    }
  };

  useEffect(() => {
    const id = new URLSearchParams(location.search).get('id');
    if (!id || loading || items.length === 0) return;
    let cancelled = false;
    (async () => {
      const rows = await listOwned(SHOP_CONTENT_KIND);
      const node = rows.find((row) => row.id === id && row.kind === 'entry');
      const draft = node?.draft as ShopDraft | null | undefined;
      if (!draft || cancelled) return;
      const loaded = (await Promise.all(draft.stock.map(async (row) => {
        const found = items.find((item) => {
          if (row.source) return stockSource(item) === row.source && stockCatalogId(item) === row.id;
          return item.id === row.id;
        });
        if (found) return found;
        if (row.source === 'pf2e') return undefined;
        return fetchContentById<Item>('item', row.id);
      }))).filter((item): item is Item => Boolean(item));
      if (cancelled) return;
      setOpenedId(id);
      setPreset(draft.preset);
      setSettlement(SETTLEMENT_LEVELS.some((row) => row.id === draft.settlement) ? draft.settlement : 'village');
      setRarities((draft.rarities ?? []).filter((row): row is ShopRarity => SHOP_RARITIES.includes(row)));
      setMarkup(draft.markup ?? 0);
      const starfinderIds = new Set(books.filter((book) => book.group === 'starfinder-core').map((book) => book.id));
      const savedBooks = draft.books ?? [];
      const nextGame = savedBooks.length > 0 && savedBooks.every((id) => starfinderIds.has(id)) ? 'starfinder' : 'pathfinder';
      setGame(nextGame);
      setPageStyle(resolveShopPageStyle(draft.style));
      setStockCount(Math.max(1, Math.min(500, draft.size ?? (loaded.length || STOCK_COUNT))));
      setShopName(node?.name ?? '');
      setShopDescription(draft.description ?? '');
      setCampaignId(draft.campaignId ?? null);
      if (draft.books?.length) setEnabledBooks(draft.books);
      if (draft.sources?.length) {
        setDrawFromWanderersGuide(draft.sources.includes('wanderers-guide'));
        setDrawFromPf2e(draft.sources.includes('pf2e'));
      }
      const lines = loaded.map((item) => asShopLine(item));
      setStock(lines);
      setEdited(false);
      setRemoved(null);
      lastStockIds.current = new Set(loaded.map((item) => item.id));
    })().catch((cause: unknown) => {
      if (!cancelled) setError(cause instanceof Error ? cause.message : 'Could not open this shop.');
    });
    return () => {
      cancelled = true;
    };
  }, [loading, items]);

  return (
    <>
            <form
              className='flex flex-wrap items-end gap-4 rounded-xl bg-white/5 p-6 ring-1 ring-white/20'
              onSubmit={(event) => {
                event.preventDefault();
                if (edited && !window.confirm('Replace the current counter? Added and removed items will be lost.')) return;
                const ceiling = shopCeiling(settlement);
                const levelRange = useSettlement
                  ? { min: Math.min(levelMin, ceiling), max: Math.min(Math.max(levelMin, levelMax), ceiling), spread: levelSpread }
                  : { min: levelMin, max: Math.max(levelMin, levelMax), spread: levelSpread };
                const shelfSet = shelves.length === SHOP_SHELVES.length ? undefined : new Set(shelves);
                const next = stockShop(
                  activeItems,
                  traits,
                  preset,
                  ceiling,
                  Math.random,
                  undefined,
                  lastStockIds.current,
                  stockCount,
                  new Set(activeShopRarities(rarities, settlement)),
                  levelRange,
                  shelfSet,
                );
                lastStockIds.current = new Set(next.map((row) => row.id));
                setStock(next);
                setEdited(false);
                setRemoved(null);
                setPanel('stock');
              }}
            >
              <div className='flex basis-full gap-1 border-b border-white/10' role='tablist' aria-label='Generator'>
                <button className={`cursor-pointer rounded-t-lg px-4 py-2 text-sm ${generatorTab === 'general' ? 'bg-white/10 text-foreground' : 'text-muted-foreground'}`} type='button' role='tab' aria-selected={generatorTab === 'general'} onClick={() => setGeneratorTab('general')}>
                  General
                </button>
                <button className={`cursor-pointer rounded-t-lg px-4 py-2 text-sm ${generatorTab === 'advanced' ? 'bg-white/10 text-foreground' : 'text-muted-foreground'}`} type='button' role='tab' aria-selected={generatorTab === 'advanced'} onClick={() => setGeneratorTab('advanced')}>
                  Advanced
                </button>
              </div>
              <div className={generatorTab === 'general' ? 'contents' : 'hidden'}>
              <label className='grid gap-2 text-sm text-muted-foreground'>
                Preset
                <select
                  className='rounded-lg bg-card px-3 py-2 text-foreground ring-1 ring-white/15'
                  value={preset}
                  onChange={(event) => setPreset(event.target.value as ShopPresetId)}
                >
                  {SHOP_PRESETS.map((choice) => (
                    <option key={choice.id} value={choice.id}>
                      {choice.label}
                    </option>
                  ))}
                </select>
              </label>
              <label className='grid gap-2 text-sm text-muted-foreground'>
                <span className='flex items-center gap-2'>
                  <input
                    type='checkbox'
                    checked={useSettlement}
                    onChange={(event) => {
                      const on = event.target.checked;
                      setUseSettlement(on);
                      if (on) {
                        const ceiling = shopCeiling(settlement);
                        setLevelMax(ceiling);
                        setLevelMin((current) => Math.min(current, ceiling));
                      } else {
                        setLevelMin(1);
                        setLevelMax(20);
                      }
                    }}
                  />
                  City size
                </span>
                <select
                  className='rounded-lg bg-card px-3 py-2 text-foreground ring-1 ring-white/15 disabled:opacity-40'
                  value={settlement}
                  disabled={!useSettlement}
                  onChange={(event) => {
                    const next = event.target.value as SettlementId;
                    setSettlement(next);
                    setLevelMax(shopCeiling(next));
                    setLevelMin((current) => Math.min(current, shopCeiling(next)));
                  }}
                >
                  {SETTLEMENT_LEVELS.map((choice) => (
                    <option key={choice.id} value={choice.id}>
                      {choice.label}
                    </option>
                  ))}
                </select>
              </label>
              <div className='grid gap-2 text-sm text-muted-foreground'>
                <span>Data sources</span>
                <div className='flex flex-wrap gap-2'>
                  <label className='flex h-10 items-center gap-2 rounded-lg bg-card px-3 text-foreground ring-1 ring-white/15' title={`${sourceCounts.wanderersGuide.toLocaleString()} items from the checked books`}>
                    <input className='size-4 shrink-0 accent-sky-400' type='checkbox' checked={drawFromWanderersGuide} onChange={(event) => setDrawFromWanderersGuide(event.target.checked)} />
                    Wanderer&apos;s Guide
                  </label>
                  <label className='flex h-10 items-center gap-2 rounded-lg bg-card px-3 text-foreground ring-1 ring-white/15' title={`${sourceCounts.pf2e.toLocaleString()} items`}>
                    <input className='size-4 shrink-0 accent-sky-400' type='checkbox' checked={drawFromPf2e} onChange={(event) => setDrawFromPf2e(event.target.checked)} />
                    PF2E database
                  </label>
                  <label className='flex h-10 items-center gap-2 rounded-lg bg-card px-3 text-foreground ring-1 ring-white/15' title={`${sourceCounts.foundry.toLocaleString()} active Foundry items`}>
                    <input className='size-4 shrink-0 accent-sky-400' type='checkbox' checked={drawFromFoundry} onChange={(event) => setDrawFromFoundry(event.target.checked)} />
                    Foundry ({sourceCounts.foundry.toLocaleString()})
                  </label>
                </div>
              </div>
              {pf2eError && <p className='basis-full text-xs text-amber-300'>PF2E database unavailable: {pf2eError}</p>}
              <div className='grid gap-2 text-sm text-muted-foreground'>
                <span>Rarity</span>
                <div className='flex h-10 flex-wrap items-center gap-x-4 gap-y-1 rounded-lg bg-card px-3 text-foreground ring-1 ring-white/15'>
                  {SHOP_RARITIES.map((rarity) => (
                    <label key={rarity} className='flex items-center gap-2'>
                      <input
                        className='size-4 shrink-0 accent-sky-400'
                        type='checkbox'
                        checked={rarities.includes(rarity)}
                        onChange={(event) => {
                          setRarities((current) => (
                            event.target.checked
                              ? [...current, rarity]
                              : current.filter((row) => row !== rarity)
                          ));
                        }}
                      />
                      {rarity.charAt(0) + rarity.slice(1).toLowerCase()}
                    </label>
                  ))}
                </div>
              </div>
              <label className='grid gap-2 text-sm text-muted-foreground'>
                Inventory size
                <input
                  className='w-24 rounded-lg bg-card px-3 py-2 text-foreground ring-1 ring-white/15'
                  type='number'
                  min={1}
                  max={500}
                  value={stockCount}
                  onChange={(event) => setStockCount(Math.max(1, Math.min(500, Number(event.target.value) || 1)))}
                />
              </label>
              <label className='grid gap-2 text-sm text-muted-foreground'>
                Price markup
                <span className='flex items-center gap-2'>
                  <input
                    className='w-24 rounded-lg bg-card px-3 py-2 text-foreground ring-1 ring-white/15'
                    type='number'
                    min={-100}
                    max={500}
                    step={5}
                    value={markup}
                    onChange={(event) => setMarkup(Math.max(-100, Math.min(500, Number(event.target.value) || 0)))}
                  />
                  <span>%</span>
                </span>
              </label>
              <label className='grid gap-2 text-sm text-muted-foreground'>
                Game
                <select
                  className='rounded-lg bg-card px-3 py-2 text-foreground ring-1 ring-white/15'
                  value={game}
                  onChange={(event) => {
                    const next = event.target.value === 'starfinder' ? 'starfinder' : 'pathfinder';
                    setGame(next);
                    if (next === 'starfinder') {
                      setEnabledBooks(books.filter((book) => book.group === 'starfinder-core').map((book) => book.id));
                      setDrawFromPf2e(false);
                    } else {
                      setEnabledBooks(books.filter((book) => !DEFAULT_SHOP_EXCLUDED_GROUPS.has(book.group ?? '')).map((book) => book.id));
                      setDrawFromPf2e(true);
                    }
                  }}
                >
                  <option value='pathfinder'>Pathfinder</option>
                  <option value='starfinder'>Starfinder</option>
                </select>
              </label>
              <div className='grid gap-2 text-sm text-muted-foreground'>
                <span>Style</span>
                <ShopPageStyleToggle value={pageStyle} onChange={setPageStyle} />
              </div>
              </div>
              <div className={generatorTab === 'advanced' ? 'grid basis-full gap-4' : 'hidden'} role='tabpanel'>
                <div className='flex flex-wrap items-end gap-6'>
                  <label className='grid w-56 gap-2 text-sm text-muted-foreground'>
                    Min level
                    <input
                      className='w-20 rounded-lg bg-card px-3 py-2 text-foreground ring-1 ring-white/15'
                      type='number'
                      min={1}
                      max={20}
                      value={levelMin}
                      onChange={(event) => {
                        const next = Math.max(1, Math.min(20, Number(event.target.value) || 1));
                        setLevelMin(Math.min(next, levelMax));
                      }}
                    />
                    <input
                      type='range'
                      min={1}
                      max={20}
                      value={levelMin}
                      onChange={(event) => setLevelMin(Math.min(Number(event.target.value), levelMax))}
                    />
                  </label>
                  <label className='grid w-56 gap-2 text-sm text-muted-foreground'>
                    Max level
                    <input
                      className='w-20 rounded-lg bg-card px-3 py-2 text-foreground ring-1 ring-white/15'
                      type='number'
                      min={1}
                      max={20}
                      value={levelMax}
                      onChange={(event) => {
                        const next = Math.max(1, Math.min(20, Number(event.target.value) || 1));
                        setLevelMax(Math.max(next, levelMin));
                      }}
                    />
                    <input
                      type='range'
                      min={1}
                      max={20}
                      value={levelMax}
                      onChange={(event) => setLevelMax(Math.max(Number(event.target.value), levelMin))}
                    />
                  </label>
                  {levelMin === levelMax && <p className='text-sm text-foreground'>Level {levelMin} only</p>}
                  <fieldset className='grid gap-2 text-sm text-muted-foreground'>
                    <legend>Level spread</legend>
                    <label className='flex items-center gap-2 text-foreground'>
                      <input type='radio' name='level-spread' checked={levelSpread === 'bell'} onChange={() => setLevelSpread('bell')} />
                      Bell curve
                    </label>
                    <label className='flex items-center gap-2 text-foreground'>
                      <input type='radio' name='level-spread' checked={levelSpread === 'equal'} onChange={() => setLevelSpread('equal')} />
                      Even
                    </label>
                  </fieldset>
                </div>
                <details className='group grid gap-3'>
                  <summary className='flex cursor-pointer list-none items-center justify-between gap-2 text-sm text-muted-foreground marker:content-none [&::-webkit-details-marker]:hidden'>
                    <span>
                      <span className='mr-2 inline-block w-3 transition-transform group-open:rotate-90' aria-hidden>▸</span>
                      Item groups
                      <span className='ml-2 normal-case tracking-normal'>{shelves.length}/{SHOP_SHELVES.length}</span>
                    </span>
                    <span className='flex gap-2'>
                      <button className='shop-action text-xs' type='button' onClick={(event) => { event.preventDefault(); setShelves([...SHOP_SHELVES]); }}>All</button>
                      <button className='shop-action text-xs' type='button' onClick={(event) => { event.preventDefault(); setShelves([]); }}>None</button>
                    </span>
                  </summary>
                  <p className='text-sm text-muted-foreground'>Leave them all on to use the preset. Turn some off to stock only those groups.</p>
                  <div className='grid grid-cols-2 gap-2 sm:grid-cols-3 md:grid-cols-4'>
                    {SHOP_SHELVES.map((shelf) => (
                      <label key={shelf} className='flex cursor-pointer items-center gap-2 rounded-lg bg-card px-3 py-2 text-sm text-foreground ring-1 ring-white/15'>
                        <input
                          type='checkbox'
                          checked={shelves.includes(shelf)}
                          onChange={(event) => {
                            setShelves((current) => (
                              event.target.checked ? [...current, shelf] : current.filter((row) => row !== shelf)
                            ));
                          }}
                        />
                        {shelf}
                      </label>
                    ))}
                  </div>
                </details>
              </div>
              <button
                className='rounded-lg bg-card px-4 py-2 text-sm text-foreground ring-1 ring-white/15 disabled:opacity-50'
                type='submit'
                disabled={loading || needsSignIn || Boolean(error)}
              >
                Generate
              </button>
              <button
                className='rounded-lg bg-card px-4 py-2 text-sm text-foreground ring-1 ring-white/15 disabled:opacity-50'
                type='button'
                disabled={!stock || stock.length === 0 || exporting}
                onClick={() => {
                  if (!stock || stock.length === 0) return;
                  setExporting(true);
                  setExportNote('');
                  void (async () => {
                    try {
                      const { cards, capped } = await collectShopCards(stock, items, traits, (type, id) => (
                        fetchContentById<Record<string, unknown>>(type, id)
                      ), markup);
                      const presetLabel = SHOP_PRESETS.find((row) => row.id === preset)?.label ?? 'Shop';
                      const settlementLabel = SETTLEMENT_LEVELS.find((row) => row.id === settlement)?.label ?? settlement;
                      const title = `${presetLabel} — ${settlementLabel}`;
                      const html = shopExportHtml(title, stock, cards, markup);
                      const url = URL.createObjectURL(new Blob([html], { type: 'text/html' }));
                      const link = document.createElement('a');
                      link.href = url;
                      link.download = `shop-${preset}-${settlement}.html`;
                      link.click();
                      URL.revokeObjectURL(url);
                      setExportNote(capped ? 'Export stopped at 400 linked entries.' : '');
                    } catch (cause) {
                      setExportNote(cause instanceof Error ? cause.message : 'Could not export this shop.');
                    } finally {
                      setExporting(false);
                    }
                  })();
                }}
              >
                {exporting ? 'Exporting…' : 'Export'}
              </button>
              <button
                className='rounded-lg bg-card px-4 py-2 text-sm text-foreground ring-1 ring-white/15 disabled:opacity-50'
                type='button'
                disabled={!stock || stock.length === 0 || foundryPushing}
                onClick={() => void openFoundryDialog()}
              >
                Export to Foundry
              </button>
              <button
                className='rounded-lg bg-card px-4 py-2 text-sm text-foreground ring-1 ring-white/15 disabled:opacity-50'
                type='button'
                disabled={!stock || stock.length === 0 || foundryPushing}
                onClick={() => void openFoundryDialog()}
              >
                Push to Foundry
              </button>
              {exportNote && <p className='w-full text-sm text-muted-foreground'>{exportNote}</p>}
              {stock && stock.length > 0 && (
                <div className='grid w-full min-w-0 basis-full items-end gap-3 sm:grid-cols-[12rem_minmax(0,1fr)_auto]'>
                  <label className='grid min-w-0 gap-2 text-sm text-muted-foreground'>
                    Shop name
                    <input
                      className='w-full rounded-lg bg-card px-3 py-2 text-foreground ring-1 ring-white/15'
                      value={shopName}
                      onChange={(event) => setShopName(event.target.value)}
                    />
                  </label>
                  <label className='grid min-w-0 gap-2 text-sm text-muted-foreground'>
                    <span className='flex items-center justify-between gap-2'>
                      Description
                      <button className='shop-action text-xs' type='button' onClick={() => setDescriptionFull(true)}>
                        Full screen
                      </button>
                    </span>
                    <textarea
                      className='max-h-64 min-h-[2.5rem] w-full min-w-0 resize-y rounded-lg bg-card px-3 py-2 leading-6 text-foreground ring-1 ring-white/15'
                      rows={1}
                      value={shopDescription}
                      onChange={(event) => setShopDescription(event.target.value)}
                    />
                  </label>
                  <button
                    className='rounded-lg bg-card px-4 py-2 text-sm text-foreground ring-1 ring-white/15 disabled:opacity-50'
                    type='button'
                    disabled={saving || !shopName.trim()}
                    onClick={() => {
                      void (async () => {
                      const name = shopName.trim();
                      if (!name || !stock) return;
                      setSaving(true);
                      setSaveNote('');
                      try {
                      const sources = [
                        ...(drawFromWanderersGuide ? (['wanderers-guide'] as const) : []),
                        ...(drawFromPf2e ? (['pf2e'] as const) : []),
                      ];
                      const described = await Promise.all(stock.map(async (item) => {
                        if (!isPf2eShopItem(item) || !/(?:\u2026|\.{3})\s*$/.test(item.description.trim())) return item;
                        const full = await fetchPf2eEquipmentText(Math.abs(item.id));
                        return full ? { ...item, description: full } : item;
                      }));
                      const draft = shopDraft(preset, settlement, described, traits, markup, pageStyle, shopDescription, {
                        sources,
                        books: enabledBooks,
                        rarities,
                        size: stockCount,
                        campaignId,
                        aonIndex,
                      });
                      const save = openedId
                        ? listOwned(SHOP_CONTENT_KIND).then((rows) => {
                            const node = rows.find((row) => row.id === openedId && row.kind === 'entry');
                            if (!node) throw new Error('Could not find this shop.');
                            return updateOwned(node, { name, draft });
                          })
                        : insertNode({
                            content_kind: SHOP_CONTENT_KIND,
                            kind: 'entry',
                            name,
                            parent_id: null,
                            draft,
                          });
                      void save
                        .then((node) => {
                          setOpenedId(node.id);
                          const url = new URL(location.href);
                          url.searchParams.set('id', node.id);
                          history.replaceState({}, '', url);
                          window.open(`/shops/view/${encodeURIComponent(node.id)}`, '_blank', 'noopener');
                          setSaveNote(openedId ? 'Saved.' : 'Saved. Open the Saved tab to publish it.');
                        })
                        .catch((cause: unknown) => {
                          const message = cause instanceof Error ? cause.message : 'Could not save this shop.';
                          setSaveNote(message);
                          if (message === 'Sign in again to save.') setNeedsSignIn(true);
                        })
                        .finally(() => setSaving(false));
                      } catch (cause) {
                        setSaveNote(cause instanceof Error ? cause.message : 'Could not save this shop.');
                        setSaving(false);
                      }
                      })();
                    }}
                  >
                    {saving ? 'Saving…' : 'Save'}
                  </button>
                  {saveNote && <p className='text-sm text-muted-foreground'>{saveNote}</p>}
                </div>
              )}
              {!loading && !needsSignIn && !error && items.length > 0 && (
                <p className='basis-full text-xs text-muted-foreground'>
                  {(() => {
                    const ceiling = shopCeiling(settlement);
                    const levelRange = useSettlement
                      ? { min: Math.min(levelMin, ceiling), max: Math.min(Math.max(levelMin, levelMax), ceiling) }
                      : { min: levelMin, max: Math.max(levelMin, levelMax) };
                    const shelfSet = shelves.length === SHOP_SHELVES.length ? undefined : new Set(shelves);
                    const pool = listShopPool(activeItems, traits, preset, ceiling, undefined, new Set(activeShopRarities(rarities, settlement)), levelRange, shelfSet).length;
                    return `Drawing ${Math.min(stockCount, pool)} of ${pool} matching items.`;
                  })()}
                </p>
              )}
            </form>
            <div className='overflow-hidden rounded-xl bg-white/5 ring-1 ring-white/20' role='tablist' aria-label='Shop panels'>
              <div className='flex gap-1 border-b border-white/10 px-3 pt-3'>
                <button
                  className={`rounded-t-lg px-4 py-2 text-sm ${panel === 'stock' ? 'bg-white/10 text-foreground' : 'text-muted-foreground'}`}
                  type='button'
                  role='tab'
                  aria-selected={panel === 'stock'}
                  onClick={() => setPanel('stock')}
                >
                  Stock
                </button>
                <button
                  className={`rounded-t-lg px-4 py-2 text-sm ${panel === 'books' ? 'bg-white/10 text-foreground' : 'text-muted-foreground'}`}
                  type='button'
                  role='tab'
                  aria-selected={panel === 'books'}
                  onClick={() => setPanel('books')}
                >
                  Books
                </button>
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
              </div>
              {panel === 'books' ? (
                <div className='grid gap-5 p-6' role='tabpanel'>
                  <div className='flex gap-3'>
                    <button
                      className='text-sm text-muted-foreground underline'
                      type='button'
                      onClick={() => setEnabledBooks(books.map((book) => book.id))}
                    >
                      Check all
                    </button>
                    <button
                      className='text-sm text-muted-foreground underline'
                      type='button'
                      onClick={() => setEnabledBooks([])}
                    >
                      Uncheck all
                    </button>
                  </div>
                  {BOOK_GROUPS.map((group) => {
                    const groupBooks = books
                      .filter((book) => book.group === group.key)
                      .sort((a, b) => a.name.localeCompare(b.name));
                    if (groupBooks.length === 0) return null;
                    const ids = groupBooks.map((book) => book.id);
                    const allOn = ids.every((id) => enabledBooks.includes(id));
                    return (
                      <div className='grid gap-2' key={group.key}>
                        <div className='flex items-center gap-3 text-sm text-foreground'>
                          {group.label}
                          <button
                            className='text-xs text-muted-foreground underline'
                            type='button'
                            onClick={() => {
                              setEnabledBooks((current) => (
                                allOn
                                  ? current.filter((id) => !ids.includes(id))
                                  : [...new Set([...current, ...ids])]
                              ));
                            }}
                          >
                            {allOn ? 'Clear' : 'All'}
                          </button>
                        </div>
                        <div className='grid min-w-0 gap-x-6 gap-y-1 sm:grid-cols-2 lg:grid-cols-3'>
                          {groupBooks.map((book) => (
                            <label className='flex items-center gap-2 text-sm text-muted-foreground' key={book.id}>
                              <input
                                type='checkbox'
                                checked={enabledBooks.includes(book.id)}
                                onChange={(event) => {
                                  setEnabledBooks((current) => (
                                    event.target.checked
                                      ? [...current, book.id]
                                      : current.filter((id) => id !== book.id)
                                  ));
                                }}
                              />
                              {book.name}
                            </label>
                          ))}
                        </div>
                      </div>
                    );
                  })}
                </div>
              ) : loading ? (
                <p className='p-6 text-sm text-muted-foreground'>Loading item catalogs…</p>
              ) : needsSignIn ? (
                <div className='grid gap-3 p-6'>
                  <p className='text-sm text-muted-foreground'>Sign in to load the official item catalog.</p>
                  <div className='flex flex-wrap gap-2'>
                    {ENABLED_OAUTH_PROVIDERS.map((provider) => (
                      <button
                        className='rounded-lg bg-card px-3 py-2 text-sm capitalize text-foreground ring-1 ring-white/15 hover:bg-white/10'
                        key={provider}
                        type='button'
                        onClick={() => {
                          void signInWithOAuthProvider(provider);
                        }}
                      >
                        {provider}
                      </button>
                    ))}
                  </div>
                </div>
              ) : error ? (
                <p className='p-6 text-sm text-red-300'>{error}</p>
              ) : stock === null ? (
                <p className='p-6 text-sm text-muted-foreground'>Generate a shop to fill the counter.</p>
              ) : (
                <div role='tabpanel'>
                  <div className='flex flex-wrap items-start gap-2'>
                    <div className='min-w-[16rem] flex-1'>
                      <ShopAddItem
                        items={activeItems}
                        enabledBooks={[]}
                        stockIds={new Set(stock.map((row) => row.id))}
                        markup={markup}
                        onAdd={(item) => {
                          setStock((current) => (current?.some((row) => row.shopKey === String(item.id)) ? current : [...(current ?? []), asShopLine(item)]));
                          setEdited(true);
                        }}
                      />
                    </div>
                    <div className='p-4'>
                      <button className='shop-action mt-6' type='button' onClick={() => setPicking(true)}>
                        Add item
                      </button>
                    </div>
                  </div>
                  {stock.length === 0 ? (
                    <p className='px-6 pb-6 text-sm text-muted-foreground'>
                      {edited ? 'The counter is empty.' : 'Nothing in this preset matches the catalog.'}
                    </p>
                  ) : useGroupings ? (
                    <div>
                      {groupShopStock(stock, traits).map((section) => (
                        <details className='group border-t border-white/10 open:bg-white/[0.02]' key={section.shelf}>
                          <summary className='cursor-pointer list-none px-4 py-2 text-xs font-medium uppercase tracking-wide text-muted-foreground marker:content-none [&::-webkit-details-marker]:hidden'>
                            <span className='mr-2 inline-block w-3 transition-transform group-open:rotate-90' aria-hidden>▸</span>
                            {section.shelf}
                            <span className='ml-2 normal-case tracking-normal'>{section.rows.length}</span>
                          </summary>
                          <ShopStockTable
                            rows={section.rows}
                            stock={stock}
                            traits={traits}
                            markup={markup}
                            aonIndex={aonIndex}
                            onRemove={(row, index) => {
                              setRemoved({ item: row, index });
                              setStock((current) => current?.filter((item) => item.shopKey !== row.shopKey) ?? []);
                              setEdited(true);
                            }}
                          />
                        </details>
                      ))}
                    </div>
                  ) : (
                    <ShopStockTable
                      rows={stock}
                      stock={stock}
                      traits={traits}
                      markup={markup}
                      aonIndex={aonIndex}
                      onRemove={(row, index) => {
                        setRemoved({ item: row, index });
                        setStock((current) => current?.filter((item) => item.shopKey !== row.shopKey) ?? []);
                        setEdited(true);
                      }}
                    />
                  )}
                  {removed && (
                    <p className='px-4 py-3 text-sm text-muted-foreground'>
                      Removed {removed.item.name}.{' '}
                      <button
                        className='underline'
                        type='button'
                        onClick={() => {
                          const putBack = removed;
                          setStock((current) => {
                            const next = [...(current ?? [])];
                            const index = Math.min(putBack.index, next.length);
                            next.splice(index, 0, putBack.item);
                            return next;
                          });
                          setRemoved(null);
                        }}
                      >
                        Undo
                      </button>
                    </p>
                  )}
                </div>
              )}
            </div>
      {picking && stock && (
        <ShopAddItemPicker
          items={activeItems}
          traits={traits}
          stockKeys={new Set(stock.map((row) => row.shopKey))}
          markup={markup}
          onAdd={(item) => {
            setStock((current) => (current?.some((row) => row.shopKey === String(item.id)) ? current : [...(current ?? []), asShopLine(item)]));
            setEdited(true);
          }}
          onClose={() => setPicking(false)}
        />
      )}
      {foundryDraft !== null && foundryScript !== null && (
        <div className='fixed inset-0 z-40 flex items-center justify-center bg-background/80 p-6'>
          <div className='flex max-h-full w-full max-w-2xl flex-col gap-3 rounded-lg bg-card p-4 ring-1 ring-white/15'>
            <div className='flex items-center justify-between gap-3'>
              <p className='text-sm text-foreground'>Foundry import script</p>
              <button className='shop-action' type='button' onClick={closeFoundryDialog}>Close</button>
            </div>
            <p className='text-sm text-muted-foreground'>Copy this and paste it into Foundry’s Import AMBA manifest dialog, or Push to send it straight to your paired Foundry world.</p>
            <label className='grid gap-1 text-sm text-muted-foreground'>
              Optional note
              <input
                className='rounded-lg bg-background px-3 py-2 text-foreground ring-1 ring-white/15'
                value={foundryNote}
                placeholder='Appended to the folder name'
                onChange={(event) => {
                  setFoundryCopied(false);
                  setFoundryNote(event.target.value);
                }}
              />
            </label>
            <label className='flex items-center gap-2 text-sm text-muted-foreground'>
              <input
                type='checkbox'
                checked={foundryCustomOnUnmatched}
                onChange={(event) => {
                  setFoundryCopied(false);
                  setFoundryCustomOnUnmatched(event.target.checked);
                }}
              />
              Make custom items for unmatched lines
            </label>
            <textarea
              ref={foundryScriptRef}
              className='min-h-64 w-full flex-1 resize-y rounded-lg bg-background px-3 py-2 font-mono text-xs text-foreground ring-1 ring-white/15'
              readOnly
              value={foundryScript}
            />
            <div className='flex flex-wrap items-center gap-3'>
              <button
                className='self-start rounded-lg bg-primary px-4 py-2 text-sm text-primary-foreground'
                type='button'
                onClick={() => {
                  void navigator.clipboard.writeText(foundryScript).then(() => setFoundryCopied(true)).catch(() => {
                    foundryScriptRef.current?.focus();
                    foundryScriptRef.current?.select();
                  });
                }}
              >
                {foundryCopied ? 'Copied' : 'Copy'}
              </button>
              <button
                className='self-start rounded-lg bg-card px-4 py-2 text-sm text-foreground ring-1 ring-white/15 disabled:opacity-50'
                type='button'
                disabled={foundryPushing}
                onClick={() => void pushFoundry()}
              >
                {foundryPushing ? 'Pushing…' : 'Push to Foundry'}
              </button>
            </div>
            {foundryPushNote && <p className={`text-sm ${foundryPushFailed ? 'text-red-300' : 'text-muted-foreground'}`}>{foundryPushNote}</p>}
          </div>
        </div>
      )}
      {descriptionFull && (
        <div className='fixed inset-0 z-40 flex flex-col bg-background/95 p-6'>
          <div className='mx-auto flex w-full max-w-4xl flex-1 flex-col gap-3'>
            <div className='flex items-center justify-between'>
              <p className='text-sm text-muted-foreground'>Description</p>
              <button className='shop-action' type='button' onClick={() => setDescriptionFull(false)}>
                Done
              </button>
            </div>
            <textarea
              className='min-h-0 w-full flex-1 resize-none rounded-lg bg-card px-4 py-3 text-foreground ring-1 ring-white/15'
              value={shopDescription}
              onChange={(event) => setShopDescription(event.target.value)}
              autoFocus
            />
          </div>
        </div>
      )}
    </>
  );
}

type ShopsMainTab = 'generate' | 'saved';

function shopsMainTabFromPath() {
  const path = location.pathname.replace(/\/$/, '') || '/';
  return path === '/shops/library' ? 'saved' : 'generate';
}

const GENERATE_HELP =
  'Pick a counter, a settlement, and a level range. A bell curve puts most items near the middle of that range. An even spread gives every level the same chance. Rarity follows a weighted mix (mostly common, some uncommon, a little rare) unless you check specific rarities. Each line has a quantity, and any shop can roll a formula. Generate again to reshuffle and lean away from the last counter.';

const SAVED_HELP =
  'Publish a shop to share a snapshot. Update replaces that snapshot and keeps the same link. Publish a folder to share its /shops/folder/ page; unpublish turns that page off. Shops inside are published separately.';

function ShopsWorkspace() {
  const [tab, setTab] = useState<ShopsMainTab>(shopsMainTabFromPath);
  const [uiChrome, setUiChrome] = useState<ShopUiChrome>(readShopUiChrome);
  const [helpOpen, setHelpOpen] = useState(false);

  useEffect(() => {
    const onPop = () => setTab(shopsMainTabFromPath());
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  useEffect(() => {
    applyShopUiChrome(uiChrome);
    return () => applyShopUiChrome('default');
  }, [uiChrome]);

  const goTab = (next: ShopsMainTab) => {
    if (next === tab) return;
    const url = new URL(location.href);
    url.pathname = next === 'saved' ? '/shops/library' : '/shops';
    if (next === 'saved') url.searchParams.delete('id');
    history.pushState({}, '', url);
    setTab(next);
  };

  const tabClass = (active: boolean) =>
    `cursor-pointer rounded-t-lg px-4 py-2 text-sm ${active ? 'bg-white/10 text-foreground' : 'text-muted-foreground'}`;

  const setChrome = (next: ShopUiChrome) => {
    writeShopUiChrome(next);
    setUiChrome(next);
  };
  const uiToggle = (
    <label className='grid gap-1 text-[11px] uppercase tracking-wide text-muted-foreground'>
      UI
      <ShopUiChromeToggle value={uiChrome} onChange={setChrome} surface={uiChrome === 'wgu' ? 'wgu' : 'modern'} />
    </label>
  );

  const workspace = (
        <section className='px-8 pt-10 pb-16'>
          <div className='mx-auto grid max-w-6xl gap-6'>
            <div>
              <div className='flex flex-wrap items-end justify-between gap-4'>
                <h1 className='font-heading text-4xl text-foreground'>Shops</h1>
                {uiToggle}
              </div>
              <div className='mt-4 flex items-end gap-1 border-b border-white/10' role='tablist' aria-label='Shops'>
                <button className={tabClass(tab === 'generate')} type='button' role='tab' aria-selected={tab === 'generate'} onClick={() => goTab('generate')}>
                  Generate
                </button>
                <button className={tabClass(tab === 'saved')} type='button' role='tab' aria-selected={tab === 'saved'} onClick={() => goTab('saved')}>
                  Saved
                </button>
                <button
                  className='mb-1 ml-auto rounded-lg px-3 py-1.5 text-sm text-muted-foreground ring-1 ring-white/15 hover:text-foreground'
                  type='button'
                  onClick={() => setHelpOpen(true)}
                >
                  Help
                </button>
              </div>
            </div>
            {tab === 'generate' ? <ShopsPage /> : <ShopsLibrary embedded />}
            {helpOpen && createPortal(
              <div
                className='fixed inset-0 z-50 grid place-items-center bg-black/50 p-4'
                data-shop-ui={uiChrome}
                role='presentation'
                onClick={() => setHelpOpen(false)}
              >
                <div
                  className='max-w-lg rounded-xl bg-card p-5 text-sm leading-6 text-foreground shadow-2xl ring-1 ring-white/20'
                  role='dialog'
                  aria-labelledby='shops-help-title'
                  onClick={(event) => event.stopPropagation()}
                >
                  <div className='mb-3 flex items-start justify-between gap-3'>
                    <h2 id='shops-help-title' className='font-heading text-lg'>
                      {tab === 'generate' ? 'Generate' : 'Saved'}
                    </h2>
                    <button className='shop-action text-xs' type='button' onClick={() => setHelpOpen(false)}>
                      Close
                    </button>
                  </div>
                  <p className='text-muted-foreground'>{tab === 'generate' ? GENERATE_HELP : SAVED_HELP}</p>
                </div>
              </div>,
              document.body,
            )}
          </div>
        </section>
  );

  if (uiChrome === 'wgu') {
    return (
      <ShopWguShell>
        <div data-shop-ui='wgu'>
          <ShopWguHeader />
          <main>{workspace}</main>
        </div>
      </ShopWguShell>
    );
  }

  return (
    <div className='dark min-h-screen bg-background font-sans text-foreground antialiased' data-shop-ui='default'>
      <div className='bg-pattern' />
      <main className='relative z-10 min-h-screen bg-radial from-gray-800 to-gray-900'>
        <LauncherHeader />
        {workspace}
      </main>
    </div>
  );
}

function ShopStockTable({
  rows,
  stock,
  traits,
  markup,
  aonIndex,
  onRemove,
}: {
  rows: ShopStockItem[];
  stock: ShopStockItem[];
  traits: Trait[];
  markup: number;
  aonIndex: ReadonlyMap<string, string>;
  onRemove: (row: ShopStockItem, index: number) => void;
}) {
  const [menu, setMenu] = useState<{ x: number; y: number; row: ShopStockItem; index: number } | null>(null);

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

  return (
    <>
      <table className='w-full text-left text-sm'>
        <thead className='text-muted-foreground'>
          <tr>
            <th className='px-4 py-3 font-medium'>Qty</th>
            <th className='px-4 py-3 font-medium'>Name</th>
            <th className='px-4 py-3 font-medium'>Level</th>
            <th className='px-4 py-3 font-medium'>Rarity</th>
            <th className='px-4 py-3 font-medium'>Group</th>
            <th className='px-4 py-3 font-medium'>Price</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => {
            const index = stock.findIndex((item) => item.shopKey === row.shopKey);
            return (
              <tr className='border-t border-white/10' key={row.shopKey}>
                <td className='px-4 py-3'>{shopLineQuantity(row)} ×</td>
                <td
                  className='px-4 py-3'
                  onContextMenu={(event) => {
                    event.preventDefault();
                    event.stopPropagation();
                    setMenu({ x: event.clientX, y: event.clientY, row, index });
                  }}
                >
                  <ShopItemName item={row} traits={traits} markup={markup} aonIndex={aonIndex} />
                </td>
                <td className='px-4 py-3'>{row.level}</td>
                <td className='px-4 py-3'>{row.rarity}</td>
                <td className='px-4 py-3'>{shopShelf(row, traits)}</td>
                <td className='px-4 py-3'>{formatShopOffer(row, markup)}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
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
            onClick={() => {
              onRemove(menu.row, menu.index);
              setMenu(null);
            }}
          >
            Delete
          </button>
        </div>,
        document.body,
      )}
    </>
  );
}

function ShopDraftView({ id }: { id: string }) {
  const [page, setPage] = useState<{ name: string; draft: ShopDraft; folder: { id: string; name: string } | null } | null | undefined>(undefined);
  const [error, setError] = useState('');
  useEffect(() => {
    let cancelled = false;
    const done = shopTraceStart('draft view');
    void listOwned(SHOP_CONTENT_KIND)
      .then((rows) => {
        const node = rows.find((row) => row.id === id && row.kind === 'entry');
        const draft = node?.draft as ShopDraft | null | undefined;
        const parent = node?.parent_id
          ? rows.find((row) => row.id === node.parent_id && row.kind === 'folder')
          : undefined;
        const found = Boolean(node && draft);
        done({ id, rows: rows.length, found });
        if (cancelled) return;
        if (node && draft) {
          setPage({ name: node.name, draft, folder: parent ? { id: parent.id, name: parent.name } : null });
          return;
        }
        // Not the owner: a published shop's old /shops/view/{id} link lands on its public page.
        return readPublicTokenById(SHOP_CONTENT_KIND, id).then((token) => {
          if (cancelled) return;
          if (token) location.replace(shopPublicUrl(token));
          else setPage(null);
        });
      })
      .catch((cause: unknown) => {
        console.error('[wgui shops] draft view failed', cause);
        done({ id, failed: true });
        if (!cancelled) setError(cause instanceof Error ? cause.message : 'Could not open this shop.');
      });
    return () => {
      cancelled = true;
    };
  }, [id]);
  if (error) return <p className='p-8 text-sm text-red-300'>{error}</p>;
  if (page === undefined) return <p className='p-8 text-sm text-muted-foreground'>Loading shop…</p>;
  if (page === null) return <p className='p-8 text-sm text-muted-foreground'>This shop is not available.</p>;
  return (
    <ShopDocument
      cartKey={id}
      name={page.name}
      stock={page.draft.stock}
      pageStyle={resolveShopPageStyle(page.draft.style)}
      description={page.draft.description}
      folder={page.folder}
      allowFoundryPush
    />
  );
}

function ShopsApp() {
  const path = location.pathname.replace(/\/$/, '') || '/';
  const published = path.match(/^\/shops\/s\/([^/]+)$/);
  const view = path.match(/^\/shops\/view\/([^/]+)$/);
  const folder = path.match(/^\/shops\/folder\/([^/]+)$/);
  if (published) return <ShopsPublic token={decodeURIComponent(published[1])} />;
  if (view) return <ShopDraftView id={decodeURIComponent(view[1])} />;
  if (folder) return <ShopFolderDirectory id={decodeURIComponent(folder[1])} />;
  return <ShopsWorkspace />;
}

const root = document.getElementById('root') as HTMLElement;
root.removeAttribute('style');

createRoot(root).render(
  <StrictMode>
    <ShopsApp />
  </StrictMode>
);
