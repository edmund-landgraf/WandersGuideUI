import { isItemVisible } from '@content/content-hidden';
import { fetchContentAll, fetchContentSources } from '@content/content-store';
import { COMMON_CORE_ID } from '@constants/data';
import { convertToCp, priceToString, purchase } from '@items/currency-handler';
import { isItemArchaic } from '@items/inv-utils';
import type { Inventory, Item, Trait } from '@schemas/content';
import { labelToVariable } from '@variables/variable-utils';
import { useQuery } from '@tanstack/react-query';
import { uniq } from 'lodash-es';
import { ChevronDown } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { BooksPanel } from './phase1-builder-settings';
import { ConfirmDialog } from './phase1-campaign-settings';
import { useContentLinks } from './phase1-content-links';
import { createBlankPhase1Item, Phase1EditItemModal } from './phase1-edit-item-modal';
import { Phase1PickerModal } from './phase1-picker-modal';

export type AddItemKind = 'GIVE' | 'BUY' | 'FORMULA';

const BOOKS_BASELINE_PREFIX = 'phase1-add-items-books-baselined:';
const BOOKS_BASELINE_VERSION = '2';
const BASIC_PATHFINDER_BOOK_NAMES = new Set(['Player Core', 'Player Core 2', 'GM Core']);

function catalogSourceIds(enabledBookIds: number[]) {
  return uniq([COMMON_CORE_ID, ...enabledBookIds]).sort((a, b) => a - b);
}

function booksBaselineKey(characterId: number) {
  return `${BOOKS_BASELINE_PREFIX}${characterId}`;
}

function sameIdSet(left: number[], right: number[]) {
  if (left.length !== right.length) return false;
  const ids = new Set(left);
  return right.every((id) => ids.has(id));
}

function basicPathfinderBookIds(books: { id: number; name: string }[]) {
  return books.filter((book) => BASIC_PATHFINDER_BOOK_NAMES.has(book.name)).map((book) => book.id);
}

