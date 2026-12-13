import { useEffect, useRef, useState, type ReactNode } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { getContentDataFromHref } from '@common/rich_text_input/ContentLinkExtension';
import { fetchContentById } from '@content/content-store';
import { getConditionByName } from '@conditions/condition-handler';
import { compileWgText } from '@pages/phase1/phase1-markdown';
import { normalizeMarkdownTables, resolveAonHref, toStandard2eProse } from '@utils/foundry-text';
import { ShopPopout } from './shop-popout';
import { fetchPf2eEquipmentText, fillMissingShopAon, fillMissingShopPrices, loadShopAonIndex, loadShopPriceIndex, priceFromStatBlock } from './shops-pf2e';
import { listOwned, readPublic, readPublicFolder } from '../../syndication/store';
import { folderShopVariant, levelSpan, ownerFolderDirectory, publicFolderDirectory, type FolderDirectory } from './shops-folder';
import { LauncherHeader } from './launcher-header';
import { asContentType, loadShopFoundryLookup, shopLootActorManifest, shopStockFoundryManifest, type ShopFoundryLookup } from './shops-export';
import { formatShopPushResult, pushShopManifestToFoundry, shopManifestSkipped, shopPushResultFailed } from './shops-foundry-push';
import { cartFoundryTitle, cartLineKey, cartTotalGp, itemCopper, lineGold, readShopCart, writeShopCart, type ShopCartLine } from './shops-cart';
import { formatCopperOffer, formulaCopper, priceAsGp, shelfFromLabels, SHOP_SHELVES } from './shops-generate';
import {
  DEFAULT_SHOP_PAGE_STYLE,
  resolveShopPageStyle,
  shopChromeClasses,
  shopSheetVariant,
  ShopPageStyleToggle,
  ShopWguHeader,
  ShopWguShell,
  type ShopSheetVariant,
} from './shops-style';
import { SHOP_CONTENT_KIND, shopTraceStart, type ShopDraft, type ShopPageStyle, type ShopStockRow } from './shops-syndicate';
import type { SyndicatedNode } from '../../syndication/nodes';

export function prepareShopProse(text: string) {
  return htmlInlineToMarkdown(normalizeMarkdownTables(toStandard2eProse(compileWgText(text))));
}

/** Common HTML formatting becomes markdown; leftover tags are dropped so raw markup is not shown. */
function htmlInlineToMarkdown(text: string): string {
  if (!text || !text.includes('<')) return text;
  let out = text;
  out = out.replace(/<h([1-6])\b[^>]*>([\s\S]*?)<\/h\1>/gi, (_match, level: string, inner: string) => {
    return `\n${'#'.repeat(Number(level))} ${inner.trim()}\n\n`;
  });
  out = out.replace(/<(strong|b)\b[^>]*>([\s\S]*?)<\/\1>/gi, '**$2**');
  out = out.replace(/<(em|i)\b[^>]*>([\s\S]*?)<\/\1>/gi, '*$2*');
  out = out.replace(/<li\b[^>]*>([\s\S]*?)<\/li>/gi, (_match, inner: string) => `\n- ${inner.trim()}`);
  out = out.replace(/<\/?(?:ul|ol|div|span|section)\b[^>]*>/gi, '\n');
  out = out.replace(/<\/?[a-z][a-z0-9]*\b[^>]*>/gi, '');
  return out.replace(/&nbsp;/gi, ' ').replace(/&amp;/gi, '&').replace(/&lt;/gi, '<').replace(/&gt;/gi, '>').replace(/\n{3,}/g, '\n\n');
}

export function ShopProse({ text, className, homebrew = false }: { text: string; className?: string; homebrew?: boolean }) {
  const [follow, setFollow] = useState<{ href: string; title: string } | null>(null);
  return (
    <div className={className}>
      <ShopMarkdown text={text} homebrew={homebrew} onOpen={setFollow} />
      {follow && <ShopFollow href={follow.href} title={follow.title} homebrew={homebrew} onOpen={setFollow} />}
    </div>
  );
}

function ShopMarkdown({
  text,
  homebrew,
  onOpen,
}: {
  text: string;
  homebrew: boolean;
  onOpen: (next: { href: string; title: string }) => void;
}) {
  const line = homebrew ? 'border-[#8a5a22]/35' : 'border-white/15';
  const heading = homebrew ? 'text-[#6b1d14]' : 'text-[#fafafa]';
  return (
    <ReactMarkdown
      remarkPlugins={[remarkGfm]}
      components={{
        p: ({ children }) => <p className='mb-2 last:mb-0'>{children}</p>,
        h1: ({ children }) => <p className={`mb-1 mt-3 text-xs font-semibold uppercase tracking-wide ${heading}`}>{children}</p>,
        h2: ({ children }) => <p className={`mb-1 mt-3 text-xs font-semibold uppercase tracking-wide ${heading}`}>{children}</p>,
        h3: ({ children }) => <p className={`mb-1 mt-3 text-xs font-semibold uppercase tracking-wide ${heading}`}>{children}</p>,
        h4: ({ children }) => <p className={`mb-1 mt-3 text-xs font-semibold uppercase tracking-wide ${heading}`}>{children}</p>,
        ul: ({ children }) => <ul className='mb-2 list-disc pl-4'>{children}</ul>,
        ol: ({ children }) => <ol className='mb-2 list-decimal pl-4'>{children}</ol>,
        hr: () => <hr className={`my-2 border-0 border-t ${line}`} />,
        table: ({ children }) => (
          <div className='mb-2 overflow-x-auto'>
            <table className='w-full border-collapse text-left text-[11px] leading-4'>{children}</table>
          </div>
        ),
        th: ({ children }) => <th className={`border-b px-1 py-1 font-semibold ${line}`}>{children}</th>,
        td: ({ children }) => <td className={`border-b px-1 py-1 align-top ${line}`}>{children}</td>,
        code: ({ children }) => {
          const value = String(children ?? '');
          const glyph = value.startsWith('action_symbol_')
            ? ({ '1': '◆', '2': '◆◆', '3': '◆◆◆', '4': '◇', '5': '↩' } as Record<string, string>)[value.replace('action_symbol_', '')]
            : undefined;
          if (glyph) return <span>{glyph}</span>;
          return <code>{children}</code>;
        },
        a: ({ href, children }) => {
          const resolved = resolveAonHref(href);
          const content = getContentDataFromHref(resolved ?? href ?? '');
          if (content) {
            const label = linkLabel(children);
            return (
              <button
                type='button'
                className={homebrew ? 'underline decoration-[#6b1d14]/50 underline-offset-2' : 'underline decoration-white/40 underline-offset-2'}
                onClick={(event) => {
                  event.preventDefault();
                  event.stopPropagation();
                  onOpen({ href: `link_${content.type}_${String(content.id).replace(/ /g, '~')}`, title: label });
                }}
              >
                {children}
              </button>
            );
          }
          if (resolved && /^https?:\/\//i.test(resolved)) {
            return <a href={resolved} target='_blank' rel='noreferrer' className='underline underline-offset-2'>{children}</a>;
          }
          return <span>{children}</span>;
        },
      }}
    >
      {prepareShopProse(text)}
    </ReactMarkdown>
  );
}

function linkLabel(children: ReactNode): string {
  if (typeof children === 'string') return children.replace(/^_|_$/g, '');
  if (Array.isArray(children)) return children.map((child) => linkLabel(child)).join('');
  if (children && typeof children === 'object' && 'props' in children) {
    return linkLabel((children.props as { children?: ReactNode }).children);
  }
  return 'Details';
}

