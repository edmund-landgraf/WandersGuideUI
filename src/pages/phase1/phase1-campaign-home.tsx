import { useAuthSession } from '@auth/useAuthSession';
import { parseIconValue } from '@common/IconDisplay';
import { Icon } from '@common/Icon';
import { compiledConditions } from '@conditions/condition-handler';
import { getJsonV4Content } from '@export/json/json-v4';
import { isItemWeapon } from '@items/inv-utils';
import { parseOtherDamage } from '@items/weapon-handler';
import type { AbilityBlock, Character, Combatant, Encounter, EncounterFolder, LivingEntity } from '@schemas/content';
import { sign } from '@utils/numbers';
import { resolveAonHref } from '@utils/foundry-text';
import { toLabel } from '@utils/strings';
import { useQueries, useQuery } from '@tanstack/react-query';
import { flatten } from 'lodash-es';
import { ChevronDown, ChevronRight, UserRound, X } from 'lucide-react';
import { Fragment, useEffect, useRef, useState, type DragEvent as ReactDragEvent } from 'react';
import { createPortal } from 'react-dom';
import { Link, useNavigate } from 'react-router-dom';
import { clearCombatantDrag, hasCombatantDrag, readCombatantDrag, writeCombatantDrag } from './combatant-drag';
import { ConfirmDialog } from './phase1-campaign-settings';
import { encounterMasksCombatants, gmEncounterShownToPlayers, loadPhase1SheetCharacter, phase1Request } from './phase1-api';
import { combatantDisplayName } from './phase1-initiative';
import { catalogCreatureName, creatureStatBlockText } from './phase1-creature-defenses';
import { isContentStackOpen, useContentLinks } from './phase1-content-links';
import { encounterDisplayName, encounterNamesMatch } from './phase1-encounter-title';
import { ProseMarkdown } from './phase1-markdown';
import { FoundryPartyUpdateDialog } from './FoundryPartyUpdateDialog';
import { FoundrySyncDiffDialog } from './FoundrySyncDiffDialog';
import { ContentLinkHoverCard } from './phase1-content-stack';
import { characterSheetMaxHp, withPhase1Store } from './phase1-entity';
import { lookupMonsterArt } from './phase1-monster-image';
import { useCreaturePortrait } from './phase1-creature-portrait';
import { Phase1StatBlockCardsPacked } from './phase1-stat-block-cards-packed';
import { isPlayerVisibleCombatant, playerEnemyLabel } from './phase1-player-combat';

const FOLDER_PANE_KEY = 'p1-encounter-folder-width';
const FOLDER_PANE_MIN = 160;
const FOLDER_PANE_MAX_SHARE = 0.55;
const FOLDER_PANE_TABLE_MIN = 280;

function readFolderPaneWidth() {
  const stored = Number(window.localStorage.getItem(FOLDER_PANE_KEY));
  return Number.isFinite(stored) && stored >= FOLDER_PANE_MIN ? stored : 0;
}

function clampFolderPane(next: number, sectionWidth: number) {
  const max = Math.max(FOLDER_PANE_MIN, Math.min(sectionWidth * FOLDER_PANE_MAX_SHARE, sectionWidth - FOLDER_PANE_TABLE_MIN));
  return Math.min(max, Math.max(FOLDER_PANE_MIN, next));
}

export type CampaignHomeNote = {
  index: number;
  name: string;
  shared?: boolean;
  markdown: string;
};

type StatBlockContent = Awaited<ReturnType<typeof getJsonV4Content>>;

type PcWindow = {
  id: number;
  name: string;
  x: number;
  y: number;
  z: number;
};

const ABILITY_KEYS = ['STR', 'DEX', 'CON', 'INT', 'WIS', 'CHA'] as const;

const PARTY_COLUMN_TITLE: Record<string, string> = {
  Lvl: 'Level',
  HP: 'Hit Points',
  AC: 'Armor Class',
  Fort: 'Fortitude',
  Ref: 'Reflex',
  Will: 'Will',
  Per: 'Perception',
  Spd: 'Speed',
  Str: 'Strength',
  Dex: 'Dexterity',
  Con: 'Constitution',
  Int: 'Intelligence',
  Wis: 'Wisdom',
  Cha: 'Charisma',
};

type NoteWindow = CampaignHomeNote & {
  encounterId: number;
  encounterName: string;
  x: number;
  y: number;
  z: number;
};

type NoteHover = {
  note: CampaignHomeNote;
  encounterId: number;
  encounterName: string;
  x: number;
  y: number;
};

type RosterHover = {
  kind: 'allies' | 'enemies';
  encounterId: number;
  x: number;
  y: number;
};

type RosterWindow = RosterHover & { z: number };

function speedText(data: StatBlockContent | undefined) {
  if (!data) return '—';
  const speeds = data.speeds.filter((item) => item.value.total !== 0 && item.value.value !== 0);
  if (speeds.length === 0) return '—';
  return speeds
    .map((item) => (item.name === 'SPEED' ? `${item.value.total}` : `${item.name.replace('SPEED_', '').slice(0, 3).toLowerCase()} ${item.value.total}`))
    .join(', ');
}

function prof(data: StatBlockContent | undefined, name: string) {
  const total = data?.proficiencies[name]?.total;
  return total == null || total === '' ? '—' : String(total);
}

function abilityMod(data: StatBlockContent | undefined, key: string) {
  const match = data ? Object.entries(data.attributes).find(([name]) => name.includes(key)) : undefined;
  if (!match) return '—';
  return sign(match[1].value);
}

function abilityValue(data: StatBlockContent | undefined, key: string) {
  const match = data ? Object.entries(data.attributes).find(([name]) => name.includes(key)) : undefined;
  return match ? Number(match[1].value) : null;
}

type PartySort = { key: string; dir: 'asc' | 'desc' } | null;

function cyclePartySort(current: PartySort, key: string): PartySort {
  if (!current || current.key !== key) return { key, dir: 'asc' };
  if (current.dir === 'asc') return { key, dir: 'desc' };
  return null;
}

function partyStatNumber(value: string | number | null | undefined) {
  if (value == null || value === '' || value === '—' || value === '…') return null;
  const parsed = Number(String(value).replace(/[^\d.+-]/g, ''));
  return Number.isFinite(parsed) ? parsed : null;
}

function hpBarColor(ratio: number) {
  const tint = (color: string, amount: string) => `color-mix(in srgb, ${color} ${amount}, var(--p1-bg-raised))`;
  if (ratio >= 1) return tint('#6d8a64', '46%');
  if (ratio >= 0.8) return tint('#8aa382', '34%');
  if (ratio >= 0.6) return tint('#b6a15a', '36%');
  if (ratio >= 0.4) return tint('#b07848', '34%');
  if (ratio >= 0.2) return tint('#a86a62', '34%');
  return tint('#8f4540', '42%');
}

type DetailPart = { text: string; href?: string };

function contentHref(type: string, id?: number) {
  if (!id || `${id}`.length >= 10) return undefined;
  return `link_${type}_${id}`;
}

function uniqueParts(parts: DetailPart[]) {
  const seen = new Set<string>();
  return parts.filter((part) => {
    const text = part.text.trim();
    const key = `${part.href ?? ''}|${text}`;
    if (!text || seen.has(key)) return false;
    seen.add(key);
    part.text = text;
    return true;
  });
}

function blockPart(block: AbilityBlock): DetailPart {
  return { text: block.name, href: contentHref(block.type, block.id) };
}

function partyDetailRows(data: StatBlockContent) {
  const blocks = flatten(Object.values(data.feats_features)) as AbilityBlock[];
  const feats = blocks.filter((block) => block.type === 'feat').map(blockPart);
  const features = blocks
    .filter((block) => (block.type === 'class-feature' || block.type === 'heritage' || block.type === 'physical-feature' || block.type === 'mode') && !block.actions)
    .map(blockPart);
  const abilities = blocks.filter((block) => block.type === 'action' || (Boolean(block.actions) && block.type !== 'feat')).map(blockPart);

  const attacks = (data.weapons ?? [])
    .filter((weapon) => isItemWeapon(weapon.item))
    .map((weapon) => {
      const bonus = weapon.stats.damage.bonus.total > 0 ? `+${weapon.stats.damage.bonus.total}` : '';
      const extra = weapon.stats.damage.extra ? ` +${weapon.stats.damage.extra}` : '';
      const other = parseOtherDamage(weapon.stats.damage.other).join('');
      return {
        text: `${weapon.item.name} ${sign(weapon.stats.attack_bonus.total[0])} (${weapon.stats.damage.dice}${weapon.stats.damage.die}${bonus} ${weapon.stats.damage.damageType}${other}${extra})`,
        href: contentHref('item', weapon.item.id),
      };
    });

  const skills = Object.keys(data.proficiencies)
    .filter((name) => name.startsWith('SKILL_') && name !== 'SKILL_LORE____' && Number(data.proficiencies[name].parts?.profValue ?? 0) > 0)
    .map((name) => ({ text: `${toLabel(name).replace(/^Skill /, '')} ${data.proficiencies[name].total}` }))
    .sort((a, b) => a.text.localeCompare(b.text));

  const spells = [
    ...data.spells.cantrips,
    ...data.focus_spells,
    ...data.spells.normal,
    ...data.spells.rituals,
  ].map((spell) => ({ text: spell.name, href: contentHref('spell', spell.id) }));
  const innate = data.innate_spells.map((entry) => ({ text: entry.spell.name, href: contentHref('spell', entry.spell.id) }));

  const gear = data.inventory_flat
    .filter((entry) => entry.is_equipped && entry.item.meta_data?.unselectable !== true && !isItemWeapon(entry.item))
    .map((entry) => ({ text: entry.item.name, href: contentHref('item', entry.item.id) }))
    .sort((a, b) => a.text.localeCompare(b.text));

  const senses = [
    ...data.senses.precise.map((sense) => ({
      text: `${sense.senseName}${sense.range.trim() ? ` ${sense.range}` : ''}`,
      href: contentHref('sense', sense.sense?.id),
    })),
    ...data.senses.imprecise.map((sense) => ({
      text: `${sense.senseName}${sense.range.trim() ? ` ${sense.range}` : ''} (imprecise)`,
      href: contentHref('sense', sense.sense?.id),
    })),
    ...data.languages.map((lang) => ({ text: toLabel(lang) })),
  ];

  const defenses = [
    ...data.resist_weaks.immunes.map((item) => ({ text: `immune ${item}` })),
    ...data.resist_weaks.resists.map((item) => ({ text: `resist ${item}` })),
    ...data.resist_weaks.weaks.map((item) => ({ text: `weak ${item}` })),
  ];

  return [
    { label: 'Attacks', parts: uniqueParts(attacks) },
    { label: 'Skills', parts: uniqueParts(skills) },
    { label: 'Feats', parts: uniqueParts(feats) },
    { label: 'Abilities', parts: uniqueParts(abilities) },
    { label: 'Features', parts: uniqueParts(features) },
    { label: 'Spells', parts: uniqueParts([...spells, ...innate]) },
    { label: 'Gear', parts: uniqueParts(gear) },
    { label: 'Senses', parts: uniqueParts(senses) },
    { label: 'Defenses', parts: uniqueParts(defenses) },
  ].filter((row) => row.parts.length > 0);
}

function ContentHover({ href, children }: { href?: string; children: string }) {
  const { open } = useContentLinks();
  const timer = useRef<number | null>(null);
  const [card, setCard] = useState<{ left: number; top: number } | null>(null);
  useEffect(() => () => {
    if (timer.current != null) window.clearTimeout(timer.current);
  }, []);
  function clearTimer() {
    if (timer.current != null) window.clearTimeout(timer.current);
    timer.current = null;
  }
  function hideSoon() {
    clearTimer();
    timer.current = window.setTimeout(() => setCard(null), 160);
  }
  if (!href) return <span>{children}</span>;
  return (
    <>
      <button
        type='button'
        className='pf2e-content-link'
        onMouseEnter={(event) => {
          clearTimer();
          const rect = event.currentTarget.getBoundingClientRect();
          timer.current = window.setTimeout(() => setCard({ left: rect.left, top: rect.bottom + 6 }), 2000);
        }}
        onMouseLeave={hideSoon}
        onClick={() => {
          clearTimer();
          setCard(null);
          open(href);
        }}
      >
        {children}
      </button>
      {card ? (
        <ContentLinkHoverCard
          href={href}
          left={card.left}
          top={card.top}
          onEnter={clearTimer}
          onLeave={hideSoon}
        />
      ) : null}
    </>
  );
}