export function SelectAddItemsModal({
  inventory,
  characterId,
  enabledBookIds,
  onEnabledBooksChange,
  onAdd,
  onClose,
}: {
  inventory: Inventory | null | undefined;
  characterId?: number;
  enabledBookIds: number[];
  onEnabledBooksChange?: (enabled: number[]) => void;
  onAdd: (item: Item, type: AddItemKind, coins?: Inventory['coins']) => void | Promise<void>;
  onClose: () => void;
}) {
  const { open } = useContentLinks();
  const [tab, setTab] = useState<'items' | 'books'>('items');
  const books = useQuery({
    queryKey: ['phase1-add-items-books'],
    queryFn: async () => (await fetchContentSources('ALL-OFFICIAL-PUBLIC')).filter((book) => book.deprecated !== true),
    staleTime: Number.POSITIVE_INFINITY,
  });
  const sourceIds = useMemo(() => catalogSourceIds(enabledBookIds), [enabledBookIds]);
  const catalog = useQuery({
    queryKey: ['phase1-add-items', 'traits', { sources: sourceIds.join(',') }],
    queryFn: async () => {
      const [items, traits] = await Promise.all([
        fetchContentAll<Item>('item', sourceIds),
        fetchContentAll<Trait>('trait', sourceIds),
      ]);
      return {
        items: items.filter((item) => isItemVisible('CHARACTER', item) && !item.meta_data?.deprecated),
        traits,
      };
    },
    staleTime: Number.POSITIVE_INFINITY,
  });
  const items = useMemo(
    () => [...(catalog.data?.items ?? [])].sort((a, b) => (a.level === b.level ? a.name.localeCompare(b.name) : a.level - b.level)),
    [catalog.data]
  );
  const traitNames = useMemo(
    () => new Map((catalog.data?.traits ?? []).map((trait) => [trait.id, trait.name])),
    [catalog.data]
  );
  const [pendingBuy, setPendingBuy] = useState<Item | null>(null);
  const [menuId, setMenuId] = useState<number | null>(null);
  const [notice, setNotice] = useState<{ title: string; message: string; at: number } | null>(null);
  const dismissNotice = useCallback(() => setNotice(null), []);
  const [customDraft, setCustomDraft] = useState<Item | null>(null);
  const coins = inventory?.coins ?? { cp: 0, sp: 0, gp: 0, pp: 0 };

  useEffect(() => {
    if (!books.data || !onEnabledBooksChange) return;
    const pathfinderCoreIds = books.data.filter((book) => book.group === 'pathfinder-core').map((book) => book.id);
    const starfinderIds = new Set(books.data.filter((book) => book.group === 'starfinder-core').map((book) => book.id));
    const alreadyBaselined = characterId != null && window.localStorage.getItem(booksBaselineKey(characterId)) === BOOKS_BASELINE_VERSION;
    if (alreadyBaselined) return;
    const hasStarfinder = enabledBookIds.some((id) => starfinderIds.has(id));
    const hasWidePathfinderCore = sameIdSet(enabledBookIds, pathfinderCoreIds);
    if (enabledBookIds.length === 0 || hasStarfinder || hasWidePathfinderCore) {
      onEnabledBooksChange(basicPathfinderBookIds(books.data));
    }
    if (characterId != null) window.localStorage.setItem(booksBaselineKey(characterId), BOOKS_BASELINE_VERSION);
  }, [books.data, characterId, enabledBookIds, onEnabledBooksChange]);

  function toggleBooks(ids: number[], next: boolean) {
    if (!onEnabledBooksChange) return;
    onEnabledBooksChange(next ? uniq([...enabledBookIds, ...ids]) : enabledBookIds.filter((id) => !ids.includes(id)));
  }

  function injectBaseItem(item: Item): Item {
    const baseName = item.meta_data?.base_item;
    const baseItem = baseName
      ? catalog.data?.items.find((candidate) => labelToVariable(candidate.name) === labelToVariable(baseName))
      : undefined;
    if (!baseItem || !item.meta_data) return item;
    return { ...item, meta_data: { ...item.meta_data, base_item_content: baseItem } };
  }

  async function add(item: Item, type: AddItemKind, nextCoins?: Inventory['coins']) {
    await onAdd(injectBaseItem(item), type, nextCoins);
    setPendingBuy(null);
    setNotice({
      title: type === 'BUY' ? 'Item bought' : type === 'FORMULA' ? 'Formula added' : 'Item given',
      message: addNoticeMessage(item, type),
      at: Date.now(),
    });
  }

  const buyPrice = pendingBuy?.price
    ? {
        cp: Number(pendingBuy.price.cp) || undefined,
        sp: Number(pendingBuy.price.sp) || undefined,
        gp: Number(pendingBuy.price.gp) || undefined,
        pp: Number(pendingBuy.price.pp) || undefined,
      }
    : {};
  const resultingCoins = pendingBuy ? purchase(buyPrice, coins) : null;

  return (
    <>
      <Phase1PickerModal
        title='Add items'
        titleId='add-items-title'
        searchPlaceholder='Search all items'
        items={items}
        getName={(item) => item.name}
        getKey={(item) => String(item.id)}
        matchesSearch={(item, needle) =>
          item.name.toLowerCase().includes(needle) ||
          item.group.toLowerCase().includes(needle) ||
          item.description.toLowerCase().includes(needle)
        }
        loading={catalog.isLoading}
        error={catalog.isError ? (catalog.error instanceof Error ? catalog.error.message : 'Could not load items.') : null}
        empty='No matching items.'
        onClose={onClose}
        tabs={
          <div className='flex gap-1 border-b border-p1-border px-3 py-2' role='tablist' aria-label='Add items sections'>
            {([
              ['items', 'Items'],
              ['books', 'Books'],
            ] as const).map(([id, label]) => (
              <button
                key={id}
                type='button'
                role='tab'
                aria-selected={tab === id}
                className={`px-3 py-1.5 text-xs font-semibold ${tab === id ? 'bg-p1-accent text-p1-accent-ink' : 'text-p1-muted hover:bg-p1-hover hover:text-p1-text'}`}
                onClick={() => setTab(id)}
              >
                {label}
              </button>
            ))}
          </div>
        }
        panel={
          tab === 'books' ? (
            <div className='min-h-0 flex-1 overflow-y-auto'>
              <BooksPanel
                books={books.data ?? []}
                loading={books.isLoading}
                enabled={enabledBookIds}
                onToggle={(id, next) => toggleBooks([id], next)}
                onEnableAll={(ids) => toggleBooks(ids, true)}
                onUncheckAll={(ids) => toggleBooks(ids, false)}
              />
            </div>
          ) : undefined
        }
        headerAction={
          <button type='button' className='toolbar-button shrink-0' onClick={() => setCustomDraft(createBlankPhase1Item())}>
            Custom Item
          </button>
        }
        maxWidthClass='max-w-3xl'
        maxHeightClass='max-h-[min(82vh,720px)]'
        batchSize={24}
        renderItem={(item) => {
          const unaffordable = !canAffordItem(item, coins);
          const details = itemRowDetails(item, traitNames);
          return (
            <div className='flex items-center gap-2 border-b border-p1-border px-3 py-2'>
              <button
                type='button'
                className='min-w-0 flex-1 rounded-none bg-transparent py-0.5 text-left hover:bg-p1-hover'
                onClick={() => open(`link_item_${item.id}`)}
              >
                <div className='truncate text-sm text-p1-text'>{item.name}</div>
                <div className='truncate text-[10px] uppercase text-p1-faint'>{details}</div>
              </button>
              <span className={`shrink-0 text-xs tabular-nums ${unaffordable ? 'text-p1-danger-soft' : 'text-p1-muted'}`}>
                {formatItemPrice(item)}
              </span>
              <AddItemSplitButton
                open={menuId === item.id}
                unaffordable={unaffordable}
                onToggle={() => setMenuId((current) => (current === item.id ? null : item.id))}
                onBuy={() => {
                  setMenuId(null);
                  setPendingBuy(item);
                }}
                onGive={() => void add(item, 'GIVE')}
                onFormula={() => void add(item, 'FORMULA')}
              />
            </div>
          );
        }}
      />
      {pendingBuy && (
        <ConfirmDialog
          title={`Buy ${pendingBuy.name}`}
          confirmDanger={false}
          confirmLabel={resultingCoins ? 'Buy' : 'OK'}
          cancelLabel={resultingCoins ? 'Cancel' : 'Close'}
          message={
            resultingCoins ? (
              <p>
                This item costs {convertToCp(buyPrice) > 0 ? priceToString(buyPrice) : 'nothing'}. Your remaining coins will be{' '}
                {priceToString(resultingCoins)}.
              </p>
            ) : (
              <p>You do not have the funds to purchase this item.</p>
            )
          }
          onCancel={() => setPendingBuy(null)}
          onConfirm={async () => {
            if (!resultingCoins) {
              setPendingBuy(null);
              return;
            }
            const item = pendingBuy;
            setPendingBuy(null);
            await add(item, 'BUY', resultingCoins);
          }}
        />
      )}
      {notice && (
        <AddItemNotice key={notice.at} title={notice.title} message={notice.message} onClose={dismissNotice} />
      )}
      {customDraft && (
        <Phase1EditItemModal
          item={customDraft}
          title='Custom item'
          onSave={(item) => {
            void add(item, 'GIVE');
            setCustomDraft(null);
          }}
          onClose={() => setCustomDraft(null)}
        />
      )}
    </>
  );
}