function ShopFollow({
  href,
  title,
  homebrew,
  onOpen,
}: {
  href: string;
  title: string;
  homebrew: boolean;
  onOpen: (next: { href: string; title: string }) => void;
}) {
  const [body, setBody] = useState<string | null>(null);
  const [missing, setMissing] = useState(false);
  useEffect(() => {
    let cancelled = false;
    setBody(null);
    setMissing(false);
    void linkedDescription(href).then((text) => {
      if (cancelled) return;
      if (!text) setMissing(true);
      else setBody(text);
    });
    return () => {
      cancelled = true;
    };
  }, [href]);
  const muted = homebrew ? 'text-[#5c4630]' : 'text-[#b5b5b5]';
  return (
    <div className={`mt-3 border-t pt-3 ${homebrew ? 'border-[#8a5a22]/40' : 'border-white/15'}`}>
      <p className={`text-[11px] uppercase tracking-wide ${muted}`}>{title}</p>
      {body == null && !missing && <p className={`mt-2 text-xs ${muted}`}>Loading…</p>}
      {missing && <p className={`mt-2 text-xs ${muted}`}>No description for this link.</p>}
      {body && <div className='mt-2'><ShopMarkdown text={body} homebrew={homebrew} onOpen={onOpen} /></div>}
    </div>
  );
}

async function linkedDescription(href: string) {
  const data = getContentDataFromHref(href);
  if (!data) return '';
  if (data.type === 'condition') return getConditionByName(data.id)?.description ?? '';
  const id = Number(data.id);
  const contentType = asContentType(data.type);
  if (!contentType || !Number.isFinite(id)) return '';
  const record = await fetchContentById<Record<string, unknown>>(contentType, id);
  if (!record) return '';
  return ['description', 'special']
    .map((field) => record[field])
    .filter((value): value is string => typeof value === 'string' && value.trim().length > 0)
    .join('\n\n');
}

export const HOMEBREW_CSS = `
@import url('https://fonts.googleapis.com/css2?family=Cinzel:wght@600;700&family=Crimson+Pro:ital,wght@0,400;0,600;1,400&family=IM+Fell+English:ital@0;1&display=swap');
.brew-v3 {
  padding: 36px 16px 72px;
  color: #3b2414;
}
.brew-v3 .brew-sheet {
  max-width: 880px;
  margin: 0 auto;
  padding: 42px 52px 64px;
  color: #3b2414;
  background:
    repeating-linear-gradient(0deg, rgba(90, 60, 20, 0.018) 0 1px, transparent 1px 4px),
    radial-gradient(ellipse at 50% 8%, #fff8e8, transparent 46%),
    linear-gradient(180deg, #f8efd8 0%, #f3e6c8 100%);
  box-shadow:
    0 0 0 1px #5a3a1c,
    0 0 0 10px #f3e6c8,
    0 0 0 11px #8a5a22,
    0 28px 70px rgba(0,0,0,0.5);
  font-family: "Crimson Pro", Georgia, serif;
  font-size: 16.5px;
  line-height: 1.4;
}
.brew-masthead { text-align: center; margin: 0 0 22px; }
.brew-folder {
  margin: 0 0 14px;
  font-family: Cinzel, Palatino, serif;
  font-size: 1.15rem;
  letter-spacing: 0.16em;
  text-transform: uppercase;
}
.brew-folder a { color: #6b1d14; }
.brew-rule-double {
  height: 5px;
  border: 0;
  border-top: 2px solid #6b3a1f;
  border-bottom: 1px solid #6b3a1f;
  background: none;
}
.brew-rule-thin {
  height: 0;
  margin: 0;
  border: 0;
  border-top: 1px solid #6b3a1f;
}
.brew-v3 h1 {
  margin: 10px 0 12px;
  padding: 0;
  border: 0;
  font-family: "IM Fell English", Palatino, serif;
  font-size: 2.6rem;
  font-weight: 400;
  letter-spacing: 0.12em;
  text-transform: uppercase;
  color: #6b1d14;
}
.brew-note {
  margin: 10px 0 20px;
  text-align: center;
  font-style: italic;
  color: #6b4a2e;
}
.brew-v3 table { width: 100%; border-collapse: collapse; }
.brew-v3 th {
  font-family: Cinzel, Palatino, serif;
  font-size: 0.68rem;
  font-weight: 700;
  letter-spacing: 0.14em;
  text-transform: uppercase;
  color: #6b1d14;
  text-align: left;
  padding: 8px 10px 10px;
  border-bottom: 2px solid #6b3a1f;
}
.brew-v3 td {
  padding: 9px 10px;
  border-bottom: 1px solid rgba(107, 58, 31, 0.22);
  vertical-align: middle;
  color: #3b2414;
}
.brew-v3 tbody tr:nth-child(even) { background: rgba(139, 90, 40, 0.13); }
.brew-v3 th:nth-child(1), .brew-v3 td:nth-child(1) { width: 4.2rem; white-space: nowrap; }
.brew-v3 .brew-dir th:nth-child(1), .brew-v3 .brew-dir td:nth-child(1) { width: auto; white-space: normal; }
.brew-v3 .brew-dir a { color: #6b1d14; }
.brew-v3 th:nth-child(2), .brew-v3 td:nth-child(2) { width: auto; }
.brew-v3 th:nth-child(n+3), .brew-v3 td:nth-child(n+3) { width: 6.2rem; white-space: nowrap; }
.brew-v3 .brew-cart th:nth-child(1), .brew-v3 .brew-cart td:nth-child(1) { width: auto; white-space: normal; }
.brew-v3 .brew-cart th:nth-child(n+2), .brew-v3 .brew-cart td:nth-child(n+2) { width: 5.5rem; white-space: nowrap; text-align: right; font-variant-numeric: tabular-nums; }
.brew-v3 .brew-cart th:last-child, .brew-v3 .brew-cart td:last-child { width: 5rem; }
.brew-v3 button {
  color: #6b1d14;
  background: none;
  border: 0;
  padding: 0;
  font: inherit;
  text-decoration: underline;
  text-decoration-color: rgba(107, 29, 20, 0.45);
  text-underline-offset: 3px;
  cursor: pointer;
}
.brew-v3 .brew-sheet .text-foreground,
.brew-v3 .brew-sheet .text-muted-foreground,
.brew-v3 .brew-sheet button,
.brew-v3 .brew-sheet label,
.brew-v3 .brew-sheet input,
.brew-v3 .brew-sheet td { color: #3b2414; }
.brew-v3 .brew-sheet .foundry-import,
.brew-v3 .brew-sheet .foundry-import p,
.brew-v3 .brew-sheet .foundry-import label,
.brew-v3 .brew-sheet .foundry-import input,
.brew-v3 .brew-sheet .foundry-import textarea { color: #f5f5f4; }
.brew-v3 .brew-sheet .foundry-import button {
  color: #1c1917;
  background: #f5f5f4;
  border: 0;
  border-radius: 0.5rem;
  padding: 0.5rem 1rem;
  font-family: ui-sans-serif, system-ui, sans-serif;
  font-size: 0.875rem;
  line-height: 1.25rem;
  text-decoration: none;
}
.brew-v3 .brew-sheet .foundry-import button.foundry-push { background: #fde68a; }
.brew-v3 .brew-sheet .foundry-import button.foundry-text {
  color: #f5f5f4;
  background: none;
  padding: 0;
  text-decoration: underline;
  text-underline-offset: 3px;
}
.brew-v3 .brew-sheet .foundry-import input,
.brew-v3 .brew-sheet .foundry-import textarea {
  background: rgba(0, 0, 0, 0.45);
  text-decoration: none;
}
.brew-v3 .brew-sheet .foundry-push-error { color: #9b1c1c; }
.brew-v3 .brew-sheet .border-white\\/10,
.brew-v3 .brew-sheet .border-b { border-color: rgba(107, 58, 31, 0.28); }
`;

function shownPrice(price: string, inGp: boolean) {
  const plain = price.replace(/\*$/, '');
  return inGp ? priceAsGp(plain) : plain;
}

function stockNameVariant(homebrew: boolean, variant?: ShopSheetVariant): ShopSheetVariant {
  return variant ?? (homebrew ? 'homebrew' : 'modern');
}