function Portrait({ character }: { character: Character }) {
  const stored = parseIconValue(character.details?.image_url?.trim() ?? '');
  const src = stored.type === 'image' ? stored.value.trim() : '';
  if (src) {
    return <img src={src} alt='' className='h-6 w-6 shrink-0 border border-p1-border bg-p1-inset object-cover' />;
  }
  return (
    <span className='grid h-6 w-6 shrink-0 place-items-center border border-p1-pc/50 text-p1-pc'>
      <UserRound size={12} />
    </span>
  );
}

function PlayerVisibleToggle({ shown, mixed = false, disabled = false, name, onChange }: { shown: boolean; mixed?: boolean; disabled?: boolean; name: string; onChange: (shown: boolean) => void }) {
  const on = shown && !mixed;
  return (
    <button
      type='button'
      role='switch'
      aria-checked={mixed ? 'mixed' : shown}
      aria-label={mixed ? `Show or hide ${name}` : on ? `Hide ${name} from players` : `Show ${name} to players`}
      title={mixed ? 'Some shown to players' : on ? 'Shown to players' : 'Hidden from players'}
      disabled={disabled}
      className={`relative h-4 w-8 shrink-0 rounded-full border disabled:opacity-40 ${on ? 'border-p1-accent bg-p1-accent/80' : 'border-p1-border bg-p1-inset'}`}
      onClick={() => onChange(!on)}
    >
      <span className={`absolute top-0.5 h-2.5 w-2.5 rounded-full bg-p1-text transition-all ${mixed ? 'left-2' : on ? 'left-4' : 'left-0.5'}`} />
    </button>
  );
}

function MaskCombatantsToggle({ masked, mixed = false, disabled = false, name, onChange }: { masked: boolean; mixed?: boolean; disabled?: boolean; name: string; onChange: (masked: boolean) => void }) {
  const on = masked && !mixed;
  return (
    <button
      type='button'
      role='switch'
      aria-checked={mixed ? 'mixed' : masked}
      aria-label={mixed ? `Mask or reveal combatants in ${name}` : on ? `Show ${name} to players the way you see it` : `Mask combatants in ${name}`}
      title={mixed ? 'Some encounters mask combatants' : on ? 'Players see initials' : 'Players see this encounter the way you do'}
      disabled={disabled}
      className={`relative h-4 w-8 shrink-0 rounded-full border disabled:opacity-40 ${on ? 'border-p1-accent bg-p1-accent/80' : 'border-p1-border bg-p1-inset'}`}
      onClick={() => onChange(!on)}
    >
      <span className={`absolute top-0.5 h-2.5 w-2.5 rounded-full bg-p1-text transition-all ${mixed ? 'left-2' : on ? 'left-4' : 'left-0.5'}`} />
    </button>
  );
}

function encounterCounts(encounter: Encounter) {
  const list = encounter.combatants?.list ?? [];
  const allies = list.filter((combatant) => combatant.ally).length;
  return { total: list.length, allies, enemies: list.length - allies };
}

function FolderMoveMenu({ x, y, folders, ids, note, onClose, onMove, onAddNote, onEditNote, onDeleteNote }: { x: number; y: number; folders: EncounterFolder[]; ids: number[]; note: CampaignHomeNote | null; onClose: () => void; onMove: (folderId: string | null) => void; onAddNote?: () => void; onEditNote?: () => void; onDeleteNote?: () => void }) {
  useEffect(() => {
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', closeOnEscape);
    return () => document.removeEventListener('keydown', closeOnEscape);
  }, [onClose]);
  const left = Math.min(x, window.innerWidth - 200);
  const top = Math.min(y, window.innerHeight - 160);
  const single = ids.length === 1;
  return createPortal(
    <>
      <div className='fixed inset-0 z-[109]' onMouseDown={onClose} onContextMenu={(event) => { event.preventDefault(); onClose(); }} />
      <div role='menu' aria-label={`Move ${ids.length} encounter${ids.length === 1 ? '' : 's'}`} className='fixed z-[110] min-w-44 border border-p1-border bg-p1-surface py-1 text-xs text-p1-text shadow-2xl' style={{ left, top }}>
        {single && !note && onAddNote ? <button type='button' role='menuitem' className='block w-full px-3 py-1.5 text-left hover:bg-p1-hover' onClick={onAddNote}>Add note</button> : null}
        {single && note && onEditNote ? <button type='button' role='menuitem' className='block w-full px-3 py-1.5 text-left hover:bg-p1-hover' onClick={onEditNote}>Edit note</button> : null}
        {single && note && onDeleteNote ? <button type='button' role='menuitem' className='block w-full px-3 py-1.5 text-left text-p1-danger-soft hover:bg-p1-hover' onClick={onDeleteNote}>Delete note</button> : null}
        {single && (onAddNote || onEditNote) ? <div className='my-1 h-px bg-p1-border' /> : null}
        <button type='button' role='menuitem' className='block w-full px-3 py-1.5 text-left hover:bg-p1-hover' onClick={() => onMove(null)}>Ungrouped</button>
        <FolderMoveItems folders={folders} parentId={null} onMove={onMove} />
      </div>
    </>,
    document.body,
  );
}

function FolderMoveItems({ folders, parentId, onMove }: { folders: EncounterFolder[]; parentId: string | null; onMove: (folderId: string | null) => void }) {
  const items = folderChildren(folders, parentId);
  if (items.length === 0) return null;
  return (
    <>
      {items.map((folder) => {
        const children = folderChildren(folders, folder.id);
        return (
          <div key={folder.id} className='group relative'>
            <button type='button' role='menuitem' className='flex w-full items-center justify-between gap-3 px-3 py-1.5 text-left hover:bg-p1-hover' onClick={() => onMove(folder.id)}>
              <span className='truncate'>{folder.name}</span>
              {children.length > 0 ? <ChevronRight size={12} className='shrink-0 text-p1-faint' /> : null}
            </button>
            {children.length > 0 ? (
              <div role='menu' className='absolute left-full top-0 z-[1] hidden min-w-44 border border-p1-border bg-p1-surface py-1 shadow-2xl group-hover:block'>
                <FolderMoveItems folders={folders} parentId={folder.id} onMove={onMove} />
              </div>
            ) : null}
          </div>
        );
      })}
    </>
  );
}

function FolderContextMenu({ x, y, name, onClose, onNew, onRename, onUngroupAll, onDelete }: { x: number; y: number; name: string; onClose: () => void; onNew: () => void; onRename: () => void; onUngroupAll: () => void; onDelete: () => void }) {
  useEffect(() => {
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', closeOnEscape);
    return () => document.removeEventListener('keydown', closeOnEscape);
  }, [onClose]);
  const left = Math.min(x, window.innerWidth - 180);
  const top = Math.min(y, window.innerHeight - 120);
  return createPortal(
    <>
      <div className='fixed inset-0 z-[109]' onMouseDown={onClose} onContextMenu={(event) => { event.preventDefault(); onClose(); }} />
      <div role='menu' aria-label={name} className='fixed z-[110] min-w-40 border border-p1-border bg-p1-surface py-1 text-xs text-p1-text shadow-2xl' style={{ left, top }}>
        <button type='button' role='menuitem' className='block w-full px-3 py-1.5 text-left hover:bg-p1-hover' onClick={onNew}>New folder</button>
        <button type='button' role='menuitem' className='block w-full px-3 py-1.5 text-left hover:bg-p1-hover' onClick={onRename}>Rename</button>
        <button type='button' role='menuitem' className='block w-full px-3 py-1.5 text-left hover:bg-p1-hover' onClick={onUngroupAll}>Ungroup all</button>
        <button type='button' role='menuitem' className='block w-full px-3 py-1.5 text-left text-p1-danger-soft hover:bg-p1-hover' onClick={onDelete}>Delete</button>
      </div>
    </>,
    document.body,
  );
}

function folderChildren(folders: EncounterFolder[], parentId: string | null) {
  return folders.filter((folder) => (folder.parent_id ?? null) === parentId).sort((a, b) => a.sort - b.sort || a.name.localeCompare(b.name));
}

/** Move `moving` so they sit just before or just after `targetId`, keeping their previous relative order. */
export function moveEncounterIds(order: number[], moving: number[], targetId: number, after: boolean): number[] {
  const movingSet = new Set(moving.filter((id) => id !== targetId));
  if (movingSet.size === 0 || !order.includes(targetId)) return order;
  const movingOrdered = order.filter((id) => movingSet.has(id));
  const rest = order.filter((id) => !movingSet.has(id));
  let at = rest.indexOf(targetId);
  if (at < 0) return order;
  if (after) at += 1;
  rest.splice(at, 0, ...movingOrdered);
  return rest;
}

export function orderEncounters<T extends { id: number }>(list: T[], order: number[] | undefined): T[] {
  if (!order?.length) return list;
  const rank = new Map(order.map((id, index) => [id, index]));
  return [...list].sort((a, b) => {
    const left = rank.get(a.id);
    const right = rank.get(b.id);
    if (left == null && right == null) return 0;
    if (left == null) return 1;
    if (right == null) return -1;
    return left - right;
  });
}

function folderDescendantIds(folders: EncounterFolder[], id: string) {
  const doomed = new Set<string>([id]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const folder of folders) {
      if (folder.parent_id && doomed.has(folder.parent_id) && !doomed.has(folder.id)) {
        doomed.add(folder.id);
        grew = true;
      }
    }
  }
  return doomed;
}

