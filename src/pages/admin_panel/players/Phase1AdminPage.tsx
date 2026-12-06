import { Eyebrow } from '@pages/phase1/phase1-entity-panels';
import { WorkspaceHeader } from '@pages/phase1/Phase1Workspace';
import { useEffect, useState } from 'react';
import { AdminGate } from './AdminGate';
import { AdminPlayerRow } from './AdminPlayerRow';
import { AdminExpand, AdminPlayerSort, useAdminPlayers } from './admin-api';
import { ArrowDown, ArrowUp, ArrowUpDown } from 'lucide-react';
import { getCachedPublicUser } from '@auth/user-manager';

const PAGE_SIZE = 50;

/** /phase1/admin â€” Players only. The legacy Mantine "Tools" stack needs the old app's providers, so it stays at the legacy /admin. */
export function Phase1AdminPage() {
  return (
    <AdminGate>
      <AdminPlayers />
    </AdminGate>
  );
}

function AdminPlayers() {
  const [page, setPage] = useState(0);
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');
  const [tier, setTier] = useState('');
  const [provider, setProvider] = useState('');
  const [sort, setSort] = useState<AdminPlayerSort | null>(null);
  const [direction, setDirection] = useState<'asc' | 'desc'>('asc');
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
  const players = useAdminPlayers({ page, pageSize: PAGE_SIZE, query, tier: tier || null, provider: provider || null, sort, direction });
  const total = players.data?.total ?? 0;
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const canRevealEmail = Boolean(getCachedPublicUser()?.is_admin);

  return (
    <div className='min-h-screen max-w-full overflow-x-hidden bg-p1-page text-p1-text'>
      <WorkspaceHeader label='Admin' />
      <main className='mx-auto max-w-6xl px-6 py-10'>
        <div className='mb-3 flex flex-wrap items-end justify-between gap-6 border-b border-p1-border pb-3'>
          <div>
            <Eyebrow>Admin</Eyebrow>
            <h1 className='mt-2 text-3xl font-semibold'>Players</h1>
            <p className='mt-2 text-sm text-p1-muted'>Every player's character workspace, one layer up. Character links open a read-only admin view.</p>
            <p className='mt-2 text-xs text-p1-muted'>{players.data ? `${total} players` : ' '}</p>
          </div>
          <div className='flex w-full max-w-xl flex-col items-stretch gap-2'>
            <input className='settings-input h-9 w-full' placeholder='Search name, email, or user id' value={search} onChange={(e) => { setSearch(e.target.value); setPage(0); }} />
            <FilterRadios
              label='Expand'
              value={expand}
              onChange={(value) => setExpand(value as AdminExpand)}
              options={[
                { value: 'characters', label: 'Characters' },
                { value: 'campaigns', label: 'Campaigns' },
              ]}
            />
            <FilterRadios
              label='Patreon tier'
              value={tier}
              onChange={(value) => { setTier(value); setPage(0); }}
              options={[
                { value: '', label: 'All tiers' },
                { value: 'NONE', label: 'No Patreon' },
                { value: 'ADVOCATE', label: 'Advocate' },
                { value: 'WANDERER', label: 'Wanderer' },
                { value: 'LEGEND', label: 'Legend' },
                { value: 'GAME-MASTER', label: 'Game Master' },
              ]}
            />
            <FilterRadios
              label='Login method'
              value={provider}
              onChange={(value) => { setProvider(value); setPage(0); }}
              options={[
                { value: '', label: 'All logins' },
                { value: 'email', label: 'Email' },
                { value: 'google', label: 'Google' },
                { value: 'discord', label: 'Discord' },
                { value: 'github', label: 'GitHub' },
              ]}
            />
            <label className='flex items-center gap-2 text-sm text-p1-muted'>
              <input type='checkbox' checked={showCharacterArt} onChange={(e) => setShowCharacterArt(e.target.checked)} />
              Character art
            </label>
            <label className='flex items-center gap-2 text-sm text-p1-muted'>
              <input type='checkbox' checked={showCampaignArt} onChange={(e) => setShowCampaignArt(e.target.checked)} />
              Campaign art
            </label>
          </div>
        </div>

        <div className='grid grid-cols-[auto_minmax(0,1fr)_6.5rem_8rem_3.5rem_6.5rem_12.5rem] gap-3 px-2 pb-1 pt-3 text-xs font-semibold uppercase tracking-wide text-p1-muted'>
          <span className='w-8' />
          <span className='flex items-center gap-3'>{sh('name', 'Player')}{sh('email', 'Email')}</span>
          {sh('login', 'Login')}
          {sh('tier', 'Patreon')}
          {sh('pcs', 'PCs', true)}
          {sh('campaigns', 'Campaigns', true)}
          {sh('last_login', 'Last logged in', true)}
        </div>
        <div className='divide-y divide-p1-border border-y border-p1-border'>
          {players.isPending ? (
            <p className='px-2 py-3 text-sm text-p1-muted'>Loading playersâ€¦</p>
          ) : players.error ? (
            <p className='px-2 py-3 text-sm text-red-400'>{(players.error as Error).message}</p>
          ) : players.data?.players.length ? (
            players.data.players.map((player) => (
              <AdminPlayerRow key={player.user_id} player={player} canRevealEmail={canRevealEmail} expand={expand} showCampaignArt={showCampaignArt} showCharacterArt={showCharacterArt} />
            ))
          ) : (
            <p className='px-2 py-3 text-sm text-p1-muted'>No players match.</p>
          )}
        </div>
        {pages > 1 && (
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