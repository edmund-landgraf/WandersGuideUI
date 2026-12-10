import { Folder, Minus, Plus, User } from 'lucide-react';
import { useState } from 'react';
import { DndProvider, useDrag, useDrop } from 'react-dnd';
import { HTML5Backend } from 'react-dnd-html5-backend';
import { useQueryClient } from '@tanstack/react-query';
import { ADMIN_PC_CAP, isPublishedCampaignOwner, pinPublishedCampaignOwners } from './admin-config';
import {
  AdminCampaignSummary,
  AdminCharacterSummary,
  AdminPlayer,
  reassignOwnership,
  useAdminPlayerCampaigns,
  useAdminPlayerCharacters,
} from './admin-api';

const CAMPAIGN_TYPE = 'admin-campaign';
const CHARACTER_TYPE = 'admin-character';

/** react-dnd connectors return a value; a React ref callback must not. */
function dndRef<T extends HTMLElement>(connector: (element: T | null) => unknown) {
  return (node: T | null) => {
    connector(node);
  };
}

interface DragItem {
  kind: 'campaign' | 'character';
  id: number;
  label: string;
  fromUserId: string;
}

/** Two scrolling columns so a card can move from one player to another without the target leaving the screen. */
export function AdminOwnershipBoard({ players }: { players: AdminPlayer[] }) {
  const ordered = pinPublishedCampaignOwners(players);
  return (
    <DndProvider backend={HTML5Backend}>
      <div className='grid gap-4 md:grid-cols-2' data-testid='admin-ownership-board'>
        <PlayerColumn title='From' hint='Drag a campaign or character.' players={ordered} />
        <PlayerColumn title='To' hint='Drop on a player.' players={ordered} />
      </div>
    </DndProvider>
  );
}

function PlayerColumn({ title, hint, players }: { title: string; hint: string; players: AdminPlayer[] }) {
  return (
    <section className='flex min-h-0 flex-col border border-p1-border bg-p1-surface'>
      <header className='border-b border-p1-border px-3 py-2'>
        <h2 className='text-sm font-semibold'>{title}</h2>
        <p className='text-xs text-p1-muted'>{hint}</p>
      </header>
      <div className='max-h-[70vh] divide-y divide-p1-border overflow-y-auto'>
        {players.map((player) => (
          <OwnershipPlayer key={`${title}-${player.user_id}`} player={player} />
        ))}
      </div>
    </section>
  );
}

function OwnershipPlayer({ player }: { player: AdminPlayer }) {
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const queryClient = useQueryClient();
  const campaigns = useAdminPlayerCampaigns(player.user_id, open);
  const characters = useAdminPlayerCharacters(player.user_id, open);
  const name = player.display_name ?? 'Unknown User';

  const [{ isOver, canDrop }, drop] = useDrop(() => ({
    accept: [CAMPAIGN_TYPE, CHARACTER_TYPE],
    canDrop: (item: DragItem) => item.fromUserId !== player.user_id,
    drop: (item: DragItem) => {
      void assign(item);
    },
    collect: (monitor) => ({
      isOver: monitor.isOver(),
      canDrop: monitor.canDrop(),
    }),
  }), [player.user_id, player.display_name, player.is_capped, player.pc_count]);

  async function assign(item: DragItem) {
    if (item.fromUserId === player.user_id || pending) return;
    const overCap = item.kind === 'character' && player.is_capped && player.pc_count + 1 > ADMIN_PC_CAP;
    const warning = overCap ? `\n\n${name} is over the character cap if this move completes. The move is still allowed.` : '';
    if (!window.confirm(`Give ${item.label} to ${name}?${warning}`)) return;
    setPending(true);
    setError(null);
    try {
      await reassignOwnership({ kind: item.kind, id: item.id, to_user_id: player.user_id });
      await queryClient.invalidateQueries({ queryKey: ['admin-list-players'] });
      await queryClient.invalidateQueries({ queryKey: ['admin-get-player-campaigns'] });
      await queryClient.invalidateQueries({ queryKey: ['admin-get-player-characters'] });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not change ownership.');
    } finally {
      setPending(false);
    }
  }

  return (
    <div ref={dndRef(drop)} data-testid='admin-ownership-player' className={`${isPublishedCampaignOwner(player) ? 'bg-emerald-900/35' : ''}${isOver && canDrop ? ' bg-p1-hover' : ''}`}>
      <div className='flex w-full items-center gap-3 px-2 py-2'>
        <button
          type='button'
          className='icon-button'
          aria-expanded={open}
          aria-label={open ? `Collapse ${name}` : `Expand ${name}`}
          onClick={() => setOpen((value) => !value)}
        >
          {open ? <Minus size={15} /> : <Plus size={15} />}
        </button>
        <span className='min-w-0 flex-1'>
          <span className='block truncate text-base font-semibold'>{name}</span>
          <span className='block truncate text-xs text-p1-muted'>
            {player.pc_count} character{player.pc_count === 1 ? '' : 's'} · {player.campaign_count ?? 0} campaign{(player.campaign_count ?? 0) === 1 ? '' : 's'}
            {isOver && canDrop ? ' · drop to assign' : ''}
          </span>
        </span>
      </div>
      {error && <p className='px-10 pb-2 text-sm text-red-400'>{error}</p>}
      {open && (
        <div className='border-t border-p1-border' data-testid='admin-ownership-expanded'>
          <OwnedCampaigns query={campaigns} ownerId={player.user_id} />
          <OwnedCharacters query={characters} ownerId={player.user_id} />
        </div>
      )}
    </div>
  );
}