function addNoticeMessage(item: Item, type: AddItemKind) {
  const name = item.name;
  if (type === 'GIVE') return `${name} given (free) to inventory.`;
  if (type === 'FORMULA') return `${name} formula given (free) to inventory.`;
  const cost = formatItemPrice(item);
  return `${name} bought for ${cost} and added to inventory.`;
}

function itemPrice(item: Item) {
  if (!item.price) return {};
  return {
    cp: Number(item.price.cp) || undefined,
    sp: Number(item.price.sp) || undefined,
    gp: Number(item.price.gp) || undefined,
    pp: Number(item.price.pp) || undefined,
  };
}

function canAffordItem(item: Item, coins: Inventory['coins']) {
  return purchase(itemPrice(item), coins) !== null;
}

function formatItemPrice(item: Item) {
  if (!item.price) return '—';
  const label = priceToString(itemPrice(item));
  return label === '—' ? '—' : label;
}

function itemRowDetails(item: Item, traitNames: Map<number, string>) {
  const parts = [`Lvl ${item.level}`];
  if (item.rarity && item.rarity !== 'COMMON') parts.push(item.rarity);
  if (item.availability) parts.push(item.availability);
  if (item.size && item.size !== 'MEDIUM') parts.push(item.size);
  if (isItemArchaic(item)) parts.push('ARCHAIC');
  for (const id of item.traits ?? []) {
    const name = traitNames.get(id);
    if (name) parts.push(name);
  }
  return parts.join(' · ');
}

