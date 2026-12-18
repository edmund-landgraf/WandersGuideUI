import { Eyebrow } from '@pages/phase1/phase1-entity-panels';
import { WorkspaceHeader } from '@pages/phase1/Phase1Workspace';
import { useEffect, useState } from 'react';
import { AdminCharactersScreen } from './AdminCharactersScreen';
import { AdminOwnershipBoard } from './AdminOwnershipBoard';
import { AdminShopBoard } from './AdminShopBoard';
import { AdminPlayerRow } from './AdminPlayerRow';
import { AdminExpand, AdminPlayerSort, useAdminPlayers } from './admin-api';
import { pinPublishedCampaignOwners } from './admin-config';
import { ArrowDown, ArrowUp, ArrowUpDown } from 'lucide-react';
import { getCachedPublicUser } from '@auth/user-manager';

const PAGE_SIZE = 50;
const ADMIN_SCREEN_COOKIE = 'wgui-admin-screen';
const ADMIN_LOGIN_COOKIE = 'wgui-admin-login';
const ADMIN_SCREENS = ['players', 'ownership', 'shops', 'characters'] as const;
const ADMIN_LOGINS = ['', 'email', 'google', 'discord', 'github', 'none'] as const;
type AdminScreen = (typeof ADMIN_SCREENS)[number];

function readCookie(name: string): string | null {
  if (typeof document === 'undefined') return null;
  const entry = document.cookie.split('; ').find((part) => part.startsWith(`${name}=`));
  if (!entry) return null;
  try {
    return decodeURIComponent(entry.slice(name.length + 1));
  } catch {
    return null;
  }
}

function writeCookie(name: string, value: string) {
  document.cookie = `${name}=${encodeURIComponent(value)}; Path=/; SameSite=Lax; Max-Age=31536000`;
}

function readAdminScreen(): AdminScreen {
  const value = readCookie(ADMIN_SCREEN_COOKIE);
  return ADMIN_SCREENS.includes(value as AdminScreen) ? (value as AdminScreen) : 'ownership';
}

function readAdminLogin(): string {
  const value = readCookie(ADMIN_LOGIN_COOKIE) ?? '';
  return (ADMIN_LOGINS as readonly string[]).includes(value) ? value : '';
}

/** /phase1/admin — wrapped by Phase1AdminLayout (single admin unlock for list + character view). */
export function Phase1AdminPage() {
  return <AdminPlayers />;
}

