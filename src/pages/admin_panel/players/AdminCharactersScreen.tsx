import { useDeferredValue, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowDown, ArrowUp, ArrowUpDown } from 'lucide-react';
import { AdminCharacterListRow, AdminCharacterListSort, useAdminCharacterList } from './admin-api';

export function AdminCharactersScreen() {
  const [search, setSearch] = useState('');
  const deferredSearch = useDeferredValue(search.trim().toLowerCase());
  const [sort, setSort] = useState<AdminCharacterListSort>('id');
  const [direction, setDirection] = useState<'asc' | 'desc'>('asc');
  const query = useAdminCharacterList();

  const onSort = (key: AdminCharacterListSort) => {
    if (sort === key) setDirection((d) => (d === 'asc' ? 'desc' : 'asc'));
    else {
      setSort(key);
      setDirection('asc');
    }
  };

  const rows = useMemo(() => {
    const all = query.data ?? [];
    const needle = deferredSearch;
    const filtered = needle
      ? all.filter((row) => rowSearchText(row).includes(needle))
      : all;
    const sorted = [...filtered].sort((a, b) => compareRows(a, b, sort, direction));
    return sorted;
  }, [query.data, deferredSearch, sort, direction]);

  const sh = (key: AdminCharacterListSort, label: string, right = false) => (
    <SortHeader k={key} label={label} sort={sort} direction={direction} onSort={onSort} right={right} />
  );

  return (
  <>
    <div className='mb-4'>
      <input
        className='settings-input h-9 w-full'
        placeholder='Search id, name, ancestry, class, player, or email'
        value={search}
        onChange={(e) => setSearch(e.target.value)}
      />
      <p className='mt-2 text-xs text-p1-muted'>
        {query.data ? `${rows.length} of ${query.data.length} characters` : ' '}
      </p>
    </div>

    <div className='grid grid-cols-[5rem_minmax(0,1.2fr)_minmax(0,1fr)_minmax(0,1fr)_minmax(0,1.1fr)] gap-3 px-2 pb-1 text-xs font-semibold uppercase tracking-wide text-p1-muted'>
      {sh('id', 'ID', true)}
      {sh('name', 'PC')}
      {sh('ancestry', 'Ancestry')}
      {sh('class', 'Class')}
      {sh('owner', 'Player')}
    </div>
    <div className='divide-y divide-p1-border border-y border-p1-border'>
      {query.isPending ? (
        <p className='px-2 py-3 text-sm text-p1-muted'>Loading characters…</p>
      ) : query.error ? (
        <p className='px-2 py-3 text-sm text-red-400'>{(query.error as Error).message}</p>
      ) : rows.length ? (
        rows.map((row) => <AdminCharacterListTableRow key={row.id} row={row} />)
      ) : (
        <p className='px-2 py-3 text-sm text-p1-muted'>No characters match.</p>
      )}
    </div>
  </>
  );
}

function AdminCharacterListTableRow({ row }: { row: AdminCharacterListRow }) {
  const owner = row.owner_display_name?.trim() || 'Unknown User';
  const email = row.masked_email?.trim();
  return (
    <div className='grid grid-cols-[5rem_minmax(0,1.2fr)_minmax(0,1fr)_minmax(0,1fr)_minmax(0,1.1fr)] gap-3 px-2 py-2 text-sm hover:bg-p1-hover'>
      <span className='text-right font-mono text-xs text-p1-faint tabular-nums'>{row.id}</span>
      <Link to={`/phase1/admin/view/${row.id}`} className='truncate font-semibold hover:underline'>
        {row.name}
      </Link>
      <span className='truncate text-p1-muted'>{row.ancestry ?? '—'}</span>
      <span className='truncate text-p1-muted'>{row.class_label ?? '—'}</span>
      <span className='min-w-0 truncate'>
        <span className='block truncate'>{owner}</span>
        {email ? <span className='block truncate text-xs text-p1-faint'>{email}</span> : null}
      </span>
    </div>
  );
}

function rowSearchText(row: AdminCharacterListRow): string {
  return [
    row.id,
    row.name,
    row.ancestry,
    row.class_label,
    row.owner_display_name,
    row.masked_email,
    row.user_id,
  ]
    .filter((v) => v != null && String(v).length > 0)
    .join('\n')
    .toLowerCase();
}

function compareRows(a: AdminCharacterListRow, b: AdminCharacterListRow, sort: AdminCharacterListSort, direction: 'asc' | 'desc') {
  const sign = direction === 'asc' ? 1 : -1;
  const cmpStr = (x: string | null | undefined, y: string | null | undefined) =>
    (x ?? '').localeCompare(y ?? '', undefined, { sensitivity: 'base' }) * sign;
  switch (sort) {
    case 'id':
      return (a.id - b.id) * sign;
    case 'name':
      return cmpStr(a.name, b.name);
    case 'ancestry':
      return cmpStr(a.ancestry, b.ancestry);
    case 'class':
      return cmpStr(a.class_label, b.class_label);
    case 'owner': {
      const ao = a.owner_display_name ?? '';
      const bo = b.owner_display_name ?? '';
      const byName = ao.localeCompare(bo, undefined, { sensitivity: 'base' });
      if (byName !== 0) return byName * sign;
      return cmpStr(a.masked_email, b.masked_email);
    }
    default:
      return (a.id - b.id) * sign;
  }
}

function SortHeader({
  k,
  label,
  sort,
  direction,
  onSort,
  right,
}: {
  k: AdminCharacterListSort;
  label: string;
  sort: AdminCharacterListSort;
  direction: 'asc' | 'desc';
  onSort: (k: AdminCharacterListSort) => void;
  right?: boolean;
}) {
  const active = sort === k;
  const Icon = !active ? ArrowUpDown : direction === 'asc' ? ArrowUp : ArrowDown;
  return (
    <button
      type='button'
      data-testid={`admin-char-sort-${k}`}
      aria-sort={active ? (direction === 'asc' ? 'ascending' : 'descending') : 'none'}
      className={`flex w-full items-center gap-1 uppercase tracking-wide hover:text-p1-text${right ? ' justify-end text-right' : ''}${active ? ' text-p1-text' : ''}`}
      onClick={() => onSort(k)}
    >
      {label}
      <Icon size={12} className={active ? '' : 'opacity-40'} />
    </button>
  );
}