function AddItemNotice({ title, message, onClose }: { title: string; message: string; onClose: () => void }) {
  useEffect(() => {
    const timer = window.setTimeout(onClose, 1000);
    function closeOnEscape(event: KeyboardEvent) {
      if (event.key !== 'Escape') return;
      event.stopImmediatePropagation();
      onClose();
    }
    document.addEventListener('keydown', closeOnEscape, true);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener('keydown', closeOnEscape, true);
    };
  }, [onClose]);
  return createPortal(
    <div
      className='fixed inset-0 z-[120] grid place-items-center bg-black/50 p-5'
      role='presentation'
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <section role='status' aria-live='polite' aria-labelledby='add-item-notice-title' className='w-full max-w-sm border border-p1-border bg-p1-surface p-5 shadow-2xl'>
        <h2 id='add-item-notice-title' className='text-lg font-semibold'>
          {title}
        </h2>
        <p className='mt-2 text-sm leading-6 text-p1-muted'>{message}</p>
      </section>
    </div>,
    document.body
  );
}

function AddItemSplitButton({
  open,
  unaffordable,
  onToggle,
  onBuy,
  onGive,
  onFormula,
}: {
  open: boolean;
  unaffordable: boolean;
  onToggle: () => void;
  onBuy: () => void;
  onGive: () => void;
  onFormula: () => void;
}) {
  const rootRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    function close(event: MouseEvent) {
      if (!rootRef.current?.contains(event.target as Node)) onToggle();
    }
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, [open, onToggle]);

  return (
    <div ref={rootRef} className='relative flex shrink-0' onMouseDown={(event) => event.stopPropagation()}>
      <button
        type='button'
        className={`h-7 border border-r-0 px-2.5 text-[11px] font-semibold hover:opacity-90 ${
          unaffordable
            ? 'border-p1-danger/50 bg-p1-danger/25 text-p1-danger-soft'
            : 'border-p1-border bg-p1-accent text-p1-accent-ink'
        }`}
        title={unaffordable ? 'Not enough coins' : undefined}
        onClick={onBuy}
      >
        Buy
      </button>
      <button
        type='button'
        className={`grid h-7 w-7 place-items-center border hover:opacity-90 ${
          unaffordable
            ? 'border-p1-danger/50 bg-p1-danger/25 text-p1-danger-soft'
            : 'border-p1-border bg-p1-accent text-p1-accent-ink'
        }`}
        aria-label='Give or add formula'
        aria-expanded={open}
        onClick={onToggle}
      >
        <ChevronDown size={14} />
      </button>
      {open && (
        <div className='absolute right-0 top-full z-20 mt-0.5 min-w-[7.5rem] border border-p1-border bg-p1-surface py-1 shadow-xl'>
          <button type='button' className='block w-full px-3 py-1.5 text-left text-xs hover:bg-p1-hover' onClick={onGive}>
            Give
          </button>
          <button type='button' className='block w-full px-3 py-1.5 text-left text-xs hover:bg-p1-hover' onClick={onFormula}>
            Formula
          </button>
        </div>
      )}
    </div>
  );
}