function AdminPlayers() {
  const [page, setPage] = useState(0);
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');
  const [provider, setProvider] = useState(readAdminLogin);
  const [sort, setSort] = useState<AdminPlayerSort | null>(null);
  const [direction, setDirection] = useState<'asc' | 'desc'>('asc');
  const [screen, setScreen] = useState<AdminScreen>(readAdminScreen);
  const [expand, setExpand] = useState<AdminExpand>('characters');
  const [showCampaignArt, setShowCampaignArt] = useState(false);
  const [showCharacterArt, setShowCharacterArt] = useState(false);
  const onSort = (key: AdminPlayerSort) => {
    if (sort === key) setDirection((d) => (d === 'asc' ? 'desc' : 'asc'));
    else { setSort(key); setDirection('asc'); }
    setPage(0);
  };
  const sh = (key: AdminPlayerSort, label: string, right = false) => <SortHeader k={key} label={label} sort={sort} direction={direction} onSort={onSort} right={right} />;
  useEffect(() => {
    const t = setTimeout(() => setQuery(search.trim()), 300);
    return () => clearTimeout(t);
  }, [search]);
  const players = useAdminPlayers({ page, pageSize: PAGE_SIZE, query, tier: null, provider: provider || null, sort, direction });
  const total = players.data?.total ?? 0;
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const canRevealEmail = Boolean(getCachedPublicUser()?.is_admin);
  const orderedPlayers = pinPublishedCampaignOwners(players.data?.players ?? []);

  return (
    <div className='min-h-screen max-w-full overflow-x-hidden bg-p1-page text-p1-text'>
      <WorkspaceHeader label='Admin' />
      <main className='mx-auto max-w-6xl px-6 py-10'>
        <div className='mb-3 border-b border-p1-border pb-3'>
          <Eyebrow>Admin</Eyebrow>
            <h1 className='mt-2 text-3xl font-semibold'>
              {screen === 'players' ? 'Players' : screen === 'shops' ? 'Shops' : screen === 'characters' ? 'Characters' : 'Ownership'}
            </h1>
          <p className='mt-2 text-sm text-p1-muted'>
            {screen === 'ownership'
              ? 'Drag a campaign or character onto another player to change who owns it. Campaign membership stays put.'
              : screen === 'shops'
                ? 'Drag a shop, or a folder and every shop inside it, onto another player. Ids stay the same. Published campaigns is the holding account.'
                : screen === 'characters'
                  ? 'Every character in the database. Click a name for the read-only admin sheet view.'
                  : "Every player's character workspace, one layer up. Character links open a read-only admin view."}
          </p>
          <p className='mt-2 text-xs text-p1-muted'>
            {screen === 'characters' ? ' ' : players.data ? `${total} players` : ' '}
          </p>
          <div className='mt-4 grid w-full gap-2'>
            {screen !== 'characters' && (
            <input className='settings-input h-9 w-full' placeholder='Search name, email, or user id' value={search} onChange={(e) => { setSearch(e.target.value); setPage(0); }} />
            )}
            <div className='grid gap-2 md:grid-cols-2'>
            <FilterRadios
              label='Screen'
              value={screen}
              onChange={(value) => {
                const next = value as AdminScreen;
                setScreen(next);
                writeCookie(ADMIN_SCREEN_COOKIE, next);
              }}
              options={[
                { value: 'players', label: 'Players' },
                { value: 'characters', label: 'Characters' },
                { value: 'ownership', label: 'Ownership' },
                { value: 'shops', label: 'Shops' },
              ]}
            />
            {screen === 'players' ? <FilterRadios
              label='Expand'
              value={expand}
              onChange={(value) => setExpand(value as AdminExpand)}
              options={[
                { value: 'characters', label: 'Characters' },
                { value: 'campaigns', label: 'Campaigns' },
              ]}
            /> : <span />}
            </div>
            {screen !== 'characters' && (
            <FilterRadios
              label='Login method'
              value={provider}
              onChange={(value) => { setProvider(value); writeCookie(ADMIN_LOGIN_COOKIE, value); setPage(0); }}
              options={[
                { value: '', label: 'All logins' },
                { value: 'email', label: 'Email' },
                { value: 'google', label: 'Google' },
                { value: 'discord', label: 'Discord' },
                { value: 'github', label: 'GitHub' },
                { value: 'none', label: 'No login' },
              ]}
            />
            )}
            {screen === 'players' && (
              <div className='flex flex-wrap gap-6'>
                <label className='flex items-center gap-2 text-sm text-p1-muted'>
                  <input type='checkbox' checked={showCharacterArt} onChange={(e) => setShowCharacterArt(e.target.checked)} />
                  Character art
                </label>
                <label className='flex items-center gap-2 text-sm text-p1-muted'>
                  <input type='checkbox' checked={showCampaignArt} onChange={(e) => setShowCampaignArt(e.target.checked)} />
                  Campaign art
                </label>
              </div>
            )}
          </div>
        </div>

        {screen === 'characters' ? (
          <AdminCharactersScreen />
        ) : screen === 'shops' ? (
          players.isPending ? (
            <p className='px-2 py-3 text-sm text-p1-muted'>Loading players…</p>
          ) : players.error ? (
            <p className='px-2 py-3 text-sm text-red-400'>{(players.error as Error).message}</p>
          ) : orderedPlayers.length ? (
            <AdminShopBoard players={orderedPlayers} />
          ) : (
            <p className='px-2 py-3 text-sm text-p1-muted'>No players match.</p>
          )
        ) : screen === 'ownership' ? (
          players.isPending ? (
            <p className='px-2 py-3 text-sm text-p1-muted'>Loading players…</p>
          ) : players.error ? (
            <p className='px-2 py-3 text-sm text-red-400'>{(players.error as Error).message}</p>
          ) : orderedPlayers.length ? (
            <AdminOwnershipBoard players={orderedPlayers} />
          ) : (
            <p className='px-2 py-3 text-sm text-p1-muted'>No players match.</p>
          )
        ) : (
        <>
        <div className='grid grid-cols-[auto_minmax(0,1fr)_6.5rem_3.5rem_6.5rem_12.5rem] gap-3 px-2 pb-1 pt-3 text-xs font-semibold uppercase tracking-wide text-p1-muted'>
          <span className='w-8' />
          <span className='flex items-center gap-3'>{sh('name', 'Player')}{sh('email', 'Email')}</span>
          {sh('login', 'Login')}
          {sh('pcs', 'PCs', true)}
          {sh('campaigns', 'Campaigns', true)}
          {sh('last_login', 'Last logged in', true)}
        </div>
        <div className='divide-y divide-p1-border border-y border-p1-border'>
          {players.isPending ? (
            <p className='px-2 py-3 text-sm text-p1-muted'>Loading playersâ€¦</p>
          ) : players.error ? (
            <p className='px-2 py-3 text-sm text-red-400'>{(players.error as Error).message}</p>
          ) : orderedPlayers.length ? (
            orderedPlayers.map((player) => (
              <AdminPlayerRow key={player.user_id} player={player} canRevealEmail={canRevealEmail} expand={expand} showCampaignArt={showCampaignArt} showCharacterArt={showCharacterArt} />
            ))
          ) : (
            <p className='px-2 py-3 text-sm text-p1-muted'>No players match.</p>
          )}
        </div>
        </>
        )}
        {screen !== 'characters' && pages > 1 && (
          <div className='mt-4 flex items-center justify-end gap-2 text-sm text-p1-muted'>
            <button type='button' className='toolbar-button' disabled={page === 0} onClick={() => setPage((p) => p - 1)}>Previous</button>
            <span>Page {page + 1} of {pages}</span>
            <button type='button' className='toolbar-button' disabled={page + 1 >= pages} onClick={() => setPage((p) => p + 1)}>Next</button>
          </div>
        )}
      </main>
    </div>
  );
}
function FilterRadios({ label, value, onChange, options }: { label: string; value: string; onChange: (value: string) => void; options: { value: string; label: string }[] }) {
  return (
    <div className='phase1-theme-switch stat-block-layout-switch !h-9 w-full overflow-hidden' role='radiogroup' aria-label={label}>
      {options.map((option) => {
        const selected = value === option.value;
        return (
          <button
            key={option.label}
            type='button'
            role='radio'
            aria-checked={selected}
            className={`min-w-0 flex-1 justify-center truncate px-2${selected ? ' is-active' : ''}`}
            onClick={() => onChange(option.value)}
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );
}

function SortHeader({ k, label, sort, direction, onSort, right }: { k: AdminPlayerSort; label: string; sort: AdminPlayerSort | null; direction: 'asc' | 'desc'; onSort: (k: AdminPlayerSort) => void; right?: boolean }) {
  const active = sort === k;
  const Icon = !active ? ArrowUpDown : direction === 'asc' ? ArrowUp : ArrowDown;
  return (
    <button
      type='button'
      data-testid={`admin-sort-${k}`}
      aria-sort={active ? (direction === 'asc' ? 'ascending' : 'descending') : 'none'}
      className={`flex w-full items-center gap-1 uppercase tracking-wide hover:text-p1-text${right ? ' justify-end text-right' : ''}${active ? ' text-p1-text' : ''}`}
      onClick={() => onSort(k)}
    >
      {label}
      <Icon size={12} className={active ? '' : 'opacity-40'} />
    </button>
  );
}