function StockName({ row, homebrew = false, variant, inGp = false }: { row: ShopStockRow; homebrew?: boolean; variant?: ShopSheetVariant; inGp?: boolean }) {
  const sheet = stockNameVariant(homebrew, variant);
  const brew = sheet === 'homebrew';
  const description = useShopItemText(row);
  const cardClassName = brew
    ? 'w-[360px] max-h-[min(50vh,420px)] overflow-y-auto bg-[#f7edd4] p-4 text-left text-[#1c140c] shadow-2xl ring-1 ring-[#8a5a22]'
    : sheet === 'wgu'
      ? 'w-[360px] max-h-[min(50vh,420px)] overflow-y-auto rounded-[var(--p1-radius)] bg-p1-surface p-4 text-left text-p1-text shadow-lg ring-1 ring-p1-border'
      : 'w-[360px] max-h-[min(50vh,420px)] overflow-y-auto rounded-xl bg-[#1c1c1c] p-4 text-left text-[#fafafa] shadow-2xl ring-1 ring-white/25';
  const titleClassName = brew
    ? 'font-serif text-lg text-[#6b1d14]'
    : sheet === 'wgu'
      ? 'font-heading text-base text-p1-text'
      : 'font-heading text-base text-[#fafafa]';
  const metaClass = brew
    ? 'text-[11px] uppercase tracking-wide text-[#5c4630]'
    : sheet === 'wgu'
      ? 'text-[11px] uppercase tracking-wide text-p1-muted'
      : 'text-[11px] uppercase tracking-wide text-[#b5b5b5]';
  return (
    <span className='inline-flex items-baseline gap-2'>
    <ShopPopout
      label={row.name}
      href={row.aon}
      cardClassName={cardClassName}
      titleClassName={titleClassName}
    >
      <p className={metaClass}>
        Level {row.level} · {row.rarity} · {shelfGroup(row)} · {sourceLabel(row)}
      </p>
      {row.traits.length > 0 && (
        <div className='mt-2 flex flex-wrap gap-1'>
          {row.traits.map((name) => (
            <span key={name} className={brew ? 'rounded bg-[#6b1d14]/10 px-1.5 py-0.5 text-[10px] uppercase text-[#6b1d14]' : sheet === 'wgu' ? 'rounded bg-p1-inset px-1.5 py-0.5 text-[10px] uppercase text-p1-muted' : 'rounded bg-white/10 px-1.5 py-0.5 text-[10px] uppercase text-[#d4d4d4]'}>
              {name}
            </span>
          ))}
        </div>
      )}
      <p className={brew ? 'mt-3 text-xs text-[#5c4630]' : sheet === 'wgu' ? 'mt-3 text-xs text-p1-muted' : 'mt-3 text-xs text-[#b5b5b5]'}>
        {shownPrice(row.price, inGp)}
        {row.bulk ? ` · Bulk ${row.bulk}` : ''}
      </p>
      {description && (
        <ShopProse
          text={description}
          homebrew={brew}
          className={brew ? 'mt-3 text-sm leading-6 text-[#1c140c]' : sheet === 'wgu' ? 'mt-3 text-sm leading-6 text-p1-text' : 'mt-3 text-sm leading-6 text-[#f4f4f5]'}
        />
      )}
    </ShopPopout>
    {row.aon && (
      <a
        href={row.aon}
        target='_blank'
        rel='noreferrer'
        title='Archives of Nethys'
        className={brew ? 'text-[11px] uppercase tracking-wide text-[#6b1d14] underline' : sheet === 'wgu' ? 'text-[11px] uppercase tracking-wide text-p1-accent underline' : 'text-[11px] uppercase tracking-wide underline'}
      >
        AoN
      </a>
    )}
    </span>
  );
}

function summaryIsCutOff(text: string) {
  return /(?:\u2026|\.{3})\s*$/.test(text.trim());
}

function useShopItemText(row: ShopStockRow) {
  const [text, setText] = useState(row.description);
  useEffect(() => {
    setText(row.description);
    if (row.source !== 'pf2e' || !summaryIsCutOff(row.description)) return;
    let cancelled = false;
    void fetchPf2eEquipmentText(row.id).then((full) => {
      if (!cancelled && full) setText(full);
    });
    return () => {
      cancelled = true;
    };
  }, [row.description, row.id, row.source]);
  return text;
}

function withKnownOffer(rows: ShopStockRow[]) {
  return rows.map((row) => {
    if (itemCopper(row.price) > 0) return row;
    if (row.name.startsWith('Formula: ') || row.group === 'FORMULA') {
      const price = formatCopperOffer(formulaCopper(row.level));
      return price === '—' ? row : { ...row, price };
    }
    return row;
  });
}

function groupLabel(group: string) {
  return group.replaceAll('_', ' ').toLowerCase().replace(/\b\w/g, (letter) => letter.toUpperCase());
}

/** Armor, Potions, Formulas, and the other generator shelves. AON and Foundry are sources. */
function shelfGroup(row: ShopStockRow) {
  if (row.shelf) return row.shelf;
  return shelfFromLabels({ name: row.name, group: row.group, traits: row.traits });
}

/** Foundry catalog, the PF2e database (shown as AON), or Wanderer's Guide. */
function sourceLabel(row: ShopStockRow) {
  if (row.catalog === 'FOUNDRY' || row.group === 'FOUNDRY' || row.group === 'AON') return 'Foundry';
  if (row.source === 'pf2e') return 'AON';
  return 'WG';
}

function filterStockByTitle<T extends { name: string }>(rows: T[], query: string): T[] {
  const needle = query.trim().toLowerCase();
  if (!needle) return rows;
  return rows.filter((row) => row.name.toLowerCase().includes(needle));
}

function StockTitleSearch({
  value,
  onChange,
  homebrew = false,
  variant,
}: {
  value: string;
  onChange: (value: string) => void;
  homebrew?: boolean;
  variant?: ShopSheetVariant;
}) {
  const sheet = stockNameVariant(homebrew, variant);
  return (
    <input
      type='search'
      value={value}
      placeholder='Search items'
      aria-label='Search items'
      onChange={(event) => onChange(event.target.value)}
      className={sheet === 'homebrew'
        ? 'w-56 rounded border border-[#6b3a1f]/40 bg-transparent px-2 py-1 font-serif text-sm'
        : sheet === 'wgu'
          ? 'w-56 rounded-[var(--p1-radius)] bg-p1-inset px-3 py-1.5 text-sm text-p1-text ring-1 ring-p1-border'
          : 'w-56 rounded-lg bg-white/5 px-3 py-1.5 text-sm text-foreground ring-1 ring-white/20'}
    />
  );
}

function groupedStock(stock: ShopStockRow[]) {
  const buckets = new Map<string, ShopStockRow[]>();
  for (const row of stock) {
    const key = shelfGroup(row) || 'Other';
    const rows = buckets.get(key);
    if (rows) rows.push(row);
    else buckets.set(key, [row]);
  }
  const rank = new Map(SHOP_SHELVES.map((name, index) => [name, index]));
  return [...buckets.entries()]
    .sort(([left], [right]) => (rank.get(left) ?? 99) - (rank.get(right) ?? 99) || groupLabel(left).localeCompare(groupLabel(right)))
    .map(([group, rows]) => ({
      group,
      rows: [...rows].sort((left, right) => left.name.localeCompare(right.name) || left.level - right.level),
    }));
}

const GROUPINGS_SESSION_KEY = 'wg-shop-use-groupings';
const IN_GP_SESSION_KEY = 'wg-shop-in-gp';

function readFlag(key: string, fallback: boolean) {
  try {
    const stored = sessionStorage.getItem(key);
    if (stored === null) return fallback;
    return stored !== '0';
  } catch {
    return fallback;
  }
}

function writeFlag(key: string, value: boolean) {
  try {
    sessionStorage.setItem(key, value ? '1' : '0');
  } catch {
    // Private mode can block storage; the in-memory checkbox still works.
  }
}

