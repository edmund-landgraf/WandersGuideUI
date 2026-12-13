import type { ReactNode } from 'react';
import { readStoredPhase1CssTheme } from '../phase1/phase1-css-theme';
import { readStoredPhase1Theme } from '../phase1/phase1-theme';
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

export function ShopWguHeader() {
  const link = 'text-sm text-p1-muted transition hover:text-p1-text';
  return (
    <header className='border-b border-p1-border bg-p1-header px-5 py-3'>
      <div className='mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3'>
        <a href='/' className='font-semibold text-p1-text'>
          Wanderer's Guide
        </a>
        <nav className='flex flex-wrap items-center gap-4'>
          <a className={link} href='/phase1'>
            Campaigns
          </a>
          <a className={link} href='/phase1/characters'>
            Characters
          </a>
          <a className={link} href='/phase1/homebrew'>
            Homebrew
          </a>
          <a className={link} href='/phase1/encounters'>
            Encounters
          </a>
          <span className='text-sm text-p1-text'>Shops</span>
        </nav>
      </div>
    </header>
  );
}

type ShopPageStyleToggleProps = {
  value: ShopPageStyle;
  onChange: (style: ShopPageStyle) => void;
  disabled?: boolean;
  size?: 'md' | 'sm';
  surface?: 'modern' | 'wgu';
  'aria-label'?: string;
};

export function ShopPageStyleToggle({
  value,
  onChange,
  disabled = false,
  size = 'md',
  surface = 'modern',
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
      {SHOP_PAGE_STYLE_OPTIONS.map((option) => {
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