export function Phase1CampaignHome({ campaignId, players, encounters, notes = [], wide = false, isGm = false, folders = [], onFoldersChange, onMoveEncounter, onTogglePlayerVisible, onToggleMaskCombatants, onAddEncounterNote, onDeleteNote, inParty, canEditParty = false, onAddToParty, onLeaveParty, onReorderParty, partyOrder, partyError, encounterOrder, onReorderEncounters, foundryPartyUpdate, foundryPartyStatus, onDismissFoundryPartyStatus, onFoundryPartyUpdated }: { campaignId: number; players: Character[]; encounters: Encounter[]; notes?: CampaignHomeNote[]; wide?: boolean; isGm?: boolean; folders?: EncounterFolder[]; onFoldersChange?: (folders: EncounterFolder[]) => void; onMoveEncounter?: (encounter: Encounter, folderId: string | null) => void; onTogglePlayerVisible?: (encounter: Encounter, shown: boolean) => void; onToggleMaskCombatants?: (encounter: Encounter, masked: boolean) => void; onAddEncounterNote?: (encounter: Encounter) => void; onDeleteNote?: (index: number) => void; inParty?: (characterId: number) => boolean; canEditParty?: boolean; onAddToParty?: (characterId: number) => void; onLeaveParty?: (characterId: number) => void; onReorderParty?: (ids: number[]) => void; partyOrder?: number[]; partyError?: string | null; encounterOrder?: number[]; onReorderEncounters?: (ids: number[]) => void; foundryPartyUpdate?: { accessToken?: string; userId: string; onAddCampaignCharacterById?: (characterId: number) => Promise<unknown> }; foundryPartyStatus?: string | null; onDismissFoundryPartyStatus?: () => void; onFoundryPartyUpdated?: (message: string) => void }) {
  const navigate = useNavigate();
  const session = useAuthSession();
  const [windows, setWindows] = useState<PcWindow[]>([]);
  const [selectedIds, setSelectedIds] = useState<number[]>([]);
  const [dropFolderId, setDropFolderId] = useState<string | null>(null);
  const [encounterOverId, setEncounterOverId] = useState<number | null>(null);
  const draggingEncounterIds = useRef<number[]>([]);
  const [moveMenu, setMoveMenu] = useState<{ x: number; y: number; ids: number[] } | null>(null);
  const [pendingNoteDelete, setPendingNoteDelete] = useState<CampaignHomeNote | null>(null);
  const [folderMenu, setFolderMenu] = useState<{ x: number; y: number; id: string } | null>(null);
  const selectionAnchor = useRef<number | null>(null);
  const [openPartyIds, setOpenPartyIds] = useState<number[]>([]);
  const [partyMenu, setPartyMenu] = useState<{ x: number; y: number; id: number; away: boolean } | null>(null);
  const [partySort, setPartySort] = useState<PartySort>(null);
  const [partyDropActive, setPartyDropActive] = useState(false);
  const [reorderOverId, setReorderOverId] = useState<number | null>(null);
  const partyRowIds = useRef<number[]>([]);
  const [noteWindows, setNoteWindows] = useState<NoteWindow[]>([]);
  const [noteHover, setNoteHover] = useState<NoteHover | null>(null);
  const [rosterHover, setRosterHover] = useState<RosterHover | null>(null);
  const [rosterWindows, setRosterWindows] = useState<RosterWindow[]>([]);
  const [artPreview, setArtPreview] = useState<{ name: string; url: string } | null>(null);
  const [foundryUpdateOpen, setFoundryUpdateOpen] = useState(false);
  const [foundryFocusCharacterId, setFoundryFocusCharacterId] = useState<number | undefined>(undefined);
  const [foundrySyncCharacterId, setFoundrySyncCharacterId] = useState<number | undefined>(undefined);
  const hoverTimer = useRef<number | null>(null);
  const rosterTimer = useRef<number | null>(null);
  const openKey = `p1-encounter-folder-open:${campaignId}`;
  const [openFolderId, setOpenFolderId] = useState<string | null>(() => localStorage.getItem(openKey));
  const [folderDraft, setFolderDraft] = useState<{ name: string; parentId: string } | null>(null);
  const [renamingFolderId, setRenamingFolderId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');
  const splitRef = useRef<HTMLElement>(null);
  const [folderPaneWidth, setFolderPaneWidth] = useState(readFolderPaneWidth);
  const knownFolderIds = new Set(folders.map((folder) => folder.id));
  const rootFolders = folderChildren(folders, null);
  const ungrouped = orderEncounters(encounters.filter((encounter) => {
    const folderId = encounter.meta_data?.folder_id;
    return !folderId || !knownFolderIds.has(folderId);
  }), encounterOrder);

  useEffect(() => {
    setOpenFolderId(localStorage.getItem(openKey));
  }, [openKey]);

  useEffect(() => {
    if (folderPaneWidth > 0) window.localStorage.setItem(FOLDER_PANE_KEY, String(Math.round(folderPaneWidth)));
  }, [folderPaneWidth]);

  function startFolderResize(event: React.MouseEvent) {
    event.preventDefault();
    const section = splitRef.current;
    if (!section) return;
    const startX = event.clientX;
    const startWidth = section.querySelector('aside')?.getBoundingClientRect().width ?? section.clientWidth / 3;
    const previousCursor = document.body.style.cursor;
    const previousSelect = document.body.style.userSelect;
    document.body.style.cursor = 'col-resize';
    document.body.style.userSelect = 'none';
    const move = (moveEvent: MouseEvent) => {
      setFolderPaneWidth(clampFolderPane(startWidth + moveEvent.clientX - startX, section.clientWidth));
    };
    const up = () => {
      document.body.style.cursor = previousCursor;
      document.body.style.userSelect = previousSelect;
      window.removeEventListener('mousemove', move);
      window.removeEventListener('mouseup', up);
    };
    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', up);
  }

  function selectFolder(id: string) {
    setOpenFolderId((current) => {
      const next = current === id ? null : id;
      if (next) localStorage.setItem(openKey, next);
      else localStorage.removeItem(openKey);
      return next;
    });
  }

  function ancestorIds(id: string | null) {
    const ids = new Set<string>();
    let cursor = id ? folders.find((folder) => folder.id === id) : undefined;
    const guard = new Set<string>();
    while (cursor?.parent_id && !guard.has(cursor.parent_id)) {
      guard.add(cursor.parent_id);
      ids.add(cursor.parent_id);
      cursor = folders.find((folder) => folder.id === cursor?.parent_id);
    }
    return ids;
  }

  function encountersIn(folderId: string) {
    return orderEncounters(encounters.filter((encounter) => encounter.meta_data?.folder_id === folderId), encounterOrder);
  }

  function reorderAt(targetId: number, after: boolean) {
    const moving = draggingEncounterIds.current.filter((id) => id !== targetId);
    if (!onReorderEncounters || moving.length === 0) return;
    const currentIds = encounters.map((item) => item.id);
    const known = new Set(currentIds);
    const stored = encounterOrder ?? [];
    const base = [...stored.filter((id) => known.has(id)), ...currentIds.filter((id) => !stored.includes(id))];
    const next = moveEncounterIds(base, moving, targetId, after);
    if (next !== base) onReorderEncounters(next);
  }

  function folderCount(folderId: string): number {
    return encountersIn(folderId).length + folderChildren(folders, folderId).reduce((sum, child) => sum + folderCount(child.id), 0);
  }

  function folderOptions(parentId: string | null, depth: number): { id: string; label: string }[] {
    return folderChildren(folders, parentId).flatMap((folder) => [
      { id: folder.id, label: `${'· '.repeat(depth)}${folder.name}` },
      ...folderOptions(folder.id, depth + 1),
    ]);
  }

  function addFolder() {
    const draft = folderDraft;
    const name = draft?.name.trim();
    if (!draft || !name || !onFoldersChange) return;
    const parentId = draft.parentId || null;
    const sort = folders.reduce((max, folder) => Math.max(max, folder.sort), 0) + 1;
    onFoldersChange([...folders, { id: crypto.randomUUID(), name, parent_id: parentId, sort }]);
    setFolderDraft(null);
  }

  function renameFolder(id: string) {
    const name = renameDraft.trim();
    if (!name || !onFoldersChange) return;
    onFoldersChange(folders.map((folder) => (folder.id === id ? { ...folder, name } : folder)));
    setRenamingFolderId(null);
  }

  function ungroupAll(id: string) {
    const doomed = folderDescendantIds(folders, id);
    for (const encounter of encounters) {
      const folderId = encounter.meta_data?.folder_id;
      if (folderId && doomed.has(folderId)) onMoveEncounter?.(encounter, null);
    }
  }

  function deleteFolder(id: string) {
    if (!onFoldersChange) return;
    const doomed = folderDescendantIds(folders, id);
    onFoldersChange(folders.filter((folder) => !doomed.has(folder.id)));
    if (openFolderId && doomed.has(openFolderId)) selectFolder(openFolderId);
    for (const encounter of encounters) {
      const folderId = encounter.meta_data?.folder_id;
      if (folderId && doomed.has(folderId)) onMoveEncounter?.(encounter, null);
    }
  }

  function showNoteHover(next: NoteHover) {
    if (hoverTimer.current != null) window.clearTimeout(hoverTimer.current);
    setNoteHover(next);
  }

  function hideNoteHover() {
    if (hoverTimer.current != null) window.clearTimeout(hoverTimer.current);
    hoverTimer.current = window.setTimeout(() => setNoteHover(null), 160);
  }

  function showRosterHover(next: RosterHover) {
    if (rosterTimer.current != null) window.clearTimeout(rosterTimer.current);
    setRosterHover(next);
  }

  function hideRosterHover() {
    if (rosterTimer.current != null) window.clearTimeout(rosterTimer.current);
    rosterTimer.current = window.setTimeout(() => setRosterHover(null), 160);
  }
  const statQueries = useQueries({
    queries: players.map((player) => ({
      queryKey: ['phase1-party-row', player.id],
      queryFn: () => withPhase1Store(async () => {
        const content = await getJsonV4Content(player);
        try {
          const maxHp = await characterSheetMaxHp(player);
          if (maxHp > 0) return { ...content, max_hp: maxHp };
        } catch {
          // The sheet prepare needs the full character row. Keep the export figure if it is missing.
        }
        return content;
      }),
      staleTime: 30_000,
    })),
  });

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || isContentStackOpen() || partyMenu) return;
      const topNote = noteWindows.reduce<NoteWindow | null>((best, item) => (!best || item.z > best.z ? item : best), null);
      const topRoster = rosterWindows.reduce<RosterWindow | null>((best, item) => (!best || item.z > best.z ? item : best), null);
      const topPc = windows.reduce<PcWindow | null>((best, item) => (!best || item.z > best.z ? item : best), null);
      const top = [topNote, topRoster, topPc].reduce<(NoteWindow | RosterWindow | PcWindow) | null>((best, item) => (!item ? best : !best || item.z >= best.z ? item : best), null);
      if (top && 'kind' in top) {
        setRosterWindows((current) => current.filter((item) => !(item.encounterId === top.encounterId && item.kind === top.kind)));
        return;
      }
      if (topNote && (!topPc || topNote.z >= topPc.z)) {
        setNoteWindows((current) => current.filter((item) => !(item.encounterId === topNote.encounterId && item.index === topNote.index)));
        return;
      }
      if (!topPc) return;
      setWindows((current) => current.filter((item) => item.id !== topPc.id));
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [windows, noteWindows, rosterWindows, partyMenu]);

  function notesFor(encounter: Encounter) {
    return notes.filter((note) => encounterNamesMatch(note.name, encounter.name));
  }

  function lockNote(note: CampaignHomeNote, encounter: Encounter, x: number, y: number) {
    setNoteHover(null);
    setNoteWindows((current) => {
      const key = `${encounter.id}:${note.index}`;
      const z = current.reduce((max, item) => Math.max(max, item.z), 40) + 1;
      const existing = current.find((item) => `${item.encounterId}:${item.index}` === key);
      if (existing) return current.map((item) => (`${item.encounterId}:${item.index}` === key ? { ...item, z } : item));
      return [...current, { ...note, encounterId: encounter.id, encounterName: encounter.name, x, y, z }];
    });
  }

  function lockRoster(kind: RosterHover['kind'], encounter: Encounter, x: number, y: number) {
    setRosterHover(null);
    setRosterWindows((current) => {
      const z = current.reduce((max, item) => Math.max(max, item.z), 50) + 1;
      const existing = current.find((item) => item.encounterId === encounter.id && item.kind === kind);
      if (existing) return current.map((item) => (item.encounterId === encounter.id && item.kind === kind ? { ...item, z } : item));
      return [...current, { kind, encounterId: encounter.id, x, y, z }];
    });
  }

  function movingIds(encounterId: number) {
    return selectedIds.includes(encounterId) && selectedIds.length > 0 ? selectedIds : [encounterId];
  }

  function dropEncounters(folderId: string | null, raw: string) {
    let ids: number[] = [];
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) ids = parsed.filter((id) => typeof id === 'number');
    } catch {
      ids = [];
    }
    for (const id of ids) {
      const encounter = encounters.find((item) => item.id === id);
      if (encounter) onMoveEncounter?.(encounter, folderId);
    }
    setSelectedIds((current) => current.filter((id) => !ids.includes(id)));
    setDropFolderId(null);
  }

  function renderEncounterRow(encounter: Encounter, depth: number) {
    const counts = encounterCounts(encounter);
    const matched = notesFor(encounter);
    const selected = selectedIds.includes(encounter.id);
    return (
      <tr
        key={encounter.id}
        draggable={isGm}
        aria-selected={selected}
        className={`cursor-pointer border-b border-p1-border select-none ${encounterOverId === encounter.id ? 'bg-p1-accent/25 hover:bg-p1-accent/25' : selected ? 'bg-p1-accent/25 hover:bg-p1-accent/25' : 'bg-p1-page/88 hover:bg-p1-page/94'}`}
        onMouseDown={(event) => {
          if (event.shiftKey) event.preventDefault();
        }}
        onClick={(event) => {
          const ids = listedEncounters.map((item) => item.id);
          const index = ids.indexOf(encounter.id);
          if (event.shiftKey && selectionAnchor.current != null) {
            const anchor = ids.indexOf(selectionAnchor.current);
            if (anchor >= 0 && index >= 0) {
              const [start, end] = anchor < index ? [anchor, index] : [index, anchor];
              const range = ids.slice(start, end + 1);
              setSelectedIds(event.ctrlKey || event.metaKey ? [...new Set([...selectedIds, ...range])] : range);
              return;
            }
          }
          if (event.ctrlKey || event.metaKey) {
            setSelectedIds((current) => (current.includes(encounter.id) ? current.filter((id) => id !== encounter.id) : [...current, encounter.id]));
          } else {
            setSelectedIds([encounter.id]);
          }
          selectionAnchor.current = encounter.id;
        }}
        onDoubleClick={() => {
          window.open(`/phase1/campaign/${campaignId}/encounters/${encounter.id}`, '_blank', 'noopener,noreferrer');
        }}
        onDragStart={(event) => {
          const ids = movingIds(encounter.id);
          draggingEncounterIds.current = ids;
          const payload = JSON.stringify(ids);
          event.dataTransfer.setData('application/x-encounter-ids', payload);
          event.dataTransfer.setData('text/plain', payload);
          event.dataTransfer.effectAllowed = 'move';
        }}
        onDragEnd={() => {
          draggingEncounterIds.current = [];
          setEncounterOverId(null);
        }}
        onDragOver={(event) => {
          if (!isGm || !onReorderEncounters || draggingEncounterIds.current.length === 0) return;
          if (draggingEncounterIds.current.includes(encounter.id)) return;
          event.preventDefault();
          event.dataTransfer.dropEffect = 'move';
          if (encounterOverId !== encounter.id) setEncounterOverId(encounter.id);
        }}
        onDragLeave={() => {
          if (encounterOverId === encounter.id) setEncounterOverId(null);
        }}
        onDrop={(event) => {
          if (!draggingEncounterIds.current.length || draggingEncounterIds.current.includes(encounter.id)) return;
          event.preventDefault();
          event.stopPropagation();
          const rect = event.currentTarget.getBoundingClientRect();
          reorderAt(encounter.id, event.clientY > rect.top + rect.height / 2);
          draggingEncounterIds.current = [];
          setEncounterOverId(null);
          setDropFolderId(null);
        }}
        onContextMenu={(event) => {
          if (!isGm) return;
          event.preventDefault();
          const ids = selectedIds.includes(encounter.id) ? selectedIds : [encounter.id];
          if (!selectedIds.includes(encounter.id)) {
            setSelectedIds(ids);
            selectionAnchor.current = encounter.id;
          }
          setMoveMenu({ x: event.clientX, y: event.clientY, ids });
        }}
      >
        <td className={`max-w-0 overflow-hidden py-1 pr-2 font-semibold ${depth === 0 ? 'pl-2' : depth === 1 ? 'pl-8' : 'pl-14'}`}>
          <span className='block truncate' title={encounter.name}>{encounter.name}</span>
        </td>
        {isGm ? (
          <td className='px-1 py-1 text-center' onClick={(event) => event.stopPropagation()}>
            <span className='inline-flex justify-center'>
              <PlayerVisibleToggle
                shown={gmEncounterShownToPlayers(encounter)}
                name={encounter.name}
                onChange={(shown) => onTogglePlayerVisible?.(encounter, shown)}
              />
            </span>
          </td>
        ) : null}
        {isGm ? (
          <td className='px-1 py-1 text-center' onClick={(event) => event.stopPropagation()}>
            <span className='inline-flex justify-center'>
              <MaskCombatantsToggle
                masked={encounterMasksCombatants(encounter)}
                name={encounter.name}
                onChange={(masked) => onToggleMaskCombatants?.(encounter, masked)}
              />
            </span>
          </td>
        ) : null}
        <td className='max-w-0 overflow-hidden px-2 py-1'>
          {matched.length === 0 ? <span className='text-p1-faint'>—</span> : (
            <span className='flex min-w-0 flex-col gap-1'>
              {matched.map((note) => (
                <button
                  key={note.index}
                  type='button'
                  title={encounterDisplayName(note.name)}
                  className='block min-w-0 max-w-full truncate border border-p1-border bg-p1-raised px-1.5 py-0.5 text-left text-p1-text hover:border-p1-accent'
                  onMouseEnter={(event) => {
                    const rect = event.currentTarget.getBoundingClientRect();
                    showNoteHover({ note, encounterId: encounter.id, encounterName: encounter.name, x: rect.left, y: rect.bottom + 6 });
                  }}
                  onMouseLeave={hideNoteHover}
                  onClick={(event) => {
                    event.stopPropagation();
                    const rect = event.currentTarget.getBoundingClientRect();
                    lockNote(note, encounter, Math.min(rect.left, window.innerWidth - 560), rect.bottom + 8);
                  }}
                >
                  {encounterDisplayName(note.name)}
                </button>
              ))}
            </span>
          )}
        </td>
        <td className='px-1 py-1 text-center tabular-nums' title='Total combatants'>{counts.total}</td>
        <td
          className='px-1 py-1 text-center tabular-nums'
          title='Allies'
          onMouseEnter={(event) => {
            if (counts.allies === 0) return;
            const rect = event.currentTarget.getBoundingClientRect();
            showRosterHover({ kind: 'allies', encounterId: encounter.id, x: rect.left, y: rect.bottom + 6 });
          }}
          onMouseLeave={hideRosterHover}
          onClick={(event) => {
            event.stopPropagation();
            if (counts.allies === 0) return;
            const rect = event.currentTarget.getBoundingClientRect();
            lockRoster('allies', encounter, Math.min(rect.left, window.innerWidth - 420), rect.bottom + 8);
          }}
        >
          {counts.allies}
        </td>
        <td
          className='px-1 py-1 text-center tabular-nums'
          title='Enemies'
          onMouseEnter={(event) => {
            if (counts.enemies === 0) return;
            const rect = event.currentTarget.getBoundingClientRect();
            showRosterHover({ kind: 'enemies', encounterId: encounter.id, x: rect.left, y: rect.bottom + 6 });
          }}
          onMouseLeave={hideRosterHover}
          onClick={(event) => {
            event.stopPropagation();
            if (counts.enemies === 0) return;
            const rect = event.currentTarget.getBoundingClientRect();
            lockRoster('enemies', encounter, Math.min(rect.left, window.innerWidth - 420), rect.bottom + 8);
          }}
        >
          {counts.enemies}
        </td>
      </tr>
    );
  }

  const openAncestors = ancestorIds(openFolderId);

  function renderTreeFolder(folder: EncounterFolder, depth: number) {
    if (!isGm && folderCount(folder.id) === 0) return null;
    const open = openFolderId === folder.id;
    const showChildren = open || openAncestors.has(folder.id);
    const children = folderChildren(folders, folder.id);
    const renaming = renamingFolderId === folder.id;
    const nested = children.length > 0;
    return (
      <li key={folder.id}>
        <div
          className={`flex items-center gap-1 py-0.5 pr-1 ${dropFolderId === folder.id ? 'bg-p1-accent/30 hover:bg-p1-accent/30' : open ? 'bg-p1-raised hover:bg-p1-raised' : 'hover:bg-p1-page/94'}`}
          style={{ paddingLeft: 8 + depth * 14 }}
          onDragOver={(event) => {
            if (!isGm) return;
            event.preventDefault();
            event.dataTransfer.dropEffect = 'move';
            if (dropFolderId !== folder.id) setDropFolderId(folder.id);
          }}
          onDragLeave={() => {
            if (dropFolderId === folder.id) setDropFolderId(null);
          }}
          onDrop={(event) => {
            event.preventDefault();
            dropEncounters(folder.id, event.dataTransfer.getData('application/x-encounter-ids'));
          }}
          onContextMenu={(event) => {
            if (!isGm) return;
            event.preventDefault();
            setFolderMenu({ x: event.clientX, y: event.clientY, id: folder.id });
          }}
        >
          {nested ? (
            <button type='button' className='grid h-5 w-5 shrink-0 place-items-center font-mono text-sm leading-none text-p1-muted hover:text-p1-text' aria-expanded={showChildren} aria-label={`${showChildren ? 'Collapse' : 'Expand'} ${folder.name}`} onClick={() => selectFolder(folder.id)}>
              {showChildren ? '−' : '+'}
            </button>
          ) : (
            <span className='h-5 w-5 shrink-0' />
          )}
          {renaming ? (
            <input
              autoFocus
              aria-label={`Rename ${folder.name}`}
              className='min-w-0 flex-1 border-0 border-b border-p1-border bg-transparent px-0 py-0.5 text-xs font-semibold text-p1-text outline-none focus:border-p1-accent'
              value={renameDraft}
              onChange={(event) => setRenameDraft(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter') renameFolder(folder.id);
                if (event.key === 'Escape') setRenamingFolderId(null);
              }}
            />
          ) : (
            <button type='button' className='min-w-0 flex-1 truncate text-left text-xs font-semibold' aria-current={open ? 'true' : undefined} onClick={() => selectFolder(folder.id)}>
              {folder.name} <span className='font-normal text-p1-faint'>({folderCount(folder.id)})</span>
            </button>
          )}
        </div>
        {showChildren && children.length > 0 ? (
          <ul>{children.map((child) => renderTreeFolder(child, depth + 1))}</ul>
        ) : null}
      </li>
    );
  }

  const openFolder = openFolderId ? folders.find((folder) => folder.id === openFolderId) : undefined;
  const listedEncounters = openFolder ? encountersIn(openFolder.id) : ungrouped;
  const allListedShown = listedEncounters.length > 0 && listedEncounters.every((encounter) => gmEncounterShownToPlayers(encounter));
  const someListedShown = listedEncounters.some((encounter) => gmEncounterShownToPlayers(encounter));
  const allListedMasked = listedEncounters.length > 0 && listedEncounters.every((encounter) => encounterMasksCombatants(encounter));
  const someListedMasked = listedEncounters.some((encounter) => encounterMasksCombatants(encounter));

  useEffect(() => {
    setSelectedIds([]);
    selectionAnchor.current = null;
  }, [openFolderId]);

  function dropOnParty(event: ReactDragEvent) {
    const payload = readCombatantDrag(event);
    setPartyDropActive(false);
    if (!canEditParty || payload?.source !== 'bench' || payload.characterId == null) return;
    if (inParty?.(payload.characterId)) return;
    event.preventDefault();
    onAddToParty?.(payload.characterId);
  }

  function toggleParty(id: number) {
    setOpenPartyIds((current) => (current.includes(id) ? current.filter((item) => item !== id) : [...current, id]));
  }

  function openStatCard(player: Character) {
    setPartyMenu(null);
    setWindows((current) => {
      const existing = current.find((item) => item.id === player.id);
      const z = current.reduce((max, item) => Math.max(max, item.z), 30) + 1;
      if (existing) return current.map((item) => (item.id === player.id ? { ...item, name: player.name, z } : item));
      const offset = current.length * 28;
      return [...current, { id: player.id, name: player.name, x: 72 + offset, y: 64 + offset, z }];
    });
  }

  return (
    <div className={wide ? 'flex h-full min-h-0 w-full flex-col' : 'mx-auto flex h-full min-h-0 w-full max-w-5xl flex-col px-6'}>
      <section
        className={`${wide ? 'min-h-0 w-full flex-1 overflow-auto py-2 pl-3 pr-10' : 'min-h-0 flex-1 overflow-auto py-2'} ${partyDropActive ? 'bg-p1-accent/[0.07]' : ''}`}
        onDragOver={(event) => {
          if (!canEditParty || !hasCombatantDrag(event)) return;
          event.preventDefault();
          event.dataTransfer.dropEffect = 'move';
          if (!partyDropActive) setPartyDropActive(true);
        }}
        onDragLeave={(event) => {
          if (event.currentTarget.contains(event.relatedTarget as Node | null)) return;
          setPartyDropActive(false);
        }}
        onDrop={dropOnParty}
      >
        {partyError ? <p className='mb-2 border border-p1-danger/40 bg-p1-danger/10 px-3 py-2 text-xs text-p1-danger-soft'>Party update failed: {partyError}</p> : null}
        {foundryPartyStatus ? (
          <p className='mb-2 flex items-center justify-between gap-2 border border-p1-border bg-p1-raised px-3 py-2 text-xs text-p1-text'>
            <span>{foundryPartyStatus}</span>
            {onDismissFoundryPartyStatus ? <button type='button' className='text-p1-muted hover:text-p1-text' onClick={onDismissFoundryPartyStatus}>Dismiss</button> : null}
          </p>
        ) : null}
        {isGm && foundryPartyUpdate && inParty ? (
          <div className='mb-2 flex justify-end'>
            <button type='button' className='toolbar-button text-sm' onClick={() => { setFoundryFocusCharacterId(undefined); setFoundryUpdateOpen(true); }}>Update from Foundry</button>
          </div>
        ) : null}
        <table className='w-full border-collapse text-[13px]'>
          <thead className='sticky top-0 z-[1] border-b border-p1-border bg-p1-header/92 text-[11px] uppercase text-p1-faint'>
            <tr>
              {(['Name', 'Ancestry', 'Class', 'Lvl', 'HP', 'AC', 'Fort', 'Ref', 'Will', 'Per', 'Spd', ...(wide ? ['Str', 'Dex', 'Con', 'Int', 'Wis', 'Cha', 'Conditions'] : [])] as const).map((label) => {
                const active = partySort?.key === label;
                const mark = !active ? '' : partySort.dir === 'asc' ? ' ↑' : ' ↓';
                return (
                  <th key={label} className='whitespace-nowrap px-2 py-1.5 text-left font-medium' aria-sort={active ? (partySort.dir === 'asc' ? 'ascending' : 'descending') : 'none'}>
                    <button
                      type='button'
                      className='uppercase hover:text-p1-text'
                      title={PARTY_COLUMN_TITLE[label]}
                      onClick={() => setPartySort((current) => cyclePartySort(current, label))}
                    >
                      {label}{mark}
                    </button>
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {players.map((player, index) => ({ player, index, data: statQueries[index]?.data, loading: statQueries[index]?.isLoading })).sort((a, b) => {
              if (!partySort) {
                if (!partyOrder?.length) return a.index - b.index;
                const rank = (row: typeof a) => {
                  const at = partyOrder.indexOf(row.player.id);
                  return at < 0 ? row.index + partyOrder.length : at;
                };
                return rank(a) - rank(b);
              }
              const dir = partySort.dir === 'asc' ? 1 : -1;
              const valueOf = (row: typeof a) => {
                const data = row.data;
                const conditions = compiledConditions(row.player.details?.conditions ?? []);
                const conditionText = conditions.map((item) => (item.value ? `${item.name} ${item.value}` : item.name)).join(', ');
                if (partySort.key === 'Name') return row.player.name;
                if (partySort.key === 'Ancestry') return row.player.details?.ancestry?.name ?? '';
                if (partySort.key === 'Class') return row.player.details?.class?.name ?? '';
                if (partySort.key === 'Lvl') return partyStatNumber(row.player.level);
                if (partySort.key === 'HP') return partyStatNumber(row.player.hp_current ?? data?.max_hp);
                if (partySort.key === 'AC') return partyStatNumber(data?.ac);
                if (partySort.key === 'Fort') return partyStatNumber(data?.proficiencies.SAVE_FORT?.total);
                if (partySort.key === 'Ref') return partyStatNumber(data?.proficiencies.SAVE_REFLEX?.total);
                if (partySort.key === 'Will') return partyStatNumber(data?.proficiencies.SAVE_WILL?.total);
                if (partySort.key === 'Per') return partyStatNumber(data?.proficiencies.PERCEPTION?.total);
                if (partySort.key === 'Spd') return partyStatNumber(speedText(data).split(',')[0]);
                if (partySort.key === 'Conditions') return conditionText;
                const ability = ABILITY_KEYS.find((key) => key === partySort.key.toUpperCase());
                if (ability) return abilityValue(data, ability);
                return '';
              };
              const av = valueOf(a);
              const bv = valueOf(b);
              if (typeof av === 'number' || typeof bv === 'number' || av == null || bv == null) {
                const an = typeof av === 'number' ? av : null;
                const bn = typeof bv === 'number' ? bv : null;
                if (an == null && bn == null) return a.index - b.index;
                if (an == null) return 1;
                if (bn == null) return -1;
                const delta = (an - bn) * dir;
                return delta === 0 ? a.index - b.index : delta;
              }
              const delta = String(av).localeCompare(String(bv), undefined, { sensitivity: 'base' }) * dir;
              return delta === 0 ? a.index - b.index : delta;
            }).filter(({ player }) => !(inParty && !inParty(player.id))).map(({ player, data, loading }, _index, shown) => {
              partyRowIds.current = shown.map((row) => row.player.id);
              const conditions = compiledConditions(player.details?.conditions ?? []);
              const currentHp = player.hp_current ?? data?.max_hp;
              const maxHp = partyStatNumber(data?.max_hp);
              const hpValue = partyStatNumber(currentHp);
              const hpRatio = maxHp != null && maxHp > 0 && hpValue != null ? Math.min(1, Math.max(0, hpValue / maxHp)) : null;
              const open = openPartyIds.includes(player.id);
              const details = data ? partyDetailRows(data) : [];
              const colSpan = wide ? 18 : 11;
              const dragCell = canEditParty ? {
                draggable: true,
                onDragStart: (event: ReactDragEvent<HTMLTableCellElement>) => {
                  const target = event.target as HTMLElement;
                  if (target.closest('button')) {
                    event.preventDefault();
                    return;
                  }
                  writeCombatantDrag(event, { source: 'party', characterId: player.id });
                },
                onDragEnd: () => clearCombatantDrag(),
              } : {};
              return (
                <Fragment key={player.id}>
                <tr
                  className={`border-b border-p1-border hover:bg-p1-page/94 ${reorderOverId === player.id ? 'bg-p1-accent/25' : 'bg-p1-page/88'} ${canEditParty ? 'cursor-grab' : ''}`}
                  onDragOver={(event) => {
                    if (!canEditParty) return;
                    const payload = readCombatantDrag(event);
                    if (payload?.source !== 'party' || payload.characterId == null || payload.characterId === player.id) return;
                    event.preventDefault();
                    event.stopPropagation();
                    event.dataTransfer.dropEffect = 'move';
                    if (reorderOverId !== player.id) setReorderOverId(player.id);
                  }}
                  onDragLeave={() => {
                    if (reorderOverId === player.id) setReorderOverId(null);
                  }}
                  onDrop={(event) => {
                    const payload = readCombatantDrag(event);
                    setReorderOverId(null);
                    setPartyDropActive(false);
                    if (!canEditParty || payload?.source !== 'party' || payload.characterId == null || payload.characterId === player.id) return;
                    event.preventDefault();
                    event.stopPropagation();
                    const order = partyRowIds.current.filter((id) => id !== payload.characterId);
                    const at = order.indexOf(player.id);
                    if (at < 0) return;
                    order.splice(at, 0, payload.characterId);
                    setPartySort(null);
                    onReorderParty?.(order);
                  }}
                  onContextMenu={(event) => {
                    event.preventDefault();
                    setPartyMenu({ x: event.clientX, y: event.clientY, id: player.id, away: Boolean(inParty && !inParty(player.id)) });
                  }}
                >
                  <td {...dragCell} className='px-2 py-1'>
                    <span className='flex items-center gap-2'>
                      <button
                        type='button'
                        aria-expanded={open}
                        aria-label={open ? `Hide ${player.name} details` : `Show ${player.name} details`}
                        className='grid h-4 w-4 shrink-0 place-items-center border border-p1-border text-[13px] leading-none text-p1-muted hover:border-p1-accent hover:text-p1-text'
                        onClick={(event) => {
                          event.stopPropagation();
                          toggleParty(player.id);
                        }}
                      >
                        {open ? '−' : '+'}
                      </button>
                      <button
                        type='button'
                        aria-label={open ? `Hide ${player.name} details` : `Show ${player.name} details`}
                        className='shrink-0'
                        onClick={(event) => {
                          event.stopPropagation();
                          toggleParty(player.id);
                        }}
                      >
                        <Portrait character={player} />
                      </button>
                      <span className='truncate font-semibold'>{player.name}</span>
                    </span>
                  </td>
                  <td {...dragCell} className='whitespace-nowrap px-2 py-1 text-p1-muted'>{player.details?.ancestry?.name ?? '—'}</td>
                  <td {...dragCell} className='whitespace-nowrap px-2 py-1 text-p1-muted'>{player.details?.class?.name ?? '—'}</td>
                  <td {...dragCell} className='px-2 py-1'>{player.level ?? '—'}</td>
                  <td {...dragCell} className='px-2 py-1'>
                    <span className='relative inline-flex min-w-14 items-center justify-center overflow-hidden border border-p1-border bg-p1-raised px-1.5 py-0.5'>
                      {hpRatio != null ? (
                        <span aria-hidden className='absolute inset-y-0 left-0' style={{ width: `${hpRatio * 100}%`, backgroundColor: hpBarColor(hpRatio) }} />
                      ) : null}
                      <span className='relative'>{currentHp == null && !data ? '—' : `${currentHp ?? '—'}/${data?.max_hp ?? '—'}`}</span>
                    </span>
                  </td>
                  <td {...dragCell} className='px-2 py-1'>{loading && data == null ? '…' : data?.ac ?? '—'}</td>
                  <td {...dragCell} className='px-2 py-1'>{prof(data, 'SAVE_FORT')}</td>
                  <td {...dragCell} className='px-2 py-1'>{prof(data, 'SAVE_REFLEX')}</td>
                  <td {...dragCell} className='px-2 py-1'>{prof(data, 'SAVE_WILL')}</td>
                  <td {...dragCell} className='px-2 py-1'>{prof(data, 'PERCEPTION')}</td>
                  <td {...dragCell} className='whitespace-nowrap px-2 py-1'>{loading && data == null ? '…' : speedText(data)}</td>
                  {wide && ABILITY_KEYS.map((key) => (
                    <td {...dragCell} key={key} className='px-2 py-1 font-mono'>{abilityMod(data, key)}</td>
                  ))}
                  {wide && (
                    <td {...dragCell} className='max-w-48 truncate px-2 py-1 text-p1-muted'>
                      {conditions.length === 0 ? '—' : conditions.map((item) => (item.value ? `${item.name} ${item.value}` : item.name)).join(', ')}
                    </td>
                  )}
                </tr>
                {open
                  ? details.length > 0
                    ? details.map((row) => (
                        <tr key={`${player.id}-${row.label}`} className='p1-party-detail border-b border-p1-border/70 bg-p1-inset/40'>
                          <td colSpan={colSpan} className='py-0.5 pl-10 pr-3 text-xs leading-5 text-p1-muted'>
                            <div className='flex items-start gap-2'>
                              <span className='w-[4.5rem] shrink-0 text-[11px] uppercase tracking-wide text-p1-faint'>{row.label}</span>
                              <span className='min-w-0'>
                                {row.parts.map((part, partIndex) => (
                                  <Fragment key={`${part.href ?? part.text}-${partIndex}`}>
                                    {partIndex > 0 ? ', ' : null}
                                    <ContentHover href={part.href}>{part.text}</ContentHover>
                                  </Fragment>
                                ))}
                              </span>
                            </div>
                          </td>
                        </tr>
                      ))
                    : (
                        <tr className='p1-party-detail border-b border-p1-border/70 bg-p1-inset/40'>
                          <td colSpan={colSpan} className='py-0.5 pl-10 pr-3 text-xs text-p1-faint'>
                            {loading ? 'Loading…' : 'Nothing listed.'}
                          </td>
                        </tr>
                      )
                  : null}
                </Fragment>
              );
            })}
            {players.filter((player) => !(inParty && !inParty(player.id))).length === 0 ? (
              <tr>
                <td colSpan={wide ? 18 : 11} className='px-3 py-8 text-center text-sm text-p1-faint'>No one is in the party.</td>
              </tr>
            ) : null}
          </tbody>
        </table>
      </section>
      <div className='h-px shrink-0 bg-p1-border' />
      <section ref={splitRef} className={wide ? 'mb-3 flex min-h-0 flex-1 bg-p1-page py-2 pl-3 pr-10' : 'mb-3 flex min-h-0 flex-1 bg-p1-page py-2'}>
        <aside className='flex min-w-0 shrink-0 flex-col overflow-auto pr-2' style={{ width: folderPaneWidth > 0 ? folderPaneWidth : '33.333%' }}>
          <button
            type='button'
            aria-current={openFolder ? undefined : 'true'}
            className={`mb-2 flex items-center gap-2 px-2 py-0.5 text-left text-xs font-semibold ${dropFolderId === '' ? 'bg-p1-accent/30 hover:bg-p1-accent/30' : openFolder ? 'hover:bg-p1-page/94' : 'bg-p1-raised hover:bg-p1-raised'}`}
            onClick={() => {
              if (openFolderId) selectFolder(openFolderId);
            }}
            onDragOver={(event) => {
              if (!isGm) return;
              event.preventDefault();
              event.dataTransfer.dropEffect = 'move';
              if (dropFolderId !== '') setDropFolderId('');
            }}
            onDragLeave={() => {
              if (dropFolderId === '') setDropFolderId(null);
            }}
            onDrop={(event) => {
              event.preventDefault();
              dropEncounters(null, event.dataTransfer.getData('application/x-encounter-ids') || event.dataTransfer.getData('text/plain'));
            }}
          >
            <span className='min-w-0 flex-1 truncate'>Ungrouped <span className='font-normal text-p1-faint'>({ungrouped.length})</span></span>
          </button>
          {isGm ? (
            <div className='mb-2 flex flex-col gap-1.5 px-2'>
              {folderDraft ? (
                <>
                  <input
                    autoFocus
                    aria-label='Folder name'
                    placeholder='Folder name'
                    className='w-full border-0 border-b border-p1-border bg-transparent px-0 py-1 text-xs text-p1-text outline-none placeholder:text-p1-faint focus:border-p1-accent'
                    value={folderDraft.name}
                    onChange={(event) => setFolderDraft({ ...folderDraft, name: event.target.value })}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter') addFolder();
                      if (event.key === 'Escape') setFolderDraft(null);
                    }}
                  />
                  <select
                    aria-label='Parent folder'
                    className='w-full appearance-none border-0 border-b border-p1-border bg-transparent px-0 py-1 text-xs text-p1-muted outline-none focus:border-p1-accent'
                    value={folderDraft.parentId}
                    onChange={(event) => setFolderDraft({ ...folderDraft, parentId: event.target.value })}
                  >
                    <option value=''>Top level</option>
                    {folderOptions(null, 0).map((folder) => (
                      <option key={folder.id} value={folder.id}>{folder.label}</option>
                    ))}
                  </select>
                  <span className='flex items-center gap-3'>
                    <button type='button' className='text-[10px] uppercase tracking-wide text-p1-accent hover:text-p1-text' onClick={addFolder}>
                      Save
                    </button>
                    <button type='button' className='text-[10px] uppercase tracking-wide text-p1-muted hover:text-p1-text' onClick={() => setFolderDraft(null)}>
                      Cancel
                    </button>
                  </span>
                </>
              ) : (
                <button type='button' className='self-start text-[10px] uppercase tracking-wide text-p1-muted hover:text-p1-accent' onClick={() => setFolderDraft({ name: '', parentId: openFolder?.id ?? '' })}>
                  New folder
                </button>
              )}
            </div>
          ) : null}
          <ul aria-label='Encounter folders'>
            {rootFolders.map((folder) => renderTreeFolder(folder, 0))}
          </ul>
          {folders.length === 0 ? <p className='px-2 py-4 text-xs text-p1-faint'>No folders.</p> : null}
        </aside>
        <div
          role='separator'
          aria-orientation='vertical'
          aria-label='Resize folders'
          aria-valuemin={FOLDER_PANE_MIN}
          aria-valuenow={folderPaneWidth > 0 ? Math.round(folderPaneWidth) : undefined}
          tabIndex={0}
          className='w-1 shrink-0 cursor-col-resize bg-p1-border hover:bg-p1-accent focus:bg-p1-accent'
          onMouseDown={startFolderResize}
          onKeyDown={(event) => {
            if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
            event.preventDefault();
            const section = splitRef.current;
            if (!section) return;
            const current = section.querySelector('aside')?.getBoundingClientRect().width ?? section.clientWidth / 3;
            const delta = event.key === 'ArrowRight' ? 16 : -16;
            setFolderPaneWidth(clampFolderPane(current + delta, section.clientWidth));
          }}
        />
        <div className='min-w-0 flex-1 overflow-x-hidden overflow-y-auto pl-2'>
          <table className='w-full table-fixed border-collapse text-xs'>
            <thead className='sticky top-0 border-b border-p1-border bg-p1-header/92 text-[10px] uppercase text-p1-faint'>
              <tr>
                <th className='px-2 py-1.5 text-left font-medium'>Encounter</th>
                {isGm ? (
                  <th className='w-10 px-1 py-1.5 text-center font-medium' title='Show encounters to players'>
                    <span className='inline-flex justify-center'>
                      <PlayerVisibleToggle
                        shown={allListedShown}
                        mixed={someListedShown && !allListedShown}
                        disabled={listedEncounters.length === 0}
                        name='all listed encounters'
                        onChange={(shown) => {
                          for (const encounter of listedEncounters) {
                            if (gmEncounterShownToPlayers(encounter) !== shown) onTogglePlayerVisible?.(encounter, shown);
                          }
                        }}
                      />
                    </span>
                  </th>
                ) : null}
                {isGm ? (
                  <th className='w-10 px-1 py-1.5 text-center font-medium' title='Mask combatants'>
                    <span className='inline-flex justify-center'>
                      <MaskCombatantsToggle
                        masked={allListedMasked}
                        mixed={someListedMasked && !allListedMasked}
                        disabled={listedEncounters.length === 0}
                        name='all listed encounters'
                        onChange={(masked) => {
                          for (const encounter of listedEncounters) {
                            if (encounterMasksCombatants(encounter) !== masked) onToggleMaskCombatants?.(encounter, masked);
                          }
                        }}
                      />
                    </span>
                  </th>
                ) : null}
                <th className='px-2 py-1.5 text-left font-medium'>Notes</th>
                <th className='w-8 px-1 py-1.5 text-center font-medium' title='Total combatants'>T</th>
                <th className='w-8 px-1 py-1.5 text-center font-medium' title='Allies'>A</th>
                <th className='w-8 px-1 py-1.5 text-center font-medium' title='Enemies'>E</th>
              </tr>
            </thead>
            <tbody>
              {listedEncounters.map((encounter) => renderEncounterRow(encounter, 0))}
              {listedEncounters.length === 0 ? (
                <tr>
                  <td colSpan={isGm ? 7 : 5} className='px-3 py-8 text-center text-sm text-p1-faint'>
                    {openFolder ? 'This folder is empty.' : 'No encounters.'}
                  </td>
                </tr>
              ) : null}
            </tbody>
          </table>
        </div>
      </section>
      {folderMenu ? (
        <FolderContextMenu
          x={folderMenu.x}
          y={folderMenu.y}
          name={folders.find((folder) => folder.id === folderMenu.id)?.name ?? 'Folder'}
          onClose={() => setFolderMenu(null)}
          onNew={() => {
            const parentId = folderMenu.id;
            const visible = openFolderId === parentId || ancestorIds(openFolderId).has(parentId);
            if (!visible) selectFolder(parentId);
            setFolderDraft({ name: '', parentId });
            setFolderMenu(null);
          }}
          onRename={() => {
            const folder = folders.find((item) => item.id === folderMenu.id);
            if (!folder) return;
            setRenamingFolderId(folder.id);
            setRenameDraft(folder.name);
            setFolderMenu(null);
          }}
          onUngroupAll={() => {
            ungroupAll(folderMenu.id);
            setFolderMenu(null);
          }}
          onDelete={() => {
            deleteFolder(folderMenu.id);
            setFolderMenu(null);
          }}
        />
      ) : null}
      {moveMenu ? (
        <FolderMoveMenu
          x={moveMenu.x}
          y={moveMenu.y}
          folders={folders}
          ids={moveMenu.ids}
          note={moveMenu.ids.length === 1 ? notes.find((note) => encounterNamesMatch(note.name, encounters.find((item) => item.id === moveMenu.ids[0])?.name)) ?? null : null}
          onClose={() => setMoveMenu(null)}
          onMove={(folderId) => {
            for (const id of moveMenu.ids) {
              const encounter = encounters.find((item) => item.id === id);
              if (encounter) onMoveEncounter?.(encounter, folderId);
            }
            setMoveMenu(null);
          }}
          onAddNote={isGm && onAddEncounterNote ? () => {
            const encounter = encounters.find((item) => item.id === moveMenu.ids[0]);
            setMoveMenu(null);
            if (encounter) onAddEncounterNote(encounter);
          } : undefined}
          onEditNote={isGm ? () => {
            const encounter = encounters.find((item) => item.id === moveMenu.ids[0]);
            const note = notes.find((item) => encounterNamesMatch(item.name, encounter?.name));
            setMoveMenu(null);
            if (note) navigate(`/phase1/campaign/${campaignId}/notes/${note.index}`);
          } : undefined}
          onDeleteNote={isGm && onDeleteNote ? () => {
            const encounter = encounters.find((item) => item.id === moveMenu.ids[0]);
            const note = notes.find((item) => encounterNamesMatch(item.name, encounter?.name));
            setMoveMenu(null);
            if (note) setPendingNoteDelete(note);
          } : undefined}
        />
      ) : null}
      {pendingNoteDelete ? (
        <ConfirmDialog
          title='Delete note'
          message={`Delete the note linked to "${encounterDisplayName(pendingNoteDelete.name)}"?`}
          confirmLabel='Delete'
          onCancel={() => setPendingNoteDelete(null)}
          onConfirm={() => {
            onDeleteNote?.(pendingNoteDelete.index);
            setPendingNoteDelete(null);
          }}
        />
      ) : null}
      {rosterHover && !rosterWindows.some((item) => item.encounterId === rosterHover.encounterId && item.kind === rosterHover.kind) && (
        <RosterPreview
          hover={rosterHover}
          encounter={encounters.find((item) => item.id === rosterHover.encounterId)}
          players={players}
          isGm={isGm}
          onEnter={() => { if (rosterTimer.current != null) window.clearTimeout(rosterTimer.current); }}
          onLeave={hideRosterHover}
          onLock={() => lockRoster(rosterHover.kind, encounters.find((item) => item.id === rosterHover.encounterId)!, rosterHover.x, rosterHover.y)}
          onOpenArt={(name, url) => setArtPreview({ name, url })}
        />
      )}
      {rosterWindows.map((item) => (
        <RosterLockWindow
          key={`${item.encounterId}-${item.kind}`}
          frame={item}
          encounter={encounters.find((entry) => entry.id === item.encounterId)}
          players={players}
          isGm={isGm}
          onFocus={() => setRosterWindows((current) => {
            const z = current.reduce((max, entry) => Math.max(max, entry.z), 50) + 1;
            return current.map((entry) => (entry.encounterId === item.encounterId && entry.kind === item.kind ? { ...entry, z } : entry));
          })}
          onClose={() => setRosterWindows((current) => current.filter((entry) => !(entry.encounterId === item.encounterId && entry.kind === item.kind)))}
          onMove={(x, y) => setRosterWindows((current) => current.map((entry) => (entry.encounterId === item.encounterId && entry.kind === item.kind ? { ...entry, x, y } : entry)))}
          onOpenArt={(name, url) => setArtPreview({ name, url })}
        />
      ))}
      {artPreview ? <RosterArtModal name={artPreview.name} url={artPreview.url} onClose={() => setArtPreview(null)} /> : null}
      {noteHover && !noteWindows.some((item) => item.index === noteHover.note.index && item.encounterId === noteHover.encounterId) && (
        <NotePreview hover={noteHover} campaignId={campaignId} onLock={() => lockNote(noteHover.note, encounters.find((item) => item.id === noteHover.encounterId)!, noteHover.x, noteHover.y)} onEnter={() => { if (hoverTimer.current != null) window.clearTimeout(hoverTimer.current); }} onLeave={hideNoteHover} />
      )}
      {noteWindows.map((item) => (
        <NoteLockWindow
          key={`${item.encounterId}-${item.index}`}
          campaignId={campaignId}
          frame={item}
          onFocus={() => setNoteWindows((current) => {
            const z = current.reduce((max, entry) => Math.max(max, entry.z), 40) + 1;
            return current.map((entry) => (entry.encounterId === item.encounterId && entry.index === item.index ? { ...entry, z } : entry));
          })}
          onClose={() => setNoteWindows((current) => current.filter((entry) => !(entry.encounterId === item.encounterId && entry.index === item.index)))}
          onMove={(x, y) => setNoteWindows((current) => current.map((entry) => (entry.encounterId === item.encounterId && entry.index === item.index ? { ...entry, x, y } : entry)))}
        />
      ))}
      {foundryUpdateOpen && foundryPartyUpdate && inParty ? (
        <FoundryPartyUpdateDialog
          accessToken={foundryPartyUpdate.accessToken}
          userId={foundryPartyUpdate.userId}
          campaignPlayers={players}
          inParty={inParty}
          onAddCampaignCharacterById={foundryPartyUpdate.onAddCampaignCharacterById}
          focusCharacterId={foundryFocusCharacterId}
          onClose={() => { setFoundryUpdateOpen(false); setFoundryFocusCharacterId(undefined); }}
          onDone={(message) => {
            onFoundryPartyUpdated?.(message);
          }}
        />
      ) : null}
      {foundrySyncCharacterId != null && foundryPartyUpdate ? (
        <FoundrySyncDiffDialog
          accessToken={foundryPartyUpdate.accessToken}
          characterId={foundrySyncCharacterId}
          onClose={() => setFoundrySyncCharacterId(undefined)}
          onDone={(message) => {
            onFoundryPartyUpdated?.(message);
          }}
        />
      ) : null}
      {partyMenu ? (
        <PartyStatMenu
          x={partyMenu.x}
          y={partyMenu.y}
          name={players.find((player) => player.id === partyMenu.id)?.name ?? 'Character'}
          canRest={canEditParty && !partyMenu.away}
          canReturn={canEditParty && partyMenu.away}
          canUpdateFromFoundry={Boolean(isGm && foundryPartyUpdate)}
          onClose={() => setPartyMenu(null)}
          onOpen={() => {
            const player = players.find((item) => item.id === partyMenu.id);
            if (player) openStatCard(player);
          }}
          onOpenSheet={() => {
            setPartyMenu(null);
            window.open(`/sheet/${partyMenu.id}`, '_blank', 'noopener,noreferrer');
          }}
          onRest={() => {
            const player = players.find((item) => item.id === partyMenu.id);
            setPartyMenu(null);
            if (player) onLeaveParty?.(player.id);
          }}
          onReturn={() => {
            const player = players.find((item) => item.id === partyMenu.id);
            setPartyMenu(null);
            if (player) onAddToParty?.(player.id);
          }}
          onUpdateFromFoundry={() => {
            const id = partyMenu.id;
            setPartyMenu(null);
            setFoundryFocusCharacterId(id);
            setFoundryUpdateOpen(true);
          }}
          onSyncFromFoundry={() => {
            const id = partyMenu.id;
            setPartyMenu(null);
            setFoundrySyncCharacterId(id);
          }}
        />
      ) : null}
      {windows.map((item) => (
        <PcStatWindow
          key={item.id}
          window={item}
          onFocus={() => setWindows((current) => {
            const z = current.reduce((max, entry) => Math.max(max, entry.z), 30) + 1;
            return current.map((entry) => (entry.id === item.id ? { ...entry, z } : entry));
          })}
          onClose={() => setWindows((current) => current.filter((entry) => entry.id !== item.id))}
          onMove={(x, y) => setWindows((current) => current.map((entry) => (entry.id === item.id ? { ...entry, x, y } : entry)))}
        />
      ))}
    </div>
  );
}

function PartyStatMenu({ x, y, name, canRest, canReturn, canUpdateFromFoundry, onClose, onOpen, onOpenSheet, onRest, onReturn, onUpdateFromFoundry, onSyncFromFoundry }: { x: number; y: number; name: string; canRest: boolean; canReturn: boolean; canUpdateFromFoundry?: boolean; onClose: () => void; onOpen: () => void; onOpenSheet: () => void; onRest: () => void; onReturn: () => void; onUpdateFromFoundry?: () => void; onSyncFromFoundry?: () => void }) {
  useEffect(() => {
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', closeOnEscape);
    return () => document.removeEventListener('keydown', closeOnEscape);
  }, [onClose]);
  const left = Math.min(x, window.innerWidth - 180);
  const extra = (canRest || canReturn ? 1 : 0) + (canUpdateFromFoundry ? 2 : 0);
  const top = Math.min(y, window.innerHeight - (72 + extra * 30));
  return createPortal(
    <>
      <div className='fixed inset-0 z-[109]' onMouseDown={onClose} onContextMenu={(event) => { event.preventDefault(); onClose(); }} />
      <div role='menu' aria-label={name} className='fixed z-[110] min-w-40 border border-p1-border bg-p1-surface py-1 text-xs text-p1-text shadow-2xl' style={{ left, top }}>
        <button type='button' role='menuitem' className='block w-full px-3 py-1.5 text-left hover:bg-p1-hover' onClick={onOpen}>Open stat card</button>
        <button type='button' role='menuitem' className='block w-full px-3 py-1.5 text-left hover:bg-p1-hover' onClick={onOpenSheet}>Open sheet</button>
        {canReturn ? <button type='button' role='menuitem' className='block w-full whitespace-nowrap px-3 py-1.5 text-left hover:bg-p1-hover' onClick={onReturn}>Get back in there</button> : null}
        {canRest ? <button type='button' role='menuitem' className='block w-full whitespace-nowrap px-3 py-1.5 text-left hover:bg-p1-hover' onClick={onRest}>Take a rest</button> : null}
        {canUpdateFromFoundry && onUpdateFromFoundry ? <button type='button' role='menuitem' className='block w-full whitespace-nowrap px-3 py-1.5 text-left hover:bg-p1-hover' onClick={onUpdateFromFoundry}>Update from Foundry</button> : null}
        {canUpdateFromFoundry && onSyncFromFoundry ? <button type='button' role='menuitem' className='block w-full whitespace-nowrap px-3 py-1.5 text-left hover:bg-p1-hover' onClick={onSyncFromFoundry}>Sync from Foundry</button> : null}
      </div>
    </>,
    document.body,
  );
}

export function Phase1PcStatWindow({ id, name, x, y, z, onFocus, onClose, onMove }: PcWindow & { onFocus: () => void; onClose: () => void; onMove: (x: number, y: number) => void }) {
  return <PcStatWindow window={{ id, name, x, y, z }} onFocus={onFocus} onClose={onClose} onMove={onMove} />;
}

export function Phase1CreatureStatWindow({ entity, name, x, y, z, onFocus, onClose, onMove }: {
  entity: LivingEntity;
  name: string;
  x: number;
  y: number;
  z: number;
  onFocus: () => void;
  onClose: () => void;
  onMove: (x: number, y: number) => void;
}) {
  const contentQuery = useQuery({
    queryKey: ['phase1-stat-block-content', 'creature', entity.id, entity.name, entity.hp_current ?? null],
    queryFn: () => getJsonV4Content(entity),
  });

  function startDrag(event: React.PointerEvent<HTMLElement>) {
    if ((event.target as HTMLElement).closest('button')) return;
    event.preventDefault();
    onFocus();
    const originX = x;
    const originY = y;
    const startX = event.clientX;
    const startY = event.clientY;
    const move = (ev: PointerEvent) => onMove(originX + ev.clientX - startX, originY + ev.clientY - startY);
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  }

  return createPortal(
    <div
      className='fixed flex max-h-[70vh] w-[min(920px,92vw)] flex-col border border-p1-border bg-p1-page text-p1-text shadow-2xl'
      style={{ left: x, top: y, zIndex: z }}
      onPointerDown={onFocus}
    >
      <header className='flex cursor-grab items-center justify-between gap-2 border-b border-p1-border bg-p1-header px-2 py-1' onPointerDown={startDrag}>
        <h2 className='truncate text-sm font-semibold'>{name}</h2>
        <button type='button' className='icon-button' title={`Close ${name}`} onClick={onClose}>
          <X size={14} />
        </button>
      </header>
      <div className='min-h-0 flex-1 overflow-auto p-2'>
        {contentQuery.isLoading ? <p className='text-xs italic text-p1-muted'>Loading…</p> : null}
        {!contentQuery.isLoading && !contentQuery.data ? <p className='text-xs italic text-p1-muted'>Failed to load creature stats</p> : null}
        {contentQuery.data ? <Phase1StatBlockCardsPacked entity={entity} data={contentQuery.data} /> : null}
      </div>
    </div>,
    document.body,
  );
}

function PcStatWindow({ window: frame, onFocus, onClose, onMove }: { window: PcWindow; onFocus: () => void; onClose: () => void; onMove: (x: number, y: number) => void }) {
  const session = useAuthSession();
  const query = useQuery({
    queryKey: ['phase1-stat-block', 'character', String(frame.id), session?.user.id ?? null],
    enabled: session !== undefined,
    retry: false,
    queryFn: (): Promise<LivingEntity | null> => loadPhase1SheetCharacter(frame.id, session?.user.id, session?.access_token),
  });
  const entity = query.data ?? null;
  const contentQuery = useQuery({
    queryKey: ['phase1-stat-block-content', entity?.id, 'character'],
    enabled: Boolean(entity),
    queryFn: () => getJsonV4Content(entity!),
  });

  function startDrag(event: React.PointerEvent<HTMLElement>) {
    if ((event.target as HTMLElement).closest('button')) return;
    event.preventDefault();
    onFocus();
    const originX = frame.x;
    const originY = frame.y;
    const startX = event.clientX;
    const startY = event.clientY;
    const move = (ev: PointerEvent) => onMove(originX + ev.clientX - startX, originY + ev.clientY - startY);
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  }

  return createPortal(
    <div
      className='fixed flex max-h-[70vh] w-[min(920px,92vw)] flex-col border border-p1-border bg-p1-page text-p1-text shadow-2xl'
      style={{ left: frame.x, top: frame.y, zIndex: frame.z }}
      onPointerDown={onFocus}
    >
      <header className='flex cursor-grab items-center justify-between gap-2 border-b border-p1-border bg-p1-header px-2 py-1' onPointerDown={startDrag}>
        <h2 className='truncate text-sm font-semibold'>{frame.name}</h2>
        <button type='button' className='icon-button' title={`Close ${frame.name}`} onClick={onClose}>
          <X size={14} />
        </button>
      </header>
      <div className='min-h-0 flex-1 overflow-auto p-2'>
        {query.isLoading || (entity && contentQuery.isLoading) ? <p className='text-xs italic text-p1-muted'>Loading…</p> : null}
        {!query.isLoading && !entity ? <p className='text-xs italic text-p1-muted'>Failed to find character #{frame.id}</p> : null}
        {entity && contentQuery.data ? <Phase1StatBlockCardsPacked entity={entity} data={contentQuery.data} /> : null}
      </div>
    </div>,
    document.body,
  );
}

function numericId(value: number | { id?: number } | null | undefined) {
  if (typeof value === 'number') return value;
  return value?.id;
}

function characterFor(combatant: Combatant, players: Character[]) {
  const id = numericId(combatant.character);
  return players.find((player) => player.id === id) ?? (combatant.data as Character | undefined);
}

function allyRows(encounter: Encounter | undefined, players: Character[]) {
  return (encounter?.combatants?.list ?? []).filter((combatant) => combatant.ally).map((combatant) => {
    const character = combatant.type === 'CHARACTER' ? characterFor(combatant, players) : undefined;
    return {
      id: combatant._id,
      name: character?.name ?? combatantDisplayName(combatant),
      ancestry: character?.details?.ancestry?.name ?? '—',
      background: character?.details?.background?.name ?? '—',
      className: character?.details?.class?.name ?? '—',
    };
  });
}

function referenceUrl(text: string | undefined) {
  if (!text) return undefined;
  const urls = [...text.matchAll(/https?:\/\/[^\s)\]>'"]+/gi)].map((match) => match[0].replace(/[.,;]+$/, ''));
  const stored = urls.find((url) => /demiplane\.com|aonprd\.com|pathfinder2e\.com|(?:^|\/\/)pf2e\.com/i.test(url));
  if (stored) return stored;
  for (const match of text.matchAll(/\]\(([^)\s]+)\)/g)) {
    const resolved = resolveAonHref(match[1]);
    if (resolved && /aonprd\.com/i.test(resolved)) return resolved;
  }
  return undefined;
}

function archivesSearchUrl(name: string) {
  const catalog = catalogCreatureName(name);
  if (!catalog) return undefined;
  return `https://2e.aonprd.com/Search.aspx?q=${encodeURIComponent(catalog)}`;
}

function storedImageUrl(text: string | undefined) {
  if (!text) return undefined;
  const markdown = text.match(/!\[[^\]]*]\((https?:\/\/[^)\s]+)\)/i)?.[1];
  if (markdown) return markdown;
  return text.match(/<img[^>]+src=["'](https?:\/\/[^"']+)["']/i)?.[1];
}