export function readGroupingsPreference(): boolean {
  return readFlag(GROUPINGS_SESSION_KEY, true);
}

export function writeGroupingsPreference(value: boolean) {
  writeFlag(GROUPINGS_SESSION_KEY, value);
}

function ShopViewToggles({
  useGroupings,
  inGp,
  onGroupings,
  onInGp,
}: {
  useGroupings: boolean;
  inGp: boolean;
  onGroupings: (value: boolean) => void;
  onInGp: (value: boolean) => void;
}) {
  return (
    <div className='flex flex-wrap items-center gap-4 text-sm'>
      <label className='flex items-center gap-2'>
        <input type='checkbox' checked={useGroupings} onChange={(event) => onGroupings(event.target.checked)} />
        Use groupings
      </label>
      <label className='flex items-center gap-2'>
        <input type='checkbox' checked={inGp} onChange={(event) => onInGp(event.target.checked)} />
        In gp
      </label>
    </div>
  );
}

function ShopDescription({ text, homebrew }: { text: string; homebrew: boolean }) {
  const long = text.trim().length > 280 || text.split('\n').length > 4;
  const body = <ShopProse text={text} homebrew={homebrew} className={homebrew ? 'brew-note' : 'max-w-3xl text-sm leading-6 text-muted-foreground'} />;
  if (!long) return body;
  if (homebrew) {
    return (
      <details className='border-b border-[#6b3a1f]/30'>
        <summary className='cursor-pointer py-2 text-center font-serif text-sm uppercase tracking-wide text-[#6b1d14]'>
          Description
        </summary>
        {body}
      </details>
    );
  }
  return (
    <details className='group max-w-3xl rounded-xl bg-white/5 ring-1 ring-white/20'>
      <summary className='cursor-pointer list-none px-4 py-2 text-xs font-medium uppercase tracking-wide text-muted-foreground marker:content-none [&::-webkit-details-marker]:hidden'>
        <span className='mr-2 inline-block w-3 transition-transform group-open:rotate-90' aria-hidden>▸</span>
        Description
      </summary>
      <div className='px-4 pb-4'>{body}</div>
    </details>
  );
}

type FoundryStockLine = { id?: number; name: string; quantity?: number };

function ShopLootActorButtons({
  shopKey,
  title,
  stock,
  compact = false,
}: {
  shopKey: string;
  title: string;
  stock: FoundryStockLine[];
  compact?: boolean;
}) {
  const [busy, setBusy] = useState<'upsert' | 'delete' | null>(null);
  const [note, setNote] = useState('');
  const [failed, setFailed] = useState(false);
  const run = async (action: 'upsert' | 'delete') => {
    if (busy) return;
    setBusy(action);
    setNote('');
    setFailed(false);
    try {
      const lookup = action === 'delete' ? null : await loadShopFoundryLookup();
      const manifest = shopLootActorManifest(action, title, shopKey, stock, lookup);
      const status = await pushShopManifestToFoundry(manifest);
      setNote(formatShopPushResult(status, shopManifestSkipped(manifest)));
      setFailed(shopPushResultFailed(status));
    } catch (cause) {
      setNote(cause instanceof Error ? cause.message : 'Could not update the loot actor.');
      setFailed(true);
    } finally {
      setBusy(null);
    }
  };
  return (
    <span className='inline-flex flex-wrap items-center gap-3'>
      <button
        className='underline underline-offset-2 disabled:opacity-50'
        type='button'
        disabled={busy !== null || stock.length === 0}
        title="Create or update this shop's loot actor"
        onClick={() => void run('upsert')}
      >
        {busy === 'upsert' ? 'Working…' : compact ? 'Loot' : 'Make loot actor'}
      </button>
      <button
        className='underline underline-offset-2 disabled:opacity-50'
        type='button'
        disabled={busy !== null}
        title="Delete this shop's loot actor"
        onClick={() => void run('delete')}
      >
        {busy === 'delete' ? 'Working…' : compact ? 'Delete loot' : 'Delete loot actor'}
      </button>
      {note ? <span className={`text-sm ${failed ? 'text-red-300' : ''}`}>{note}</span> : null}
    </span>
  );
}

