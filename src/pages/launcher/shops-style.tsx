import type { ReactNode } from 'react';
import { applyPhase1CssTheme, readStoredPhase1CssTheme } from '../phase1/phase1-css-theme';
import { applyPhase1Theme, readStoredPhase1Theme } from '../phase1/phase1-theme';
import type { ShopPageStyle } from './shops-syndicate';

export const DEFAULT_SHOP_PAGE_STYLE: ShopPageStyle = 'default';

export type ShopSheetVariant = 'modern' | 'homebrew' | 'wgu';

export const SHOP_PAGE_STYLE_OPTIONS = [
  { id: 'default' as const, label: 'Default' },
  { id: 'wgu' as const, label: 'Site' },
  { id: 'homebrew-v3' as const, label: 'Homebrew V3' },
] satisfies ReadonlyArray<{ id: ShopPageStyle; label: string }>;

export function resolveShopPageStyle(style: ShopPageStyle | undefined | null): ShopPageStyle {
  if (style === 'homebrew-v3' || style === 'wgu') return style;
  return DEFAULT_SHOP_PAGE_STYLE;
}

export function shopSheetVariant(style: ShopPageStyle | undefined | null): ShopSheetVariant {
  const resolved = resolveShopPageStyle(style);
  if (resolved === 'homebrew-v3') return 'homebrew';
  if (resolved === 'wgu') return 'wgu';
  return 'modern';
}

/** @deprecated Use {@link shopSheetVariant} === 'homebrew'. */
export function shopPageStyleHomebrew(style: ShopPageStyle | undefined | null): boolean {
  return shopSheetVariant(style) === 'homebrew';
}

export function folderShopSheetVariant(shops: Array<{ style?: ShopPageStyle }>): ShopSheetVariant {
  if (shops.length === 0) return 'modern';
  const variants = shops.map((shop) => shopSheetVariant(shop.style));
  const count = (target: ShopSheetVariant) => variants.filter((row) => row === target).length;
  const wgu = count('wgu');
  const brew = count('homebrew');
  if (wgu > 0 && brew > 0) return 'modern';
  if (wgu > 0 && wgu >= shops.length - wgu) return 'wgu';
  if (brew > 0 && brew >= shops.length - brew) return 'homebrew';
  return 'modern';
}

export function shopChromeClasses(variant: ShopSheetVariant) {
  if (variant === 'wgu') {
    return {
      panel: 'overflow-hidden rounded-[var(--p1-radius)] bg-p1-surface ring-1 ring-p1-border',
      sectionBorder: 'border-t border-p1-border first:border-t-0',
      summary: 'cursor-pointer list-none px-4 py-2 text-xs font-medium uppercase tracking-wide text-p1-muted marker:content-none [&::-webkit-details-marker]:hidden',
      empty: 'text-sm text-p1-muted',
      title: 'font-heading text-4xl text-p1-text',
      folderLink: 'text-sm text-p1-muted underline underline-offset-2 hover:text-p1-text',
      table: 'w-full text-left text-sm',
      thead: 'text-p1-muted',
      th: 'px-4 py-3 font-medium',
      row: 'border-t border-p1-border',
      cell: 'px-4 py-3',
    };
  }
  if (variant === 'modern') {
    return {
      panel: 'overflow-hidden rounded-xl bg-white/5 ring-1 ring-white/20',
      sectionBorder: 'border-t border-white/10 first:border-t-0',
      summary: 'cursor-pointer list-none px-4 py-2 text-xs font-medium uppercase tracking-wide text-muted-foreground marker:content-none [&::-webkit-details-marker]:hidden',
      empty: 'text-sm text-muted-foreground',
      title: 'font-heading text-4xl text-foreground',
      folderLink: 'text-sm underline underline-offset-2',
      table: 'w-full text-left text-sm',
      thead: 'text-muted-foreground',
      th: 'px-4 py-3 font-medium',
      row: 'border-t border-white/10',
      cell: 'px-4 py-3',
    };
  }
  return {
    panel: '',
    sectionBorder: 'border-t border-[#6b3a1f]/30',
    summary: 'cursor-pointer py-2 font-serif text-sm uppercase tracking-wide text-[#6b1d14]',
    empty: 'brew-note',
    title: '',
    folderLink: '',
    table: '',
    thead: '',
    th: '',
    row: '',
    cell: '',
  };
}

export function ShopWguShell({ children }: { children: ReactNode }) {
  const theme = readStoredPhase1Theme();
  const cssTheme = readStoredPhase1CssTheme();
  return (
    <div
      className='min-h-screen font-sans antialiased'
      data-theme={theme}
      data-css-theme={cssTheme}
      style={{
        background: 'var(--p1-bg-page)',
        color: 'var(--p1-text)',
        fontFamily: 'var(--p1-font-sans)',
      }}
    >
      {children}
    </div>
  );
}

export type ShopUiChrome = 'default' | 'wgu';

export const SHOP_UI_CHROME_STORAGE_KEY = 'shops-ui-chrome';