function enemySource(combatant: Combatant) {
  const creature = combatant.creature;
  const text = creature ? creatureStatBlockText(creature) : '';
  const hazardUrl = combatant.hazard?.meta_data && typeof combatant.hazard.meta_data === 'object'
    ? (combatant.hazard.meta_data as { source?: { url?: string } }).source?.url
    : undefined;
  const href = referenceUrl(text) ?? referenceUrl(hazardUrl) ?? archivesSearchUrl(combatantDisplayName(combatant));
  const imageUrl = creature?.details?.image_url
    ?? creature?.details?.background_image_url
    ?? combatant.data?.details?.image_url
    ?? combatant.data?.details?.background_image_url
    ?? storedImageUrl(text);
  return { href, imageUrl };
}

function enemyRows(encounter: Encounter | undefined, mask: boolean) {
  return (encounter?.combatants?.list ?? []).filter((combatant) => !combatant.ally && (!mask || isPlayerVisibleCombatant(combatant))).map((combatant) => {
    const name = combatantDisplayName(combatant);
    const source = enemySource(combatant);
    return {
      id: combatant._id,
      name: mask ? playerEnemyLabel(name) : name,
      artName: name,
      level: combatant.hazard?.level ?? combatant.creature?.level ?? combatant.data?.level,
      imageUrl: source.imageUrl,
      href: mask ? undefined : source.href,
    };
  });
}