function OwnedCampaigns({ query, ownerId }: { query: ReturnType<typeof useAdminPlayerCampaigns>; ownerId: string }) {
  return (
    <section className='px-10 py-2'>
      <h2 className='text-xs font-semibold uppercase tracking-wide text-p1-muted'>Campaigns</h2>
      {query.isPending ? (
        <p className='py-2 text-sm text-p1-muted'>Loading…</p>
      ) : query.error ? (
        <p className='py-2 text-sm text-red-400'>{(query.error as Error).message}</p>
      ) : !query.data?.length ? (
        <p className='py-2 text-sm text-p1-muted'>(no campaigns)</p>
      ) : (
        query.data.map((campaign) => <CampaignCard key={campaign.id} campaign={campaign} ownerId={ownerId} />)
      )}
    </section>
  );
}

function CampaignCard({ campaign, ownerId }: { campaign: AdminCampaignSummary; ownerId: string }) {
  const [{ isDragging }, drag] = useDrag(() => ({
    type: CAMPAIGN_TYPE,
    item: { kind: 'campaign', id: campaign.id, label: campaign.name, fromUserId: ownerId } satisfies DragItem,
    collect: (monitor) => ({ isDragging: monitor.isDragging() }),
  }), [campaign.id, campaign.name, ownerId]);
  return (
    <div ref={dndRef(drag)} data-testid='admin-ownership-campaign' className={`flex cursor-grab items-center gap-3 py-2${isDragging ? ' opacity-40' : ''}`}>
      <Folder size={22} strokeWidth={1.25} className='shrink-0 text-p1-muted' aria-hidden />
      <span className='min-w-0 flex-1'>
        <span className='block truncate text-base font-semibold'>{campaign.name}</span>
        <span className='block truncate text-xs text-p1-muted'>#{campaign.id}</span>
      </span>
    </div>
  );
}

function OwnedCharacters({ query, ownerId }: { query: ReturnType<typeof useAdminPlayerCharacters>; ownerId: string }) {
  return (
    <section className='px-10 py-2'>
      <h2 className='text-xs font-semibold uppercase tracking-wide text-p1-muted'>Characters</h2>
      {query.isPending ? (
        <p className='py-2 text-sm text-p1-muted'>Loading…</p>
      ) : query.error ? (
        <p className='py-2 text-sm text-red-400'>{(query.error as Error).message}</p>
      ) : !query.data?.length ? (
        <p className='py-2 text-sm text-p1-muted'>(no characters)</p>
      ) : (
        query.data.map((character) => <CharacterCard key={character.id} character={character} ownerId={ownerId} />)
      )}
    </section>
  );
}

function CharacterCard({ character, ownerId }: { character: AdminCharacterSummary; ownerId: string }) {
  const identity = [character.class, character.class_2].filter(Boolean).join(' / ');
  const [{ isDragging }, drag] = useDrag(() => ({
    type: CHARACTER_TYPE,
    item: { kind: 'character', id: character.id, label: character.name, fromUserId: ownerId } satisfies DragItem,
    collect: (monitor) => ({ isDragging: monitor.isDragging() }),
  }), [character.id, character.name, ownerId]);
  return (
    <div ref={dndRef(drag)} data-testid='admin-ownership-character' className={`flex cursor-grab items-center gap-3 py-2${isDragging ? ' opacity-40' : ''}`}>
      <User size={22} className='shrink-0 text-p1-muted' aria-hidden />
      <span className='min-w-0 flex-1'>
        <span className='block truncate text-base font-semibold'>{character.name}</span>
        <span className='block truncate text-sm text-p1-muted'>
          Level {character.level}
          {identity ? ` · ${identity}` : ''}
          {character.campaign_id != null ? ` · campaign #${character.campaign_id}` : ''}
        </span>
      </span>
    </div>
  );
}