/** Export always; Push only when this viewer may talk to their paired Foundry world. */
function ShopFoundryExport({
  allowFoundryPush,
  loadPayload,
  lootShop,
}: {
  allowFoundryPush: boolean;
  loadPayload: () => { title: string; stock: FoundryStockLine[] };
  lootShop?: { shopKey: string; title: string; stock: FoundryStockLine[] };
}) {
  const [foundryNote, setFoundryNote] = useState('');
  const [foundryCustomOnUnmatched, setFoundryCustomOnUnmatched] = useState(false);
  const [foundryDraft, setFoundryDraft] = useState<{
    title: string;
    stock: FoundryStockLine[];
    when: Date;
    lookup: ShopFoundryLookup | null;
  } | null>(null);
  const [foundryCopied, setFoundryCopied] = useState(false);
  const [foundryPushing, setFoundryPushing] = useState(false);
  const [foundryPushNote, setFoundryPushNote] = useState('');
  const [foundryPushFailed, setFoundryPushFailed] = useState(false);
  const foundryPushAbort = useRef<AbortController | null>(null);
  const foundryScriptRef = useRef<HTMLTextAreaElement>(null);
  const closeFoundryDialog = () => {
    foundryPushAbort.current?.abort();
    foundryPushAbort.current = null;
    setFoundryDraft(null);
  };
  const openFoundry = async () => {
    setFoundryCopied(false);
    setFoundryPushNote('');
    setFoundryPushFailed(false);
    setFoundryNote('');
    setFoundryCustomOnUnmatched(false);
    const lookup = await loadShopFoundryLookup();
    const payload = loadPayload();
    setFoundryDraft({ ...payload, when: new Date(), lookup });
  };
  const foundryManifest = foundryDraft
    ? shopStockFoundryManifest(foundryDraft.title, foundryDraft.stock, foundryDraft.when, foundryDraft.lookup, foundryNote, { customOnUnmatched: foundryCustomOnUnmatched })
    : null;
  const foundryScript = foundryManifest ? JSON.stringify(foundryManifest, null, 2) : null;
  const pushManifest = async (manifest: NonNullable<typeof foundryManifest>) => {
    foundryPushAbort.current?.abort();
    const abort = new AbortController();
    foundryPushAbort.current = abort;
    setFoundryPushing(true);
    setFoundryPushNote('');
    setFoundryPushFailed(false);
    try {
      const status = await pushShopManifestToFoundry(manifest, {
        signal: abort.signal,
        onStatus: (progress) => {
          if (!abort.signal.aborted) setFoundryPushNote(formatShopPushResult(progress));
        },
      });
      setFoundryPushNote(formatShopPushResult(status, shopManifestSkipped(manifest)));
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
  const pushFoundry = async () => {
    if (!foundryManifest) return;
    await pushManifest(foundryManifest);
  };
  const pushFromPage = async () => {
    if (foundryPushing) return;
    setFoundryCopied(false);
    setFoundryPushNote('');
    setFoundryPushFailed(false);
    const lookup = await loadShopFoundryLookup();
    const payload = loadPayload();
    const manifest = shopStockFoundryManifest(payload.title, payload.stock, new Date(), lookup, foundryNote, { customOnUnmatched: foundryCustomOnUnmatched });
    await pushManifest(manifest);
  };
  return (
    <>
      <button className='underline underline-offset-2' type='button' onClick={() => void openFoundry()}>
        Export to Foundry
      </button>
      {allowFoundryPush ? (
        <button className='underline underline-offset-2 disabled:opacity-50' type='button' disabled={foundryPushing} onClick={() => void pushFromPage()}>
          {foundryPushing && foundryScript === null ? 'Pushing…' : 'Push to Foundry'}
        </button>
      ) : null}
      {allowFoundryPush && lootShop ? (
        <ShopLootActorButtons shopKey={lootShop.shopKey} title={lootShop.title} stock={lootShop.stock} />
      ) : null}
      {foundryPushNote && foundryScript === null ? (
        <p className={`w-full text-sm ${foundryPushFailed ? 'foundry-push-error text-red-300' : 'text-foreground'}`}>{foundryPushNote}</p>
      ) : null}
      {foundryScript !== null && (
        <div className='foundry-import fixed inset-0 z-40 flex items-center justify-center bg-black/60 p-6'>
          <div className='flex max-h-full w-full max-w-2xl flex-col gap-3 rounded-lg bg-[#1c1917] p-4 text-stone-100 ring-1 ring-white/15'>
            <div className='flex items-center justify-between gap-3'>
              <p className='text-sm text-stone-100'>Foundry import script</p>
              <button className='foundry-text underline underline-offset-2' type='button' onClick={closeFoundryDialog}>Close</button>
            </div>
            <p className='text-sm text-stone-300'>Copy this and paste it into Foundry’s Import AMBA manifest dialog{allowFoundryPush ? ', or Push to send it straight to your paired Foundry world' : ''}.</p>
            <label className='grid gap-1 text-sm text-stone-300'>
              Optional note
              <input
                className='rounded-lg bg-black/40 px-3 py-2 text-stone-100 ring-1 ring-white/15'
                value={foundryNote}
                placeholder='Appended to the folder name'
                onChange={(event) => {
                  setFoundryCopied(false);
                  setFoundryNote(event.target.value);
                }}
              />
            </label>
            <label className='flex items-center gap-2 text-sm text-stone-300'>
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
              className='min-h-64 w-full flex-1 resize-y rounded-lg bg-black/40 px-3 py-2 font-mono text-xs text-stone-100 ring-1 ring-white/15'
              readOnly
              value={foundryScript}
            />
            <div className='flex flex-wrap items-center gap-3'>
              <button
                className='self-start rounded-lg bg-stone-100 px-4 py-2 text-sm text-stone-900'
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
              {allowFoundryPush ? (
                <button
                  className='foundry-push self-start rounded-lg bg-amber-200 px-4 py-2 text-sm text-stone-900 disabled:opacity-50'
                  type='button'
                  disabled={foundryPushing}
                  onClick={() => void pushFoundry()}
                >
                  {foundryPushing ? 'Pushing…' : 'Push to Foundry'}
                </button>
              ) : null}
            </div>
            {foundryPushNote && <p className={`text-sm ${foundryPushFailed ? 'text-red-300' : 'text-stone-300'}`}>{foundryPushNote}</p>}
          </div>
        </div>
      )}
    </>
  );
}

export function ShopDocument({
  cartKey,
  name,
  stock,
  pageStyle,
  homebrew: homebrewProp,
  description,
  folder,
  allowFoundryPush = false,
}: {
  cartKey: string;
  name: string;
  stock: ShopStockRow[];
  pageStyle?: ShopPageStyle;
  homebrew?: boolean;
  description?: string;
  folder?: { id: string; name: string } | null;
  /** When false, visitors only get Export/Copy (no credentialed AMBA push). */
  allowFoundryPush?: boolean;
}) {
  const savedStyle = resolveShopPageStyle(pageStyle ?? (homebrewProp ? 'homebrew-v3' : DEFAULT_SHOP_PAGE_STYLE));
  const [previewStyle, setPreviewStyle] = useState<ShopPageStyle | null>(null);
  useEffect(() => {
    setPreviewStyle(null);
  }, [savedStyle, cartKey]);
  const activeStyle = previewStyle ?? savedStyle;
  const variant = shopSheetVariant(activeStyle);
  const chrome = shopChromeClasses(variant);

  const [linked, setLinked] = useState(() => withKnownOffer(fillMissingShopAon(stock, new Map())));
  const [cart, setCart] = useState(readShopCart);
  useEffect(() => {
    setLinked(withKnownOffer(fillMissingShopAon(stock, new Map())));
    const linksReady = stock.every((row) => row.aon && !/Search\.aspx/i.test(row.aon));
    const pricesReady = stock.every((row) => row.price && row.price !== '—');
    if (linksReady && pricesReady) return;
    let cancelled = false;
    void Promise.all([loadShopAonIndex(), loadShopPriceIndex()])
      .then(([index, prices]) => {
        if (!cancelled) setLinked(withKnownOffer(fillMissingShopPrices(fillMissingShopAon(stock, index), prices)));
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [stock]);
  useEffect(() => {
    const missing = linked.filter((row) => itemCopper(row.price) <= 0 && row.source === 'pf2e');
    if (missing.length === 0) return;
    let cancelled = false;
    void Promise.all(missing.map(async (row) => {
      const price = priceFromStatBlock(row.name, await fetchPf2eEquipmentText(row.id));
      return price ? { id: row.id, name: row.name, price } : null;
    })).then((found) => {
      if (cancelled) return;
      const updates = found.filter((row): row is { id: number; name: string; price: string } => Boolean(row));
      if (updates.length === 0) return;
      setLinked((current) => current.map((row) => {
        if (itemCopper(row.price) > 0) return row;
        const next = updates.find((item) => item.id === row.id && item.name === row.name);
        return next ? { ...row, price: next.price } : row;
      }));
    });
    return () => {
      cancelled = true;
    };
  }, [linked]);
  const [query, setQuery] = useState('');
  const [useGroupings, setUseGroupings] = useState(readGroupingsPreference);
  const [inGp, setInGp] = useState(() => readFlag(IN_GP_SESSION_KEY, false));
  useEffect(() => {
    if (!linked.some((row) => !row.shelf && (row.group === 'AON' || row.group === 'FOUNDRY'))) return;
    let cancelled = false;
    void loadShopFoundryLookup().then((lookup) => {
      if (cancelled || !lookup) return;
      const byName = new Map(
        (lookup.foundryItems ?? []).map((row) => [String(row.name ?? '').toLowerCase(), row as typeof row & { type?: string; category?: string | null; traits?: string }]),
      );
      setLinked((current) => current.map((row) => {
        if (row.shelf || (row.group !== 'AON' && row.group !== 'FOUNDRY')) return row;
        const hit = byName.get(row.name.toLowerCase());
        const traits = hit?.traits?.split(',').map((trait) => trait.trim()).filter(Boolean) ?? row.traits;
        return {
          ...row,
          catalog: row.catalog ?? 'FOUNDRY',
          shelf: shelfFromLabels({
            name: row.name,
            group: 'FOUNDRY',
            traits,
            category: hit?.type === 'ammo' ? 'ammo' : hit?.category ?? undefined,
            foundryType: hit?.type,
          }),
        };
      }));
    });
    return () => {
      cancelled = true;
    };
  }, [linked]);
  const visible = filterStockByTitle(linked, query);
  const sections = useGroupings ? groupedStock(visible) : null;
  const saveCart = (next: ShopCartLine[]) => {
    writeShopCart(next);
    setCart(next);
  };
  const addRow = (row: ShopStockRow) => {
    const copper = itemCopper(row.price);
    if (copper <= 0) return;
    const key = cartLineKey(cartKey, row);
    const cap = Math.max(1, row.quantity ?? 1);
    const existing = cart.find((line) => line.key === key);
    if (existing && existing.qty >= cap) return;
    const folderName = folder?.name.trim() || undefined;
    if (existing) {
      saveCart(cart.map((line) => (line.key === key ? { ...line, qty: line.qty + 1, ...(folderName ? { folderName } : {}) } : line)));
      return;
    }
    saveCart([...cart, { key, shopId: cartKey, shopName: name, ...(folderName ? { folderName } : {}), name: row.name, id: row.id, qty: 1, copper }]);
  };
  const removeKey = (key: string) => {
    const existing = cart.find((line) => line.key === key);
    if (!existing) return;
    if (existing.qty <= 1) {
      saveCart(cart.filter((line) => line.key !== key));
      return;
    }
    saveCart(cart.map((line) => (line.key === key ? { ...line, qty: line.qty - 1 } : line)));
  };
  const table = (rows: ShopStockRow[]) => (
    <StockTable stock={rows} variant={variant} inGp={inGp} shopId={cartKey} cart={cart} onAdd={addRow} onRemove={removeKey} />
  );
  const strip = <ShopCartStrip variant={variant} cart={cart} onRemove={removeKey} onClear={() => saveCart([])} />;
  const foundryPayload = () => ({
    title: cart.length > 0 ? cartFoundryTitle(cart, folder?.name) : name,
    stock: cart.map((line) => ({ id: line.id, name: line.name, quantity: line.qty })),
  });
  const toggles = (
    <div className='flex flex-wrap items-center justify-end gap-4'>
      <ShopPageStyleToggle
        size='sm'
        surface={variant === 'wgu' ? 'wgu' : 'modern'}
        value={activeStyle}
        onChange={setPreviewStyle}
      />
      <StockTitleSearch value={query} onChange={setQuery} variant={variant} />
      <ShopViewToggles
        useGroupings={useGroupings}
        inGp={inGp}
        onGroupings={(value) => {
          writeGroupingsPreference(value);
          setUseGroupings(value);
        }}
        onInGp={(value) => {
          writeFlag(IN_GP_SESSION_KEY, value);
          setInGp(value);
        }}
      />
      <ShopFoundryExport
        allowFoundryPush={allowFoundryPush}
        loadPayload={foundryPayload}
        lootShop={allowFoundryPush ? {
          shopKey: cartKey,
          title: name,
          stock: linked.map((row) => ({ id: row.id, name: row.name, quantity: row.quantity })),
        } : undefined}
      />
    </div>
  );

  if (variant === 'homebrew') {
    return (
      <div className='dark min-h-screen bg-background font-sans text-foreground antialiased'>
        <div className='bg-pattern' />
        <main className='relative z-10 min-h-screen bg-radial from-gray-800 to-gray-900'>
          <LauncherHeader />
          <style>{HOMEBREW_CSS}</style>
          <div className='brew-v3'>
            <article className='brew-sheet'>
              <header className='brew-masthead'>
                {folder ? (
                  <p className='brew-folder'>
                    <a href={`/shops/folder/${encodeURIComponent(folder.id)}`}>{folder.name}</a>
                  </p>
                ) : null}
                <hr className='brew-rule-double' />
                <h1>{name}</h1>
                <hr className='brew-rule-thin' />
              </header>
              {description ? <ShopDescription text={description} homebrew /> : null}
              <div className='mb-4 flex justify-end'>
                {toggles}
              </div>
              {strip}
              {query.trim() && visible.length === 0 ? (
                <p className='brew-note'>No items match</p>
              ) : sections ? sections.map((section) => (
                <details className='border-t border-[#6b3a1f]/30' key={section.group}>
                  <summary className='cursor-pointer py-2 font-serif text-sm uppercase tracking-wide text-[#6b1d14]'>
                    {groupLabel(section.group)} ({section.rows.length})
                  </summary>
                  {table(section.rows)}
                </details>
              )) : (
                table(visible)
              )}
            </article>
          </div>
        </main>
      </div>
    );
  }

  const mainBody = (
    <section className='px-8 pt-10 pb-16'>
      <div className='mx-auto grid max-w-6xl gap-6'>
        <div className='flex flex-wrap items-end justify-between gap-4'>
          <div>
            {folder ? (
              <a className={chrome.folderLink} href={`/shops/folder/${encodeURIComponent(folder.id)}`}>
                {folder.name}
              </a>
            ) : null}
            <h1 className={chrome.title}>{name}</h1>
          </div>
          {toggles}
        </div>
        {description ? (
          variant === 'wgu'
            ? <ShopProse text={description} className='max-w-3xl text-sm leading-6 text-p1-muted' />
            : <ShopDescription text={description} homebrew={false} />
        ) : null}
        {strip}
        {query.trim() && visible.length === 0 ? (
          <p className={chrome.empty}>No items match</p>
        ) : sections ? (
          <div className={chrome.panel}>
            {sections.map((section) => (
              <details className={`group ${chrome.sectionBorder}`} key={section.group}>
                <summary className={chrome.summary}>
                  <span className='mr-2 inline-block w-3 transition-transform group-open:rotate-90' aria-hidden>▸</span>
                  {groupLabel(section.group)}
                  <span className='ml-2 normal-case tracking-normal'>{section.rows.length}</span>
                </summary>
                {table(section.rows)}
              </details>
            ))}
          </div>
        ) : (
          <div className={chrome.panel}>
            {table(visible)}
          </div>
        )}
      </div>
    </section>
  );

  if (variant === 'wgu') {
    return (
      <ShopWguShell>
        <ShopWguHeader />
        <main>{mainBody}</main>
      </ShopWguShell>
    );
  }

  return (
    <div className='dark min-h-screen bg-background font-sans text-foreground antialiased'>
      <div className='bg-pattern' />
      <main className='relative z-10 min-h-screen bg-radial from-gray-800 to-gray-900'>
        <LauncherHeader />
        {mainBody}
      </main>
    </div>
  );
}

function ShopCartStrip({
  homebrew = false,
  variant,
  cart,
  onRemove,
  onClear,
}: {
  homebrew?: boolean;
  variant?: ShopSheetVariant;
  cart: ShopCartLine[];
  onRemove: (key: string) => void;
  onClear: () => void;
}) {
  const sheet = stockNameVariant(homebrew, variant);
  if (cart.length === 0) {
    return (
      <p className={sheet === 'homebrew' ? 'brew-note' : sheet === 'wgu' ? 'text-sm text-p1-muted' : 'text-sm text-muted-foreground'}>
        Cart is empty. Total 0 gp.
      </p>
    );
  }
  if (sheet === 'homebrew') {
    return (
      <div className='mb-4'>
        <div className='mb-2 flex flex-wrap items-baseline justify-between gap-2'>
          <p className='font-serif text-sm uppercase tracking-wide text-[#6b1d14]'>Cart · {cartTotalGp(cart)}</p>
          <button type='button' onClick={onClear}>Clear cart</button>
        </div>
        <table className='brew-cart'>
          <thead>
            <tr>
              <th>Item</th>
              <th>Qty</th>
              <th>Price</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {cart.map((line) => (
              <tr key={line.key}>
                <td>{line.shopName} — {line.name}</td>
                <td>{line.qty}</td>
                <td>{lineGold(line)}</td>
                <td>
                  <button type='button' onClick={() => onRemove(line.key)}>Remove</button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    );
  }
  const chrome = shopChromeClasses(sheet);
  return (
    <div className={sheet === 'wgu' ? 'rounded-[var(--p1-radius)] bg-p1-surface p-4 ring-1 ring-p1-border' : 'rounded-xl bg-white/5 p-4 ring-1 ring-white/20'}>
      <div className='mb-3 flex flex-wrap items-baseline justify-between gap-2'>
        <p className={sheet === 'wgu' ? 'text-sm font-medium text-p1-text' : 'text-sm font-medium text-foreground'}>
          Cart · {cartTotalGp(cart)}
        </p>
        <button className='underline underline-offset-2' type='button' onClick={onClear}>Clear cart</button>
      </div>
      <table className={chrome.table}>
        <thead className={chrome.thead}>
          <tr>
            <th className={`${chrome.th} pb-2`}>Item</th>
            <th className={`${chrome.th} w-16 pb-2 text-right tabular-nums`}>Qty</th>
            <th className={`${chrome.th} w-24 pb-2 text-right tabular-nums`}>Price</th>
            <th className={`${chrome.th} w-20 pb-2`} />
          </tr>
        </thead>
        <tbody className={sheet === 'wgu' ? 'text-p1-muted' : 'text-muted-foreground'}>
          {cart.map((line) => (
            <tr className={chrome.row} key={line.key}>
              <td className={`py-2 pr-3 ${sheet === 'wgu' ? 'text-p1-text' : 'text-foreground'}`}>{line.shopName} — {line.name}</td>
              <td className='py-2 text-right tabular-nums'>{line.qty}</td>
              <td className='py-2 text-right tabular-nums'>{lineGold(line)}</td>
              <td className='py-2 text-right'>
                <button className='underline underline-offset-2' type='button' onClick={() => onRemove(line.key)}>Remove</button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function StockTable({
  stock,
  homebrew = false,
  variant,
  inGp = false,
  shopId,
  cart,
  onAdd,
  onRemove,
}: {
  stock: ShopStockRow[];
  homebrew?: boolean;
  variant?: ShopSheetVariant;
  inGp?: boolean;
  shopId: string;
  cart: ShopCartLine[];
  onAdd: (row: ShopStockRow) => void;
  onRemove: (key: string) => void;
}) {
  const sheet = stockNameVariant(homebrew, variant);
  const chrome = shopChromeClasses(sheet);
  const qty = (row: ShopStockRow) => cart.find((line) => line.key === cartLineKey(shopId, row))?.qty ?? 0;
  if (sheet === 'homebrew') {
    return (
      <table>
        <thead>
          <tr>
            <th>Qty</th>
            <th>Name</th>
            <th>Level</th>
            <th>Rarity</th>
            <th>Group</th>
            <th>Price</th>
            <th>Cart</th>
          </tr>
        </thead>
        <tbody>
          {stock.map((row) => (
            <tr key={`${row.id}:${row.name}`}>
              <td>{row.quantity ?? 1} ×</td>
              <td><StockName row={row} variant='homebrew' inGp={inGp} /></td>
              <td>{row.level}</td>
              <td>{row.rarity}</td>
              <td>{shelfGroup(row)}</td>
              <td>{shownPrice(row.price, inGp)}</td>
              <td>
                <CartButtons row={row} inCart={qty(row)} onAdd={onAdd} onRemove={() => onRemove(cartLineKey(shopId, row))} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    );
  }

  return (
    <table className={chrome.table}>
      <thead className={chrome.thead}>
        <tr>
          <th className={chrome.th}>Qty</th>
          <th className={chrome.th}>Name</th>
          <th className={chrome.th}>Level</th>
          <th className={chrome.th}>Rarity</th>
          <th className={chrome.th}>Group</th>
          <th className={chrome.th}>Price</th>
          <th className={chrome.th}>Cart</th>
        </tr>
      </thead>
      <tbody>
        {stock.map((row) => (
          <tr className={chrome.row} key={`${row.id}:${row.name}`}>
            <td className={chrome.cell}>{row.quantity ?? 1} ×</td>
            <td className={chrome.cell}><StockName row={row} variant={sheet} inGp={inGp} /></td>
            <td className={chrome.cell}>{row.level}</td>
            <td className={chrome.cell}>{row.rarity}</td>
            <td className={chrome.cell}>{shelfGroup(row)}</td>
            <td className={chrome.cell}>{shownPrice(row.price, inGp)}</td>
            <td className={chrome.cell}>
              <CartButtons row={row} inCart={qty(row)} onAdd={onAdd} onRemove={() => onRemove(cartLineKey(shopId, row))} />
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function CartButtons({
  row,
  inCart,
  onAdd,
  onRemove,
  addLabel = 'Add',
}: {
  row: ShopStockRow;
  inCart: number;
  onAdd: (row: ShopStockRow) => void;
  onRemove: () => void;
  addLabel?: string;
}) {
  const priced = itemCopper(row.price) > 0;
  if (!priced) return <span>—</span>;
  return (
    <span className='inline-flex items-center gap-2 whitespace-nowrap'>
      <button className='underline underline-offset-2' type='button' onClick={() => onAdd(row)}>
        {addLabel}
      </button>
      <button className='underline underline-offset-2 disabled:opacity-40' type='button' disabled={inCart < 1} onClick={onRemove}>Remove</button>
      {inCart > 0 ? <span>{inCart}</span> : null}
    </span>
  );
}

export function ShopFolderDirectory({ id }: { id: string }) {
  const [page, setPage] = useState<FolderDirectory | null | undefined>(undefined);
  const [error, setError] = useState('');
  const [query, setQuery] = useState('');
  const [cart, setCart] = useState(readShopCart);
  useEffect(() => {
    let cancelled = false;
    const done = shopTraceStart('folder directory');
    // The owner sees the whole folder, drafts included. Anyone else (signed out, or signed in as
    // someone else) gets the published shops in that folder from the public view.
    // A stale or expired session must not block the public view, so an owner-list failure counts as "not the owner".
    void listOwned(SHOP_CONTENT_KIND)
      .catch(() => [])
      .then(async (rows) => {
        const owned = ownerFolderDirectory(rows as Array<SyndicatedNode<ShopDraft>>, id);
        if (owned) return owned;
        return publicFolderDirectory(await readPublicFolder(SHOP_CONTENT_KIND, id));
      })
      .then((directory) => {
        done({ id, found: Boolean(directory), audience: directory?.audience, shops: directory?.shops.length ?? 0 });
        if (!cancelled) setPage(directory);
      })
      .catch((cause: unknown) => {
        console.error('[wgui shops] folder directory failed', cause);
        done({ id, failed: true });
        if (!cancelled) setError(cause instanceof Error ? cause.message : 'Could not open this folder.');
      });
    return () => {
      cancelled = true;
    };
  }, [id]);
  if (error) return <p className='p-8 text-sm text-red-300'>{error}</p>;
  if (page === undefined) return <p className='p-8 text-sm text-muted-foreground'>Loading folder…</p>;
  if (page === null) return <p className='p-8 text-sm text-muted-foreground'>This folder is not available.</p>;
  const variant = folderShopVariant(page.shops);
  const chrome = shopChromeClasses(variant);
  const saveCart = (next: ShopCartLine[]) => {
    writeShopCart(next);
    setCart(next);
  };
  const addRow = (shop: { cartKey: string; name: string }, row: ShopStockRow) => {
    const copper = itemCopper(row.price);
    if (copper <= 0) return;
    const key = cartLineKey(shop.cartKey, row);
    const cap = Math.max(1, row.quantity ?? 1);
    const existing = cart.find((line) => line.key === key);
    if (existing && existing.qty >= cap) return;
    const folderName = page.name.trim() || undefined;
    if (existing) {
      saveCart(cart.map((line) => (line.key === key ? { ...line, qty: line.qty + 1, ...(folderName ? { folderName } : {}) } : line)));
      return;
    }
    saveCart([...cart, { key, shopId: shop.cartKey, shopName: shop.name, ...(folderName ? { folderName } : {}), name: row.name, id: row.id, qty: 1, copper }]);
  };
  const removeKey = (key: string) => {
    const existing = cart.find((line) => line.key === key);
    if (!existing) return;
    if (existing.qty <= 1) {
      saveCart(cart.filter((line) => line.key !== key));
      return;
    }
    saveCart(cart.map((line) => (line.key === key ? { ...line, qty: line.qty - 1 } : line)));
  };
  const inCart = (shopKey: string, row: ShopStockRow) => cart.find((line) => line.key === cartLineKey(shopKey, row))?.qty ?? 0;
  const searching = Boolean(query.trim());
  const groupedHits = searching
    ? page.shops
        .map((shop) => ({ shop, rows: filterStockByTitle(shop.stock, query) }))
        .filter((group) => group.rows.length > 0)
    : [];
  const owner = page.audience === 'owner';
  const rows = page.shops.map((shop) => ({
    id: shop.id,
    name: shop.name,
    href: shop.href,
    items: shop.stock.length,
    levels: levelSpan(shop.stock),
    shopKey: shop.cartKey,
    stock: shop.stock.map((row) => ({ id: row.id, name: row.name, quantity: row.quantity })),
  }));
  const cell = variant === 'homebrew' ? undefined : chrome.cell;
  const columns = owner ? 4 : 3;
  const table = searching ? (
    groupedHits.length === 0 ? (
      <p className={variant === 'homebrew' ? 'brew-note' : `${chrome.cell} ${chrome.empty}`}>No items match</p>
    ) : (
      <div>
        {groupedHits.map((group) => (
          <div key={group.shop.id}>
            <p className={variant === 'homebrew' ? 'brew-note' : `px-4 py-2 text-xs font-medium uppercase tracking-wide ${variant === 'wgu' ? 'text-p1-muted' : 'text-muted-foreground'}`}>
              <a className='underline underline-offset-2' href={group.shop.href}>
                {group.shop.name}
              </a>
            </p>
            <table className={variant === 'homebrew' ? undefined : chrome.table}>
              <thead className={variant === 'homebrew' ? undefined : chrome.thead}>
                <tr>
                  <th className={variant === 'homebrew' ? undefined : chrome.th}>Name</th>
                  <th className={variant === 'homebrew' ? undefined : chrome.th}>Level</th>
                  <th className={variant === 'homebrew' ? undefined : chrome.th}>Price</th>
                  <th className={variant === 'homebrew' ? undefined : chrome.th}>Cart</th>
                </tr>
              </thead>
              <tbody>
                {group.rows.map((row) => (
                  <tr className={variant === 'homebrew' ? undefined : chrome.row} key={`${group.shop.id}:${row.id}:${row.name}`}>
                    <td className={cell}><StockName row={row} variant={variant} /></td>
                    <td className={cell}>{row.level}</td>
                    <td className={cell}>{row.price}</td>
                    <td className={cell}>
                      <CartButtons row={row} inCart={inCart(group.shop.cartKey, row)} onAdd={() => addRow(group.shop, row)} onRemove={() => removeKey(cartLineKey(group.shop.cartKey, row))} addLabel='Add to cart' />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ))}
      </div>
    )
  ) : (
    <table className={variant === 'homebrew' ? undefined : chrome.table}>
      <thead className={variant === 'homebrew' ? undefined : chrome.thead}>
        <tr>
          <th className={variant === 'homebrew' ? undefined : chrome.th}>Shop</th>
          <th className={variant === 'homebrew' ? undefined : chrome.th}>Items</th>
          <th className={variant === 'homebrew' ? undefined : chrome.th}>Levels</th>
          {owner ? <th className={variant === 'homebrew' ? undefined : chrome.th}>Foundry</th> : null}
        </tr>
      </thead>
      <tbody>
        {rows.length === 0 ? (
          <tr>
            <td className={variant === 'homebrew' ? undefined : `${chrome.cell} ${variant === 'wgu' ? 'text-p1-muted' : 'text-muted-foreground'}`} colSpan={columns}>This folder is empty.</td>
          </tr>
        ) : rows.map((row) => (
          <tr className={variant === 'homebrew' ? undefined : chrome.row} key={row.id}>
            <td className={variant === 'homebrew' ? undefined : chrome.cell}>
              <a className='underline underline-offset-2' href={row.href}>
                {row.name}
              </a>
            </td>
            <td className={variant === 'homebrew' ? undefined : chrome.cell}>{row.items}</td>
            <td className={variant === 'homebrew' ? undefined : chrome.cell}>{row.levels}</td>
            {owner ? (
              <td className={cell}>
                <ShopLootActorButtons compact shopKey={row.shopKey} title={row.name} stock={row.stock} />
              </td>
            ) : null}
          </tr>
        ))}
      </tbody>
    </table>
  );
  const note = `${rows.length} shop${rows.length === 1 ? '' : 's'}. This page follows the folder.`;
  const foundry = (
    <ShopFoundryExport
      allowFoundryPush={page.audience === 'owner'}
      loadPayload={() => ({
        title: cart.length > 0 ? cartFoundryTitle(cart, page.name) : page.name,
        stock: cart.map((line) => ({ id: line.id, name: line.name, quantity: line.qty })),
      })}
    />
  );
  const searchBox = (
    <div className='flex flex-wrap items-center justify-end gap-4'>
      <StockTitleSearch value={query} onChange={setQuery} variant={variant} />
      {foundry}
    </div>
  );
  const cartStrip = cart.length > 0 ? <ShopCartStrip variant={variant} cart={cart} onRemove={removeKey} onClear={() => saveCart([])} /> : null;

  if (variant === 'homebrew') {
    return (
      <div className='dark min-h-screen bg-background font-sans text-foreground antialiased'>
        <div className='bg-pattern' />
        <main className='relative z-10 min-h-screen bg-radial from-gray-800 to-gray-900'>
          <LauncherHeader />
          <style>{HOMEBREW_CSS}</style>
          <div className='brew-v3'>
            <article className='brew-sheet'>
              <header className='brew-masthead'>
                <hr className='brew-rule-double' />
                <h1>{page.name}</h1>
                <hr className='brew-rule-thin' />
              </header>
              <p className='brew-note'>{note}</p>
              <div className='mb-4 flex justify-end'>{searchBox}</div>
              {cartStrip}
              <div className='brew-dir'>{table}</div>
            </article>
          </div>
        </main>
      </div>
    );
  }

  const folderBody = (
    <section className='px-8 pt-10 pb-16'>
      <div className='mx-auto grid max-w-6xl gap-6'>
        <div className='flex flex-wrap items-end justify-between gap-4'>
          <div>
            <h1 className={chrome.title}>{page.name}</h1>
            <p className={`mt-3 text-sm ${variant === 'wgu' ? 'text-p1-muted' : 'text-muted-foreground'}`}>{note}</p>
          </div>
          {searchBox}
        </div>
        {cartStrip}
        <div className={chrome.panel}>{table}</div>
      </div>
    </section>
  );

  if (variant === 'wgu') {
    return (
      <ShopWguShell>
        <ShopWguHeader />
        <main>{folderBody}</main>
      </ShopWguShell>
    );
  }

  return (
    <div className='dark min-h-screen bg-background font-sans text-foreground antialiased'>
      <div className='bg-pattern' />
      <main className='relative z-10 min-h-screen bg-radial from-gray-800 to-gray-900'>
        <LauncherHeader />
        {folderBody}
      </main>
    </div>
  );
}

export function ShopsPublic({ token }: { token: string }) {
  const [page, setPage] = useState<Awaited<ReturnType<typeof readPublic<ShopDraft>>> | undefined>(undefined);
  const [error, setError] = useState('');

  useEffect(() => {
    let cancelled = false;
    const done = shopTraceStart('public shop');
    void readPublic<ShopDraft>(SHOP_CONTENT_KIND, token)
      .then((result) => {
        done({ found: Boolean(result) });
        if (!cancelled) setPage(result);
      })
      .catch((cause: unknown) => {
        console.error('[wgui shops] public shop failed', cause);
        done({ failed: true });
        if (!cancelled) setError(cause instanceof Error ? cause.message : 'Could not load this shop.');
      });
    return () => {
      cancelled = true;
    };
  }, [token]);

  const stock = page?.snapshot.stock ?? [];
  if (page) {
    return (
      <ShopDocument
        cartKey={token}
        name={page.name}
        stock={stock}
        pageStyle={resolveShopPageStyle(page.snapshot.style)}
        description={page.snapshot.description}
      />
    );
  }

  return (
    <div className='dark min-h-screen bg-background font-sans text-foreground antialiased'>
      <div className='bg-pattern' />
      <main className='relative z-10 min-h-screen bg-radial from-gray-800 to-gray-900'>
        <LauncherHeader />
        <section className='px-8 pt-10 pb-16'>
          <div className='mx-auto grid max-w-6xl gap-6'>
            {error ? (
              <p className='text-sm text-red-300'>{error}</p>
            ) : page === undefined ? (
              <p className='text-sm text-muted-foreground'>Loading shop…</p>
            ) : (
              <p className='text-sm text-muted-foreground'>This shop is not available.</p>
            )}
          </div>
        </section>
      </main>
    </div>
  );
}