/** Dev upload URLs point at Kong (:8000). The image tag has to use the Vite origin, same as campaign art. */
function rosterArtSrc(url: string): string {
  if (!import.meta.env.DEV || typeof window === 'undefined') return url;
  try {
    const parsed = new URL(url, window.location.origin);
    if (!parsed.pathname.startsWith('/storage/')) return url;
    const localHost = parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1' || parsed.hostname === '::1' || parsed.hostname === 'kong';
    if (parsed.protocol !== 'http:' || (!localHost && parsed.port !== '8000')) return url;
    return `${window.location.origin}${parsed.pathname}${parsed.search}`;
  } catch {
    return url;
  }
}

function RosterArt({ name, imageUrl, onOpen }: { name: string; imageUrl?: string; onOpen: (name: string, url: string) => void }) {
  const stored = parseIconValue(imageUrl?.trim() ?? '');
  const portrait = stored.type === 'image' ? stored.value.trim() : '';
  const art = useCreaturePortrait(name, portrait);
  const src = art.src;
  if (src) {
    return (
      <button
        type='button'
        className='block'
        title='View full image'
        aria-label={`View full image of ${name}`}
        onClick={(event) => {
          event.stopPropagation();
          const full = art.fullSrc || src;
          onOpen(name, full);
          void lookupMonsterArt(name, art.lookupSource || undefined, 'full', art.rejectedSrc).then((result) => {
            const next = rosterArtSrc(result?.fullSrc || '');
            if (next) onOpen(name, next);
          });
        }}
      >
        <img src={src} alt='' referrerPolicy='no-referrer' className='h-8 w-8 border border-p1-border bg-p1-inset object-contain' onError={art.onError} />
      </button>
    );
  }
  if (stored.type === 'icon' && stored.value) {
    return (
      <span className='grid h-8 w-8 place-items-center border border-p1-border bg-p1-inset' style={{ color: stored.color || undefined }}>
        <Icon name={stored.value} size={16} />
      </span>
    );
  }
  return <span className='grid h-8 w-8 place-items-center border border-p1-border bg-p1-inset text-p1-faint'>—</span>;
}