export function resolveShopUiChrome(value: string | null | undefined): ShopUiChrome {
  return value === 'wgu' ? 'wgu' : 'default';
}

export function readShopUiChrome(): ShopUiChrome {
  try {
    return resolveShopUiChrome(localStorage.getItem(SHOP_UI_CHROME_STORAGE_KEY));
  } catch {
    return 'default';
  }
}

export function writeShopUiChrome(chrome: ShopUiChrome) {
  try {
    localStorage.setItem(SHOP_UI_CHROME_STORAGE_KEY, chrome);
  } catch {
    /* private mode */
  }
}

/** Phase 1 header colors live on :root. Apply them for Site UI; strip them for Default. */
export function applyShopUiChrome(chrome: ShopUiChrome) {
  if (typeof document === 'undefined') return;
  if (chrome === 'wgu') {
    applyPhase1Theme(readStoredPhase1Theme());
    applyPhase1CssTheme(readStoredPhase1CssTheme());
    return;
  }
  const root = document.documentElement;
  delete root.dataset.theme;
  delete root.dataset.cssTheme;
  root.classList.remove('p1-css-waitly', 'p1-css-default');
  root.style.removeProperty('color-scheme');
  root.style.removeProperty('--p1-font-sans');
  root.style.removeProperty('--p1-font-heading');
  root.style.removeProperty('--p1-radius');
}

export function ShopUiChromeToggle({
  value,
  onChange,
  surface = 'modern',
}: {
  value: ShopUiChrome;
  onChange: (chrome: ShopUiChrome) => void;
  surface?: 'modern' | 'wgu';
}) {
  return (
    <ShopPageStyleToggle
      size='sm'
      surface={surface}
      aria-label='Shops workspace look'
      options={[
        { id: 'default', label: 'Default' },
        { id: 'wgu', label: 'Site' },
      ]}
      value={value}
      onChange={(style) => onChange(style === 'wgu' ? 'wgu' : 'default')}
    />
  );
}

export function ShopWguHeader({ trailing }: { trailing?: ReactNode }) {
  const navClass = (active: boolean) =>
    `text-sm ${active ? 'text-p1-text' : 'text-p1-muted hover:text-p1-text'}`;
  return (
    <header
      className='flex w-full min-h-14 min-w-0 shrink-0 items-center gap-4 border-b border-p1-border px-5'
      style={{ background: 'var(--p1-bg-header)', color: 'var(--p1-text)' }}
    >
      <div className='flex min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-2'>
        <a href='/' className='whitespace-nowrap font-semibold leading-tight'>
          Wanderer's Guide
        </a>
        <span className='hidden h-4 w-px sm:block' style={{ background: 'var(--p1-border)' }} />
        <a className={navClass(false)} href='/phase1'>
          Campaigns
        </a>
        <a className={navClass(false)} href='/phase1/characters'>
          Characters
        </a>
        <a className={navClass(false)} href='/phase1/homebrew'>
          Homebrew
        </a>
        <a className={navClass(false)} href='/phase1/encounters'>
          Encounters
        </a>
        <a className={navClass(true)} href='/shops'>
          Shops
        </a>
      </div>
      {trailing}
    </header>
  );
}

type ShopPageStyleToggleProps = {
  value: ShopPageStyle;
  onChange: (style: ShopPageStyle) => void;
  disabled?: boolean;
  size?: 'md' | 'sm';
  surface?: 'modern' | 'wgu';
  options?: ReadonlyArray<{ id: ShopPageStyle; label: string }>;
  'aria-label'?: string;
};

export function ShopPageStyleToggle({
  value,
  onChange,
  disabled = false,
  size = 'md',
  surface = 'modern',
  options = SHOP_PAGE_STYLE_OPTIONS,
  'aria-label': ariaLabel = 'Shop page style',
}: ShopPageStyleToggleProps) {
  const pad = size === 'sm' ? 'px-2 py-0.5 text-[10px]' : 'px-3 py-1.5 text-sm';
  const shell = surface === 'wgu'
    ? 'inline-flex max-w-full rounded-[var(--p1-radius)] bg-p1-raised p-0.5 ring-1 ring-p1-border'
    : 'inline-flex max-w-full rounded-lg bg-white/5 p-0.5 ring-1 ring-white/15';
  const active = surface === 'wgu'
    ? 'bg-p1-accent text-p1-accent-ink shadow-sm'
    : 'bg-white/15 text-foreground shadow-sm';
  const idle = surface === 'wgu'
    ? 'text-p1-muted hover:text-p1-text'
    : 'text-muted-foreground hover:text-foreground';

  return (
    <div
      className={`${shell} ${disabled ? 'opacity-50' : ''}`}
      role='group'
      aria-label={ariaLabel}
    >
      {options.map((option) => {
        const on = value === option.id;
        return (
          <button
            key={option.id}
            type='button'
            disabled={disabled}
            aria-pressed={on}
            className={`rounded-md font-medium transition-colors ${pad} ${on ? active : idle}`}
            onClick={() => onChange(option.id)}
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );
}