function RosterArtModal({ name, url, onClose }: { name: string; url: string; onClose: () => void }) {
  useEffect(() => {
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', closeOnEscape);
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', closeOnEscape);
      document.body.style.overflow = overflow;
    };
  }, [onClose]);

  return createPortal(
    <div
      className='fixed inset-0 z-[120] grid place-items-center bg-black/75 p-5 backdrop-blur-[2px]'
      role='presentation'
      onMouseDown={(event) => {
        event.stopPropagation();
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <section role='dialog' aria-modal='true' aria-label={name} className='flex max-h-[85vh] w-full max-w-[min(85vw,1100px)] flex-col overflow-hidden border border-p1-border bg-p1-surface p-4 shadow-2xl' onClick={(event) => event.stopPropagation()}>
        <h2 className='mb-3 shrink-0 truncate text-lg font-semibold'>{name}</h2>
        <img src={url} alt={`${name} art`} className='min-h-0 w-full max-h-[calc(85vh-7.5rem)] flex-1 object-contain' referrerPolicy='no-referrer' />
        <div className='mt-4 flex shrink-0 justify-end'>
          <button type='button' className='toolbar-button' onClick={onClose}>OK</button>
        </div>
      </section>
    </div>,
    document.body,
  );
}

function RosterTable({ kind, encounter, players, mask, onOpenArt }: { kind: RosterHover['kind']; encounter: Encounter | undefined; players: Character[]; mask: boolean; onOpenArt: (name: string, url: string) => void }) {
  const allies = kind === 'allies' ? allyRows(encounter, players) : [];
  const enemies = kind === 'enemies' ? enemyRows(encounter, mask) : [];
  return (
    <table className='w-full border-collapse text-xs'>
      <thead className='text-[10px] uppercase text-p1-faint'>
        <tr>
          {kind === 'allies' ? (
            <>
              <th className='px-2 py-1 text-left font-medium'>Name</th>
              <th className='px-2 py-1 text-left font-medium'>Ancestry</th>
              <th className='px-2 py-1 text-left font-medium'>Background</th>
              <th className='px-2 py-1 text-left font-medium'>Class</th>
            </>
          ) : (
            <>
              <th className='px-2 py-1 text-left font-medium'>Art</th>
              <th className='px-2 py-1 text-left font-medium'>Name</th>
              <th className='px-2 py-1 text-left font-medium'>Level</th>
            </>
          )}
        </tr>
      </thead>
      <tbody>
        {kind === 'allies' && allies.map((row) => (
          <tr key={row.id} className='border-t border-p1-border'>
            <td className='px-2 py-1 font-semibold'>{row.name}</td>
            <td className='px-2 py-1 text-p1-muted'>{row.ancestry}</td>
            <td className='px-2 py-1 text-p1-muted'>{row.background}</td>
            <td className='px-2 py-1 text-p1-muted'>{row.className}</td>
          </tr>
        ))}
        {kind === 'enemies' && enemies.map((row) => (
          <tr key={row.id} className='border-t border-p1-border'>
            <td className='px-2 py-1'><RosterArt name={row.artName} imageUrl={row.imageUrl} onOpen={onOpenArt} /></td>
            <td className='px-2 py-1 font-semibold'>
              {row.href ? (
                <a href={row.href} target='_blank' rel='noreferrer' className='text-p1-accent underline decoration-p1-accent/40 underline-offset-2 hover:decoration-p1-accent' onClick={(event) => event.stopPropagation()}>
                  {row.name}
                </a>
              ) : row.name}
            </td>
            <td className='px-2 py-1'>{row.level ?? '—'}</td>
          </tr>
        ))}
        {(kind === 'allies' ? allies : enemies).length === 0 ? (
          <tr>
            <td colSpan={kind === 'allies' ? 4 : 3} className='px-2 py-3 text-p1-faint'>None.</td>
          </tr>
        ) : null}
      </tbody>
    </table>
  );
}

function rosterMasksNames(encounter: Encounter | undefined, isGm: boolean) {
  if (isGm) return false;
  return encounter ? encounterMasksCombatants(encounter) : true;
}

function RosterPreview({ hover, encounter, players, isGm, onEnter, onLeave, onLock, onOpenArt }: { hover: RosterHover; encounter: Encounter | undefined; players: Character[]; isGm: boolean; onEnter: () => void; onLeave: () => void; onLock: () => void; onOpenArt: (name: string, url: string) => void }) {
  const left = Math.min(Math.max(8, hover.x), window.innerWidth - 420);
  const top = Math.min(hover.y, window.innerHeight - 240);
  return createPortal(
    <div
      className='fixed z-[80] max-h-72 w-[min(400px,92vw)] overflow-auto border border-p1-border bg-p1-page p-2 text-p1-text shadow-2xl'
      style={{ left, top }}
      onMouseEnter={onEnter}
      onMouseLeave={onLeave}
      onClick={(event) => { event.stopPropagation(); onLock(); }}
    >
      <RosterTable kind={hover.kind} encounter={encounter} players={players} mask={rosterMasksNames(encounter, isGm)} onOpenArt={onOpenArt} />
    </div>,
    document.body,
  );
}

function RosterLockWindow({ frame, encounter, players, isGm, onFocus, onClose, onMove, onOpenArt }: { frame: RosterWindow; encounter: Encounter | undefined; players: Character[]; isGm: boolean; onFocus: () => void; onClose: () => void; onMove: (x: number, y: number) => void; onOpenArt: (name: string, url: string) => void }) {
  function startDrag(event: React.PointerEvent<HTMLElement>) {
    if ((event.target as HTMLElement).closest('button, a')) return;
    event.preventDefault();
    onFocus();
    const originX = frame.x;
    const originY = frame.y;
    const startX = event.clientX;
    const startY = event.clientY;
    const move = (ev: PointerEvent) => onMove(originX + ev.clientX - startX, originY + ev.clientY - startY);
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  }

  return createPortal(
    <div
      className='fixed flex max-h-80 w-[min(400px,92vw)] flex-col border border-p1-border bg-p1-page text-p1-text shadow-2xl'
      style={{ left: frame.x, top: frame.y, zIndex: frame.z }}
      onPointerDown={onFocus}
    >
      <header className='flex cursor-grab items-center justify-between gap-2 border-b border-p1-border bg-p1-header px-2 py-1' onPointerDown={startDrag}>
        <h2 className='truncate text-xs font-semibold uppercase tracking-wide text-p1-faint'>{frame.kind}</h2>
        <button type='button' className='icon-button' title='Close' onClick={onClose}><X size={14} /></button>
      </header>
      <div className='min-h-0 flex-1 overflow-auto p-2'>
        <RosterTable kind={frame.kind} encounter={encounter} players={players} mask={rosterMasksNames(encounter, isGm)} onOpenArt={onOpenArt} />
      </div>
    </div>,
    document.body,
  );
}

function NoteChrome({ campaignId, name, shared, markdown, encounterId, encounterName }: { campaignId: number; name: string; shared?: boolean; markdown: string; encounterId: number; encounterName: string }) {
  return (
    <>
      <p className='text-[10px] font-semibold uppercase tracking-[0.14em] text-p1-faint'>Campaign notes</p>
      <h2 className='mt-1 truncate text-lg font-semibold'>{encounterDisplayName(name)}</h2>
      <p className='mt-1 text-xs text-p1-faint'>{shared ? 'Shared with party' : 'Visible to the GM only'}</p>
      <Link to={`/phase1/campaign/${campaignId}/encounters/${encounterId}`} className='mt-1 block truncate text-xs text-p1-accent hover:underline' onClick={(event) => event.stopPropagation()}>
        See encounter: {encounterDisplayName(encounterName)}
      </Link>
      <div className='mt-3 border-t border-p1-border pt-3'>
        {markdown ? <ProseMarkdown className='max-w-none'>{markdown}</ProseMarkdown> : <p className='text-sm italic text-p1-faint'>This note is empty.</p>}
      </div>
    </>
  );
}

function NotePreview({ hover, campaignId, onLock, onEnter, onLeave }: { hover: NoteHover; campaignId: number; onLock: () => void; onEnter: () => void; onLeave: () => void }) {
  const left = Math.min(hover.x, window.innerWidth - 440);
  const top = Math.min(hover.y, window.innerHeight - 280);
  return createPortal(
    <div
      className='fixed z-[80] max-h-80 w-[min(420px,92vw)] overflow-auto border border-p1-border bg-p1-page p-4 text-p1-text shadow-2xl'
      style={{ left, top }}
      onMouseEnter={onEnter}
      onMouseLeave={onLeave}
      onClick={(event) => { event.stopPropagation(); onLock(); }}
    >
      <NoteChrome campaignId={campaignId} name={hover.note.name} shared={hover.note.shared} markdown={hover.note.markdown} encounterId={hover.encounterId} encounterName={hover.encounterName} />
    </div>,
    document.body,
  );
}

function NoteLockWindow({ campaignId, frame, onFocus, onClose, onMove }: { campaignId: number; frame: NoteWindow; onFocus: () => void; onClose: () => void; onMove: (x: number, y: number) => void }) {
  function startDrag(event: React.PointerEvent<HTMLElement>) {
    if ((event.target as HTMLElement).closest('button, a')) return;
    event.preventDefault();
    onFocus();
    const originX = frame.x;
    const originY = frame.y;
    const startX = event.clientX;
    const startY = event.clientY;
    const move = (ev: PointerEvent) => onMove(originX + ev.clientX - startX, originY + ev.clientY - startY);
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  }

  return createPortal(
    <div
      className='fixed flex max-h-[70vh] w-[min(720px,92vw)] flex-col border border-p1-border bg-p1-page text-p1-text shadow-2xl'
      style={{ left: frame.x, top: frame.y, zIndex: frame.z }}
      onPointerDown={onFocus}
    >
      <header className='flex cursor-grab items-center justify-end border-b border-p1-border bg-p1-header px-2 py-1' onPointerDown={startDrag}>
        <button type='button' className='icon-button' title='Close note' onClick={onClose}><X size={14} /></button>
      </header>
      <div className='min-h-0 flex-1 overflow-auto px-5 py-4'>
        <NoteChrome campaignId={campaignId} name={frame.name} shared={frame.shared} markdown={frame.markdown} encounterId={frame.encounterId} encounterName={frame.encounterName} />
      </div>
    </div>,
    document.body,
  );
}
