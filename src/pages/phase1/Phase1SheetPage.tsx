import { CampaignSignIn } from '@auth/CampaignSignIn';
import { useAuthSession } from '@auth/useAuthSession';
import { confirmHealth, handleRest } from '@pages/character_sheet/entity-handler';
import { GUIDE_BLUE } from '@constants/data';
import { AlignLeft, ArrowLeft, ChevronDown, Download, ExternalLink, Flag, Hammer, HeartPulse, Maximize2, Menu, Minimize2, Pencil, Plus, RotateCcw, Star, Trash2, User, X } from 'lucide-react';
import type { Campaign, Character, Condition, Creature, Item } from '@schemas/content';
import type { VariableListStr } from '@schemas/variables';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { getVariable } from '@variables/variable-manager';
import { labelToVariable } from '@variables/variable-utils';
import exportToJSON from '@export/export-to-json';
import exportToPDF from '@export/export-to-pdf';
import { cloneDeep } from 'lodash-es';
import { noteContentsToMarkdown, ProseMarkdown } from './phase1-markdown';
import { PlateNotesEditor } from './phase1-plate-notes';
import { FamiliarAbilitiesPanel } from './phase1-familiar-abilities.tsx';
import { Phase1PortraitModal } from './phase1-portrait-modal';
import { persistPublicArtUrl } from '@upload/image-upload';
import { publicArtSrc } from '@utils/public-art-url';
import { Phase1ArtworkOverlay, Phase1ArtworkPreview, Phase1BackgroundModal } from './phase1-background-modal';
import { getAllBackgroundImages } from '@utils/background-images';
import { parseTempHpInput } from './phase1-change-log';
import { OLD_UI_ORIGIN } from './original-site';
import { Phase1CssThemeToggle } from './Phase1CssThemeToggle';
import { Phase1ThemeToggle } from './Phase1ThemeToggle';
import { PHASE1_SHEET_ART_TONE_EVENT, persistSheetArtTone, readStoredSheetArtTone, type Phase1SheetArtTone } from './phase1-theme';
import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ConfirmDialog } from './phase1-campaign-settings';
import { Link, useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { isPlayable } from '@utils/character';
import { loadPhase1SheetCharacter, phase1Request, sameUserId } from './phase1-api';
import {
  AbilitiesPanel,
  DetailsPanel,
  EmptyState,
  Eyebrow,
  HealthStatusPanel,
  InventoryPanel,
  SkillsActionsPanel,
  SpellsPanel,
  statsFor,
  type InventoryItemActions,
  type Phase1SpellActions,
  type PopulatedCombatant,
} from './phase1-entity-panels';
import { preparePhase1Entity, computePhase1BuilderChoiceCounts, type Phase1EntityCombatant } from './phase1-entity';
import { addCatalogItemToInventory, createInventoryEntry, deleteInventoryItem, mapInventory, moveInventoryItem } from './phase1-inventory';
import {
  addEntitySpellToList,
  applyEntityDivineFont,
  clearEntitySpellSlot,
  prepareEntitySpellSlot,
  removeEntitySpellFromList,
  setEntityFocusSpent,
  setEntityInnateSpent,
  setEntityPreparedEntrySpent,
  setEntitySpellCast,
  setEntitySpellRankSpent,
} from './phase1-spells';
import { addStaffChargesFromSlot, setStaffCharges, setStaffSpellCast, setWandSpellCast } from './phase1-item-spells';
import { calculateEntityStatus } from './phase1-stats';
import { Phase1BuilderWorkspace } from './Phase1BuilderPage';
import { SelectCompanionModal } from './phase1-creatures';

const SHEET_TABS = ['Skills', 'Inventory', 'Spells', 'Feats', 'Companions', 'Details', 'Notes', 'Extras'] as const;
type SheetTab = (typeof SHEET_TABS)[number];

function campaignArtFocusY(value?: number | string | null) {
  const parsed = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(parsed)) return 30;
  return Math.min(100, Math.max(0, parsed));
}

export function Phase1SheetPage() {
  const session = useAuthSession();
  const navigate = useNavigate();
  const location = useLocation();
  const { characterId: rawId } = useParams();
  const characterId = Number(rawId);
  const queryClient = useQueryClient();
  const [searchParams, setSearchParams] = useSearchParams();
  const requestedBuilder = searchParams.get('view') === 'builder';
  const [tab, setTab] = useState<SheetTab>('Skills');
  const [restOpen, setRestOpen] = useState(false);
  const [resting, setResting] = useState(false);
  const [portraitOpen, setPortraitOpen] = useState(false);
  const [backgroundOpen, setBackgroundOpen] = useState(false);
  const [artworkPreviewOpen, setArtworkPreviewOpen] = useState(false);
  const [artTone, setArtTone] = useState<Phase1SheetArtTone>(() => readStoredSheetArtTone());
  const [xpDraft, setXpDraft] = useState('');
  const saveTimer = useRef<number | null>(null);
  const characterKey = ['phase1-sheet', characterId, session?.user.id ?? null] as const;

  const characterQuery = useQuery({
    queryKey: characterKey,
    enabled: Number.isFinite(characterId) && session !== undefined,
    queryFn: () => loadPhase1SheetCharacter(characterId, session?.user.id, session?.access_token),
    retry: false,
  });
  const character = characterQuery.data ?? null;

  const campaignQuery = useQuery({
    queryKey: ['phase1-sheet-campaign', character?.campaign_id],
    enabled: Boolean(character?.campaign_id),
    queryFn: async () => firstRecord(await phase1Request<Campaign | Campaign[]>('find-campaign', { id: character!.campaign_id })),
  });

  const isOwner = Boolean(session && sameUserId(character?.user_id, session.user.id));
  const canEdit = Boolean(isOwner || (session && character && sameUserId(campaignQuery.data?.user_id, session.user.id)));
  const isAnonymousPublicView = Boolean(!session && character && (character.options?.is_public ?? true));
  const view = requestedBuilder && isOwner ? 'builder' : 'sheet';

  const combatant = useMemo(() => (character ? characterAsCombatant(character, canEdit) : null), [character, canEdit]);

  const statusQuery = useQuery({
    queryKey: ['phase1-sheet-status', characterId, JSON.stringify(character?.details?.conditions ?? []), character?.hp_current, character?.hp_temp],
    enabled: Boolean(combatant) && view === 'sheet',
    queryFn: () => calculateEntityStatus(combatant as Phase1EntityCombatant),
    staleTime: Number.POSITIVE_INFINITY,
  });

  const choiceCountsQuery = useQuery({
    queryKey: [
      'phase1-sheet-builder-choices',
      characterId,
      character?.level,
      JSON.stringify(character?.operation_data?.selections ?? {}),
      character?.details?.ancestry?.id,
      character?.details?.background?.id,
      character?.details?.class?.id,
      character?.details?.class_2?.id,
    ],
    enabled: Boolean(character) && isOwner && view === 'sheet',
    queryFn: () => computePhase1BuilderChoiceCounts(character!),
    staleTime: Number.POSITIVE_INFINITY,
  });

  const modesQuery = useQuery({
    queryKey: ['phase1-sheet-modes', characterId, JSON.stringify(character?.meta_data?.active_modes ?? [])],
    enabled: Boolean(combatant) && view === 'sheet',
    queryFn: async () => {
      const prepared = await preparePhase1Entity(combatant as Phase1EntityCombatant);
      const ids = getVariable<VariableListStr>(prepared.storeId, 'MODE_IDS')?.value ?? [];
      const active = getVariable<VariableListStr>(prepared.storeId, 'ACTIVE_MODES')?.value ?? [];
      const modes = prepared.content.abilityBlocks.filter((block) => block.type === 'mode' && ids.includes(String(block.id)));
      return { modes, active };
    },
    staleTime: Number.POSITIVE_INFINITY,
  });

  const saveCharacter = useMutation({
    mutationFn: (fields: Partial<Character> & { id: number }) => phase1Request('update-character', fields),
    onMutate: async (fields) => {
      await queryClient.cancelQueries({ queryKey: characterKey });
      const previous = queryClient.getQueryData<Character | null>(characterKey);
      queryClient.setQueryData<Character | null>(characterKey, (current) => (current ? { ...current, ...fields } : current));
      return { previous };
    },
    onError: (_error, _fields, context) => {
      if (context?.previous !== undefined) queryClient.setQueryData(characterKey, context.previous);
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: characterKey }),
  });

  function persist(next: Character) {
    queryClient.setQueryData(characterKey, next);
    if (saveTimer.current) window.clearTimeout(saveTimer.current);
    saveTimer.current = window.setTimeout(() => {
      saveCharacter.mutate({
        id: next.id,
        hp_current: next.hp_current,
        hp_temp: next.hp_temp,
        hero_points: next.hero_points,
        experience: next.experience,
        details: next.details,
        spells: next.spells,
        notes: next.notes,
        inventory: next.inventory,
        companions: next.companions,
        stamina_current: next.stamina_current,
        resolve_current: next.resolve_current,
        meta_data: next.meta_data,
        roll_history: next.roll_history,
        content_sources: next.content_sources,
      });
    }, 400);
  }

  function patchCharacter(updater: (current: Character) => Character) {
    if (!character || !canEdit) return;
    persist(updater(cloneDeep(character)));
  }

  useEffect(() => {
    setXpDraft(character ? String(character.experience ?? 0) : '');
  }, [character?.id, character?.experience]);

  useEffect(() => {
    if (character?.name) document.title = `${character.name} | ${view === 'builder' ? 'Builder' : 'Sheet'}`;
  }, [character?.name, view]);

  useEffect(() => {
    const sync = () => setArtTone(readStoredSheetArtTone());
    window.addEventListener(PHASE1_SHEET_ART_TONE_EVENT, sync);
    return () => window.removeEventListener(PHASE1_SHEET_ART_TONE_EVENT, sync);
  }, []);

  if (session === undefined) return <div className='grid min-h-screen place-items-center bg-p1-page text-sm text-p1-muted'>Loading session...</div>;
  if (!Number.isFinite(characterId)) return <SheetError title='Invalid sheet' body='This character id is not valid.' />;
  if (characterQuery.isPending || characterQuery.isLoading || (characterQuery.isFetching && !character)) {
    return <div className='grid min-h-screen place-items-center bg-p1-page text-sm text-p1-muted'>Loading character...</div>;
  }
  if (characterQuery.isError) {
    const message = characterQuery.error instanceof Error ? characterQuery.error.message : String(characterQuery.error);
    if (/unauthor|forbidden|401|private/i.test(message)) return <UnauthorizedSheet />;
    return <SheetError title='Could not load sheet' body={message} />;
  }
  if (!character || !combatant) {
    if (!session) return <CampaignSignIn />;
    return <UnauthorizedSheet />;
  }

  const maxHp = statusQuery.data?.maxHp ?? statsFor(character).maxHp ?? character.hp_current ?? 0;
  const identityParts = [
    character.details?.ancestry?.name ? { label: 'Ancestry', name: character.details.ancestry.name } : null,
    character.details?.background?.name ? { label: 'Background', name: character.details.background.name } : null,
    character.details?.class?.name ? { label: 'Class', name: character.details.class.name } : null,
    character.details?.class_2?.name ? { label: 'Second class', name: character.details.class_2.name } : null,
  ].filter((part): part is { label: string; name: string } => Boolean(part));
  const choiceCounts = choiceCountsQuery.data;
  const remainingChoices = choiceCounts ? Math.max(0, choiceCounts.max - choiceCounts.current) : 0;
  const showBuilderReminder =
    isOwner &&
    view === 'sheet' &&
    (remainingChoices > 0 || (choiceCountsQuery.isSuccess && !isPlayable(character)));
  const campaignArtUrl = publicArtSrc(campaignQuery.data?.meta_data?.image_url?.trim() ?? '');
  const campaignArtFocus = campaignArtFocusY(campaignQuery.data?.meta_data?.image_focus_y);
  const sheetArtUrl = campaignArtUrl || publicArtSrc(character.details?.background_image_url);

  function persistHp(raw: string) {
    patchCharacter((current) => (confirmHealth(raw, maxHp, current)?.entity as Character) ?? current);
  }
  function persistTempHp(raw: string) {
    patchCharacter((current) => ({ ...current, hp_temp: parseTempHpInput(raw) }));
  }
  function persistConditions(conditions: Condition[]) {
    patchCharacter((current) => ({ ...current, details: { ...current.details, conditions } }));
  }

  const spellActions: Phase1SpellActions | undefined = canEdit
    ? {
        setCast: async (entry, cast) => {
          const next = await setEntitySpellCast(combatant as Phase1EntityCombatant, entry, cast);
          patchCharacter(() => next as Character);
        },
        setRankSpent: async (section, rank, spent) => {
          if (!section.source) return;
          const next = await setEntitySpellRankSpent(combatant as Phase1EntityCombatant, section.source.name, rank, spent);
          patchCharacter(() => next as Character);
        },
        setPreparedSpent: async (entry, spent) => {
          const next = await setEntityPreparedEntrySpent(combatant as Phase1EntityCombatant, entry, spent);
          patchCharacter(() => next as Character);
        },
        setFocusSpent: async (section, spent) => {
          if (!section.focusPoints) return;
          const next = await setEntityFocusSpent(combatant as Phase1EntityCombatant, section.focusPoints.max, spent);
          patchCharacter(() => next as Character);
        },
        setInnateSpent: async (entry, castsCurrent) => {
          if (!entry.spell) return;
          const next = await setEntityInnateSpent(combatant as Phase1EntityCombatant, entry.spell.id, entry.rank, castsCurrent);
          patchCharacter(() => next as Character);
        },
        addToList: async (sourceName, spell, rank) => {
          const next = await addEntitySpellToList(combatant as Phase1EntityCombatant, sourceName, spell, rank);
          patchCharacter(() => next as Character);
        },
        removeFromList: async (sourceName, spellId, rank) => {
          const next = await removeEntitySpellFromList(combatant as Phase1EntityCombatant, sourceName, spellId, rank);
          patchCharacter(() => next as Character);
        },
        prepareSlot: async (sourceName, slotId, spell, rank) => {
          const next = await prepareEntitySpellSlot(combatant as Phase1EntityCombatant, sourceName, slotId, spell, rank);
          patchCharacter(() => next as Character);
        },
        applyDivineFont: async (sourceName, choice) => {
          const next = await applyEntityDivineFont(combatant as Phase1EntityCombatant, sourceName, choice);
          patchCharacter(() => next as Character);
        },
        clearSlot: async (slotId) => {
          const next = await clearEntitySpellSlot(combatant as Phase1EntityCombatant, slotId);
          patchCharacter(() => next as Character);
        },
        castStaff: async (entry, cast, option, slotRank) => {
          const next = await setStaffSpellCast(combatant as Phase1EntityCombatant, entry, cast, option, slotRank);
          patchCharacter(() => next as Character);
        },
        castWand: async (entry, cast, overcharge) => {
          const next = await setWandSpellCast(combatant as Phase1EntityCombatant, entry, cast, overcharge);
          patchCharacter(() => next as Character);
        },
        setItemCharges: async (itemId, current) => {
          const next = await setStaffCharges(combatant as Phase1EntityCombatant, itemId, current);
          patchCharacter(() => next as Character);
        },
        addStaffCharges: async (itemId, slotId) => {
          const next = await addStaffChargesFromSlot(combatant as Phase1EntityCombatant, itemId, slotId);
          patchCharacter(() => next as Character);
        },
      }
    : undefined;

  const itemActions: InventoryItemActions | undefined = canEdit
    ? {
        toggleEquipped: (item) => patchCharacter((current) => ({ ...current, inventory: mapInventory(current.inventory, item.key, (entry) => ({ ...entry, is_equipped: !entry.is_equipped })) })),
        toggleInvested: (item) => patchCharacter((current) => ({ ...current, inventory: mapInventory(current.inventory, item.key, (entry) => ({ ...entry, is_invested: !entry.is_invested })) })),
        setQuantity: (item, quantity) => patchCharacter((current) => ({
          ...current,
          inventory: mapInventory(current.inventory, item.key, (entry) => {
            const next = cloneDeep(entry);
            next.item.meta_data = { ...(next.item.meta_data ?? {}), quantity } as typeof entry.item.meta_data;
            return next;
          }),
        })),
        updateCoins: (coins) => patchCharacter((current) => {
          const inv = current.inventory ?? { coins: { cp: 0, sp: 0, gp: 0, pp: 0 }, items: [] };
          return { ...current, inventory: { ...inv, coins } };
        }),
        addItem: async (item: Item, type, coins) => {
          let added;
          try {
            added = (await addCatalogItemToInventory(undefined, item, type === 'FORMULA')).items[0];
          } catch {
            added = createInventoryEntry(item, type === 'FORMULA');
          }
          if (!added) added = createInventoryEntry(item, type === 'FORMULA');
          patchCharacter((current) => {
            const inv = current.inventory ?? { coins: { cp: 0, sp: 0, gp: 0, pp: 0 }, items: [] };
            return {
              ...current,
              inventory: {
                ...inv,
                coins: type === 'BUY' && coins ? coins : inv.coins,
                items: [...(inv.items ?? []), added].sort((a, b) => a.item.name.localeCompare(b.item.name)),
              },
            };
          });
        },
        deleteItem: (item) => patchCharacter((current) => ({ ...current, inventory: deleteInventoryItem(current.inventory, item.key) })),
        updateItem: (item, next) => patchCharacter((current) => ({
          ...current,
          inventory: mapInventory(current.inventory, item.key, (entry) => ({ ...entry, item: next })),
        })),
        moveItem: (item, containerKey) => patchCharacter((current) => ({ ...current, inventory: moveInventoryItem(current.inventory, item.key, containerKey) })),
      }
    : undefined;

  async function rest() {
    if (!character || !combatant || resting) return;
    setRestOpen(false);
    setResting(true);
    try {
      const prepared = await preparePhase1Entity(combatant as Phase1EntityCombatant);
      const next = handleRest(prepared.storeId, character);
      if (next) persist(next as Character);
    } finally {
      setResting(false);
    }
  }

  function toggleMode(name: string) {
    const key = labelToVariable(name);
    patchCharacter((current) => {
      const active = current.meta_data?.active_modes ?? [];
      const next = active.includes(key) ? active.filter((item) => item !== key) : [...active, key];
      return { ...current, meta_data: { ...current.meta_data, active_modes: next } };
    });
  }

  const identityCard = (
    <section className='relative z-30 flex flex-wrap items-start gap-2 border border-p1-border bg-p1-surface p-2'>
      <button
        type='button'
        className='grid h-10 w-10 shrink-0 place-items-center overflow-hidden border border-p1-border bg-p1-inset text-p1-faint hover:border-p1-accent/60 disabled:hover:border-p1-border'
        title={canEdit ? 'Change portrait' : character.details?.image_url ? character.name : undefined}
        disabled={!canEdit}
        onClick={() => {
          if (canEdit) setPortraitOpen(true);
        }}
      >
        {character.details?.image_url ? (
          <img src={publicArtSrc(character.details.image_url)} alt='' className='h-full w-full object-cover' />
        ) : (
          <User size={18} />
        )}
      </button>
      <div className='min-w-0 flex-1'>
        <div className='flex flex-wrap items-baseline gap-2'>
          <h1 className='truncate text-lg font-semibold leading-tight'>{character.name}</h1>
          <span className='text-xs text-p1-faint'>Level {character.level}</span>
          {isAnonymousPublicView && (
            <span className='border border-p1-border px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-p1-muted'>
              Read only
            </span>
          )}
        </div>
        <p className='truncate text-sm text-p1-muted'>
          {identityParts.length > 0
            ? identityParts.map((part, index) => (
                <span key={part.label}>
                  {index > 0 ? ' · ' : null}
                  <span title={part.label}>{part.name}</span>
                </span>
              ))
            : 'Ancestry, background, and class load with calculated details.'}
        </p>
      </div>
    </section>
  );

  const sheetActions = (
    <>
            {canEdit && <button type='button' className='toolbar-button toolbar-button-compact' disabled={resting} onClick={() => setRestOpen(true)}><RotateCcw size={13} /> {resting ? 'Resting…' : 'Rest'}</button>}
      <div className='toolbar-button toolbar-button-compact'>
        <Star size={13} />
        Hero
        {canEdit ? (
          <span className='flex items-center gap-0.5'>
            <button type='button' className='grid h-5 w-4 place-items-center text-p1-text' onClick={() => patchCharacter((current) => ({ ...current, hero_points: Math.max(0, (current.hero_points ?? 0) - 1) }))}>-</button>
            <strong className='min-w-[0.6rem] text-center'>{character.hero_points ?? 0}</strong>
            <button type='button' className='grid h-5 w-4 place-items-center text-p1-text' onClick={() => patchCharacter((current) => ({ ...current, hero_points: Math.min(3, (current.hero_points ?? 0) + 1) }))}>+</button>
          </span>
        ) : <strong>{character.hero_points ?? 0}</strong>}
      </div>
      {view === 'builder' ? (
        <button type='button' className='toolbar-button toolbar-button-compact' onClick={() => setSearchParams({}, { replace: true })} title='Character sheet'>
          <User size={13} /> Sheet
        </button>
      ) : isOwner ? (
        <button type='button' className='toolbar-button toolbar-button-compact' onClick={() => setSearchParams({ view: 'builder', step: 'builder' }, { replace: true })} title='Character builder'>
          <Hammer size={13} /> Builder
        </button>
      ) : null}
      <Phase1CharacterMenu
        character={character}
        canEdit={canEdit}
        xpDraft={xpDraft}
        onXpDraftChange={setXpDraft}
        onXpCommit={() => {
          const value = Number.parseInt(xpDraft, 10);
          if (Number.isFinite(value)) patchCharacter((current) => ({ ...current, experience: Math.max(0, value) }));
        }}
      />
      {showBuilderReminder && (
        <button
          type='button'
          className='toolbar-button toolbar-button-compact border-p1-accent/50 text-p1-accent-soft'
          onClick={() =>
            setSearchParams(
              remainingChoices > 0 ? { view: 'builder', step: 'builder' } : { view: 'builder' },
              { replace: true }
            )
          }
        >
          <Hammer size={13} />
          {remainingChoices > 0
            ? `${remainingChoices} ${remainingChoices === 1 ? 'choice' : 'choices'}`
            : 'Finish setup'}
        </button>
      )}
    </>
  );

  return (
    <div className={`relative flex h-dvh min-h-0 flex-col overflow-hidden bg-p1-page text-p1-text${sheetArtUrl ? ` p1-sheet-has-art p1-sheet-art-${artTone}` : ''}`}>
      {sheetArtUrl && (
        <div className='p1-sheet-art-layer' style={{ backgroundImage: `url(${sheetArtUrl})`, backgroundPosition: campaignArtUrl ? `center ${campaignArtFocus}%` : undefined }} aria-hidden>
          <div className='p1-sheet-art-veil' />
        </div>
      )}
      <header className='relative z-10 flex h-14 shrink-0 items-center gap-4 border-b border-p1-border bg-p1-header px-5'>
        <button type='button' className='icon-button' title='Back' onClick={() => (location.key === 'default' ? navigate('/phase1/characters') : navigate(-1))}><ArrowLeft size={16} /></button>
        <Link to='/phase1' className='font-semibold hover:underline'>Wanderer's Guide</Link>
        <span className='h-4 w-px bg-p1-hover' />
        <Link to='/phase1/characters' className='text-sm text-p1-muted hover:text-p1-text'>Characters</Link>
        <span className='text-p1-faint'>/</span>
        <span className='truncate text-sm text-p1-muted'>{view === 'builder' ? 'Character builder' : 'Character sheet'}</span>
        {(isAnonymousPublicView || (character && session && !canEdit)) && (
          <span className='shrink-0 border border-p1-border px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-p1-muted'>
            Read only
          </span>
        )}
        <div className='ml-auto flex items-center gap-2'>
          {saveCharacter.isPending && <span className='text-[11px] text-p1-faint'>Saving...</span>}
          <Phase1ThemeToggle />
          <Phase1CssThemeToggle />
        </div>
      </header>
      <main className={`relative z-10 mx-auto min-h-0 w-full flex-1 overflow-y-scroll px-4 py-3 pb-28 sm:pb-10 ${view === 'builder' ? 'max-w-6xl' : 'max-w-5xl'}`}>
        {view === 'builder' ? (
          <>
            <div className='mb-2 flex flex-nowrap items-center gap-2'>
              <div className='min-w-0 flex-1'>{identityCard}</div>
              <div className='flex shrink-0 flex-nowrap items-center gap-1'>{sheetActions}</div>
            </div>
            <Phase1BuilderWorkspace characterId={character.id} embedded seed={character} />
          </>
        ) : (
          <>
        {(modesQuery.data?.modes.length ?? 0) > 0 && (
          <section className='mb-2 border border-p1-border bg-p1-surface px-2 py-1.5'>
            <div className='flex flex-wrap items-center gap-2'>
              <h2 className='text-[10px] font-semibold uppercase text-p1-muted'>Modes</h2>
              {modesQuery.data!.modes.map((mode) => {
                const active = (character.meta_data?.active_modes ?? []).includes(labelToVariable(mode.name));
                return (
                  <button
                    key={mode.id}
                    type='button'
                    disabled={!canEdit}
                    className={`border px-2 py-1 text-xs ${active ? 'border-p1-accent bg-p1-accent/15 text-p1-accent-soft' : 'border-p1-border text-p1-muted'}`}
                    onClick={() => toggleMode(mode.name)}
                  >
                    {mode.name}
                  </button>
                );
              })}
            </div>
          </section>
        )}

        <HealthStatusPanel
          layout='sheet'
          identity={identityCard}
          actions={sheetActions}
          combatant={combatant}
          calculatedStatus={statusQuery.data ?? null}
          calculating={statusQuery.isLoading}
          onChangeConditions={canEdit ? persistConditions : undefined}
          onPersistHpCurrent={canEdit ? persistHp : undefined}
          onPersistTempHp={canEdit ? persistTempHp : undefined}
        />

        <div className='mt-2 grid grid-cols-4 border border-p1-border bg-p1-inset sm:grid-cols-8'>
          {SHEET_TABS.map((item) => (
            <button key={item} className={`border-b-2 px-2 py-1.5 text-[11px] ${tab === item ? 'border-p1-accent text-p1-accent-soft' : 'border-transparent text-p1-faint hover:text-p1-text'}`} onClick={() => setTab(item)}>{item}</button>
          ))}
        </div>
        <div className='border border-t-0 border-p1-border bg-p1-inset p-2'>
          {tab === 'Skills' && <SkillsActionsPanel combatant={combatant} />}
          {tab === 'Inventory' && (
            <InventoryPanel
              combatant={combatant}
              itemActions={itemActions}
              status={statusQuery.data ?? null}
              enabledBookIds={character.content_sources?.enabled ?? []}
              onEnabledBooksChange={canEdit ? (enabled) => patchCharacter((current) => ({
                ...current,
                content_sources: { ...current.content_sources, enabled },
              })) : undefined}
            />
          )}
          {tab === 'Spells' && <SpellsPanel combatant={combatant} spellActions={spellActions} />}
          {tab === 'Feats' && <AbilitiesPanel combatant={combatant} />}
          {tab === 'Companions' && (
            <>
              <FamiliarAbilitiesPanel
                character={character}
                canEdit={canEdit}
                onChange={(familiar_abilities) => patchCharacter((current) => ({
                  ...current,
                  meta_data: { ...(current.meta_data ?? {}), familiar_abilities },
                }))}
              />
              <CompanionsSection
                character={character}
                canEdit={canEdit}
                onChange={(companions) => patchCharacter((current) => ({ ...current, companions: { list: companions } }))}
              />
            </>
          )}
          {tab === 'Details' && <DetailsPanel combatant={combatant} />}
          {tab === 'Notes' && <CharacterNotesPanel notes={character.notes} canEdit={canEdit} onChange={(notes) => patchCharacter((current) => ({ ...current, notes }))} />}
          {tab === 'Extras' && <EmptyState>This miscellaneous section will be updated with more features in the future. You can expect to see support for vehicles, snares, and other extra rules.</EmptyState>}
        </div>
          </>
        )}
      </main>

      {portraitOpen && (
        <Phase1PortraitModal
          currentUrl={character.details?.image_url}
          onSelect={(url) => {
            void persistPublicArtUrl(url ?? '').then((stored) => {
              patchCharacter((current) => ({
                ...current,
                details: { ...current.details, image_url: stored || undefined },
              }));
            });
          }}
          onClose={() => setPortraitOpen(false)}
        />
      )}
      {backgroundOpen && (
        <Phase1BackgroundModal
          currentUrl={character.details?.background_image_url}
          onSelect={(url) => {
            void persistPublicArtUrl(url ?? '', 'backgrounds').then((stored) => {
              patchCharacter((current) => ({
                ...current,
                details: { ...current.details, background_image_url: stored || undefined },
              }));
            });
          }}
          onClose={() => setBackgroundOpen(false)}
        />
      )}
      {artworkPreviewOpen && sheetArtUrl && (
        <Phase1ArtworkPreview
          option={
            getAllBackgroundImages().find((image) => image.url === sheetArtUrl) ?? {
              name: campaignArtUrl ? (campaignQuery.data?.name ?? 'Campaign art') : 'Custom',
              url: sheetArtUrl,
            }
          }
          onBack={() => setArtworkPreviewOpen(false)}
        />
      )}
      <Phase1ArtworkOverlay
        url={sheetArtUrl}
        label={campaignArtUrl ? (campaignQuery.data?.name ?? 'Campaign art') : undefined}
        canEdit={canEdit && !campaignArtUrl}
        artTone={artTone}
        onArtTone={(tone) => {
          setArtTone(tone);
          persistSheetArtTone(tone);
        }}
        onPreview={() => setArtworkPreviewOpen(true)}
        onSelect={() => setBackgroundOpen(true)}
        onClear={() =>
          patchCharacter((current) => ({
            ...current,
            details: { ...current.details, background_image_url: undefined },
          }))
        }
      />
      {restOpen && (
        <div className='fixed inset-0 z-[100] grid place-items-center bg-black/75 p-5' onMouseDown={(event) => { if (event.target === event.currentTarget) setRestOpen(false); }}>
          <section className='w-full max-w-md border border-p1-border bg-p1-surface p-5'>
            <h2 className='text-lg font-semibold'>Rest?</h2>
            <p className='mt-2 text-sm leading-6 text-p1-muted'>You will regain some HP (Con. mod × level), reset spell slots and focus points, and you may recover from or improve certain conditions.</p>
            <div className='mt-4 flex justify-end gap-2'>
              <button type='button' className='toolbar-button' onClick={() => setRestOpen(false)}>Cancel</button>
              <button type='button' className='toolbar-button text-p1-accent-ink' disabled={resting} style={{ background: 'var(--p1-accent)', color: 'var(--p1-accent-ink)', borderColor: 'var(--p1-accent)' }} onClick={rest}><HeartPulse size={14} /> Rest</button>
            </div>
          </section>
        </div>
      )}
    </div>
  );
}

function CompanionsSection({ character, canEdit, onChange }: { character: Character; canEdit: boolean; onChange: (companions: Creature[]) => void }) {
  const [creating, setCreating] = useState(false);
  const companions = character.companions?.list ?? [];

  function addCompanion(creature: Creature) {
    onChange([...companions, cloneDeep(creature)]);
    setCreating(false);
  }

  return (
    <div className='space-y-4'>
      {canEdit && (
        <div className='flex justify-end'>
          <button type='button' className='toolbar-button' onClick={() => setCreating(true)}>
            <Plus size={14} /> Create companion
          </button>
        </div>
      )}
      {!companions.length && <EmptyState>No companions found, want to add one?</EmptyState>}
      {companions.map((companion, index) => {
        const combatant = creatureAsCombatant(companion, index, canEdit);
        return (
          <section key={combatant._id} className='border border-p1-border bg-p1-surface p-3'>
            <h3 className='mb-3 text-sm font-semibold'>{companion.name}</h3>
            <CompanionHealth companion={companion} combatant={combatant} canEdit={canEdit} onChange={(next) => onChange(companions.map((item, itemIndex) => (itemIndex === index ? next : item)))} />
          </section>
        );
      })}
      {creating && <SelectCompanionModal onSelect={addCompanion} onClose={() => setCreating(false)} />}
    </div>
  );
}

function CompanionHealth({ companion, combatant, canEdit, onChange }: { companion: Creature; combatant: PopulatedCombatant; canEdit: boolean; onChange: (companion: Creature) => void }) {
  const status = useQuery({
    queryKey: ['phase1-sheet-companion', combatant._id, companion.hp_current, JSON.stringify(companion.details?.conditions ?? [])],
    queryFn: () => calculateEntityStatus(combatant as Phase1EntityCombatant),
    staleTime: Number.POSITIVE_INFINITY,
  });
  const maxHp = status.data?.maxHp ?? statsFor(companion).maxHp ?? companion.hp_current ?? 0;
  return (
    <HealthStatusPanel
      combatant={{ ...combatant, data: companion }}
      calculatedStatus={status.data ?? null}
      calculating={status.isLoading}
      onChangeConditions={canEdit ? (conditions) => onChange({ ...companion, details: { ...companion.details, conditions } }) : undefined}
      onPersistHpCurrent={canEdit ? (raw) => onChange((confirmHealth(raw, maxHp, companion)?.entity as Creature) ?? companion) : undefined}
      onPersistTempHp={canEdit ? (raw) => onChange({ ...companion, hp_temp: parseTempHpInput(raw) }) : undefined}
    />
  );
}

function characterAsCombatant(character: Character, canEdit: boolean): PopulatedCombatant {
  return {
    _id: `sheet-${character.id}`,
    type: 'CHARACTER',
    ally: true,
    character: character.id,
    data: character,
    access: { can_edit: canEdit, details_revealed: true },
  };
}

function creatureAsCombatant(creature: Creature, index: number, canEdit: boolean): PopulatedCombatant {
  return {
    _id: `sheet-companion-${index}-${creature.id}`,
    type: 'CREATURE',
    ally: true,
    creature,
    data: creature,
    access: { can_edit: canEdit, details_revealed: true },
  };
}

function isGmNotesPage(name?: string) {
  return (name ?? '').trim().toLowerCase() === 'gm notes';
}

function nextNotePageName(pages: Array<{ name: string }>) {
  const names = new Set(pages.map((page) => page.name.trim().toLowerCase()));
  if (!names.has('notes')) return 'Notes';
  let n = 2;
  while (names.has(`notes ${n}`)) n += 1;
  return `Notes ${n}`;
}

function CharacterNotesPanel({ notes, canEdit, onChange }: { notes: Character['notes']; canEdit: boolean; onChange: (notes: Character['notes']) => void }) {
  const pages = (notes?.pages ?? []).filter((page) => !isGmNotesPage(page.name));
  const [pageIndex, setPageIndex] = useState(0);
  const [fullscreen, setFullscreen] = useState(false);
  const [menu, setMenu] = useState<{ x: number; y: number; index: number } | null>(null);
  const [renameIndex, setRenameIndex] = useState<number | null>(null);
  const [renameDraft, setRenameDraft] = useState('');
  const [deleteIndex, setDeleteIndex] = useState<number | null>(null);
  const [dragFrom, setDragFrom] = useState<number | null>(null);
  const [dragOver, setDragOver] = useState<number | null>(null);
  const dragFromRef = useRef<number | null>(null);
  const safeIndex = Math.min(pageIndex, Math.max(pages.length - 1, 0));
  const active = pages[safeIndex];
  const saved = active ? noteContentsToMarkdown(active.contents) : '';

  useEffect(() => {
    if (pageIndex > pages.length - 1) setPageIndex(Math.max(pages.length - 1, 0));
  }, [pageIndex, pages.length]);

  useEffect(() => {
    if (!fullscreen) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setFullscreen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [fullscreen]);

  function patchPages(nextPages: NonNullable<Character['notes']>['pages']) {
    onChange({ pages: nextPages });
  }

  function realIndexFor(pageIndexInList: number) {
    const page = pages[pageIndexInList];
    return (notes?.pages ?? []).findIndex((item) => item === page);
  }

  function saveDraft(text: string) {
    if (!active) {
      onChange(toCharacterNotes(text, notes));
      return;
    }
    const all = notes?.pages ?? [];
    const realIndex = all.findIndex((page) => page === active);
    const nextPages = realIndex < 0
      ? [...all, { name: active.name, icon: active.icon, color: active.color, contents: text }]
      : all.map((page, index) => (index === realIndex ? { ...page, contents: text } : page));
    patchPages(nextPages);
  }

  function addPage() {
    const all = notes?.pages ?? [];
    const page = {
      name: nextNotePageName(pages),
      icon: 'notebook',
      color: GUIDE_BLUE,
      contents: '',
    };
    patchPages([...all, page]);
    setPageIndex(pages.length);
  }

  function renamePage(index: number, name: string) {
    const trimmed = name.trim();
    if (!trimmed || isGmNotesPage(trimmed)) return;
    const realIndex = realIndexFor(index);
    if (realIndex < 0) return;
    patchPages((notes?.pages ?? []).map((page, itemIndex) => (itemIndex === realIndex ? { ...page, name: trimmed } : page)));
  }

  function deletePage(index: number) {
    const realIndex = realIndexFor(index);
    if (realIndex < 0) return;
    patchPages((notes?.pages ?? []).filter((_, itemIndex) => itemIndex !== realIndex));
    setPageIndex(Math.max(0, index - 1));
  }

  function reorderPages(fromVisible: number, toVisible: number) {
    if (fromVisible === toVisible) return;
    const all = [...(notes?.pages ?? [])];
    const fromReal = realIndexFor(fromVisible);
    const toReal = realIndexFor(toVisible);
    if (fromReal < 0 || toReal < 0) return;
    const [moved] = all.splice(fromReal, 1);
    all.splice(toReal, 0, moved);
    patchPages(all);
    setPageIndex(toVisible);
  }

  if (!pages.length && !canEdit) return <EmptyState>No notes yet.</EmptyState>;

  const editor = canEdit ? (
    <PlateNotesEditor key={String(safeIndex)} markdown={saved} onMarkdownChange={saveDraft} />
  ) : saved ? (
    <div className='min-h-0 flex-1 overflow-y-auto border border-p1-border bg-p1-surface p-4'>
      <ProseMarkdown>{saved}</ProseMarkdown>
    </div>
  ) : (
    <EmptyState>No notes yet.</EmptyState>
  );

  const chrome = (
    <div className={`flex min-h-0 flex-1 flex-col gap-3 ${fullscreen ? 'h-full' : 'h-[calc(100dvh-16rem)]'}`}>
      <div className='flex items-center gap-2'>
        <div className='flex min-w-0 flex-1 overflow-x-auto border-b border-p1-border'>
          {pages.map((page, index) => {
            const label = page.name || `Page ${index + 1}`;
            const activeTab = safeIndex === index;
            return (
              <button
                key={`${page.name}-${index}`}
                type='button'
                draggable={canEdit}
                title={canEdit ? 'Drag to reorder' : undefined}
                className={`shrink-0 border-b-2 px-2 py-2 text-xs ${canEdit ? 'cursor-grab active:cursor-grabbing' : ''} ${activeTab ? 'border-p1-accent bg-p1-hover text-p1-text' : 'border-transparent text-p1-muted hover:text-p1-text'} ${dragOver === index && dragFrom !== index ? 'bg-p1-accent/15' : ''}`}
                onClick={() => setPageIndex(index)}
                onContextMenu={canEdit ? (event) => {
                  event.preventDefault();
                  setPageIndex(index);
                  setMenu({ x: event.clientX, y: event.clientY, index });
                } : undefined}
                onDragStart={canEdit ? (event) => {
                  event.dataTransfer.setData('text/plain', String(index));
                  event.dataTransfer.effectAllowed = 'move';
                  dragFromRef.current = index;
                  setDragFrom(index);
                } : undefined}
                onDragEnd={canEdit ? () => {
                  dragFromRef.current = null;
                  setDragFrom(null);
                  setDragOver(null);
                } : undefined}
                onDragOver={canEdit ? (event) => {
                  if (dragFromRef.current == null) return;
                  event.preventDefault();
                  event.dataTransfer.dropEffect = 'move';
                  setDragOver(index);
                } : undefined}
                onDrop={canEdit ? (event) => {
                  event.preventDefault();
                  const from = dragFromRef.current;
                  dragFromRef.current = null;
                  setDragFrom(null);
                  setDragOver(null);
                  if (from != null) reorderPages(from, index);
                } : undefined}
              >
                {label}
              </button>
            );
          })}
          {canEdit && (
            <button type='button' className='shrink-0 px-2 py-2 text-xs text-p1-muted hover:text-p1-text' onClick={addPage}>
              New page
            </button>
          )}
        </div>
        {canEdit && (
          <button
            type='button'
            aria-label={fullscreen ? 'Exit full screen' : 'Full screen'}
            className='grid h-8 w-8 shrink-0 place-items-center text-p1-muted hover:bg-p1-hover hover:text-p1-text'
            onClick={() => setFullscreen((open) => !open)}
          >
            {fullscreen ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
          </button>
        )}
      </div>
      {editor}
    </div>
  );

  const dialogs = (
    <>
      {menu && (
        <NotePageMenu
          x={menu.x}
          y={menu.y}
          onClose={() => setMenu(null)}
          onRename={() => {
            const page = pages[menu.index];
            setRenameDraft(page?.name ?? '');
            setRenameIndex(menu.index);
            setMenu(null);
          }}
          onDelete={() => {
            setDeleteIndex(menu.index);
            setMenu(null);
          }}
        />
      )}
      {renameIndex != null && (
        <RenameNoteDialog
          value={renameDraft}
          onChange={setRenameDraft}
          onCancel={() => setRenameIndex(null)}
          onSave={() => {
            renamePage(renameIndex, renameDraft);
            setRenameIndex(null);
          }}
        />
      )}
      {deleteIndex != null && (
        <ConfirmDialog
          title='Delete note'
          message={`Delete “${pages[deleteIndex]?.name || 'this page'}”? This cannot be undone.`}
          confirmLabel='Delete'
          onCancel={() => setDeleteIndex(null)}
          onConfirm={() => {
            deletePage(deleteIndex);
            setDeleteIndex(null);
          }}
        />
      )}
    </>
  );

  if (fullscreen) {
    return (
      <>
        {createPortal(
          <div className='fixed inset-0 z-[100] flex flex-col bg-p1-page p-4'>
            {chrome}
          </div>,
          document.body
        )}
        {dialogs}
      </>
    );
  }

  return (
    <>
      {chrome}
      {dialogs}
    </>
  );
}

function NotePageMenu({ x, y, onClose, onRename, onDelete }: { x: number; y: number; onClose: () => void; onRename: () => void; onDelete: () => void }) {
  const left = Math.min(x, window.innerWidth - 180);
  const top = Math.min(y, window.innerHeight - 96);
  return createPortal(
    <>
      <div className='fixed inset-0 z-[109]' onPointerDown={onClose} />
      <div role='menu' className='fixed z-[110] min-w-40 border border-p1-border bg-p1-surface py-1 shadow-2xl' style={{ left, top }} onPointerDown={(event) => event.stopPropagation()}>
        <button type='button' role='menuitem' className='flex w-full items-center gap-2 px-3 py-2 text-left text-sm text-p1-text hover:bg-p1-hover' onClick={onRename}>
          <Pencil size={14} /> Rename
        </button>
        <button type='button' role='menuitem' className='flex w-full items-center gap-2 px-3 py-2 text-left text-sm text-p1-danger-soft hover:bg-p1-hover' onClick={onDelete}>
          <Trash2 size={14} /> Delete note
        </button>
      </div>
    </>,
    document.body
  );
}

function RenameNoteDialog({ value, onChange, onCancel, onSave }: { value: string; onChange: (value: string) => void; onCancel: () => void; onSave: () => void }) {
  return createPortal(
    <div className='fixed inset-0 z-[120] grid place-items-center bg-black/75 p-5' onMouseDown={(event) => { if (event.target === event.currentTarget) onCancel(); }}>
      <section className='w-full max-w-sm border border-p1-border bg-p1-surface p-5'>
        <h2 className='text-lg font-semibold'>Rename</h2>
        <input
          autoFocus
          className='mt-3 h-9 w-full border border-p1-border bg-p1-inset px-3 text-sm text-p1-text outline-none focus:border-p1-accent/60'
          value={value}
          onChange={(event) => onChange(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter') onSave();
            if (event.key === 'Escape') onCancel();
          }}
        />
        <div className='mt-4 flex justify-end gap-2'>
          <button type='button' className='toolbar-button' onClick={onCancel}>Cancel</button>
          <button type='button' className='toolbar-button text-p1-accent-ink' style={{ background: 'var(--p1-accent)', color: 'var(--p1-accent-ink)', borderColor: 'var(--p1-accent)' }} onClick={onSave}>Save</button>
        </div>
      </section>
    </div>,
    document.body
  );
}

function toCharacterNotes(text: string, notes: Character['notes']): Character['notes'] {
  const pages = notes?.pages ?? [];
  const index = pages.findIndex((page) => !isGmNotesPage(page.name));
  const page = {
    name: 'Notes',
    icon: 'notebook',
    color: GUIDE_BLUE,
    contents: text,
  };
  if (index < 0) return { pages: [page, ...pages] };
  return { pages: pages.map((item, itemIndex) => (itemIndex === index ? { ...item, contents: text } : item)) };
}

const characterMenuItemClass = 'flex w-full items-center gap-2 px-3 py-2 text-left text-sm text-p1-text hover:bg-p1-hover';

function Phase1CharacterMenu({
  character,
  canEdit,
  xpDraft,
  onXpDraftChange,
  onXpCommit,
}: {
  character: Character;
  canEdit: boolean;
  xpDraft: string;
  onXpDraftChange: (value: string) => void;
  onXpCommit: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [exporting, setExporting] = useState<'pdf' | 'json' | null>(null);
  const [menuBox, setMenuBox] = useState<{ top: number; right: number } | null>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    const place = () => {
      const rect = buttonRef.current?.getBoundingClientRect();
      if (!rect) return;
      setMenuBox({ top: rect.bottom + 4, right: Math.max(8, window.innerWidth - rect.right) });
    };
    place();
    const close = (event: MouseEvent) => {
      const target = event.target as Node;
      if (menuRef.current?.contains(target) || buttonRef.current?.contains(target)) return;
      setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', onKey);
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    return () => {
      document.removeEventListener('mousedown', close);
      document.removeEventListener('keydown', onKey);
      window.removeEventListener('resize', place);
      window.removeEventListener('scroll', place, true);
    };
  }, [open]);

  async function run(kind: 'pdf' | 'json') {
    setOpen(false);
    setExporting(kind);
    try {
      if (kind === 'pdf') await exportToPDF(character);
      else await exportToJSON(character);
    } finally {
      setExporting(null);
    }
  }

  const label = exporting === 'pdf' ? 'Exporting PDF…' : exporting === 'json' ? 'Exporting JSON…' : 'Character';

  return (
    <div className='relative'>
      <button
        ref={buttonRef}
        type='button'
        className='toolbar-button toolbar-button-compact'
        disabled={Boolean(exporting)}
        aria-haspopup='menu'
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
      >
        <Menu size={13} /> {label} <ChevronDown size={13} />
      </button>
      {open && menuBox && createPortal(
        <div ref={menuRef} role='menu' className='fixed z-[80] min-w-56 border border-p1-border bg-p1-surface py-1 shadow-2xl' style={{ top: menuBox.top, right: menuBox.right }}>
          {character.campaign_id ? (
            <Link role='menuitem' className={characterMenuItemClass} to={`/phase1/campaign/${character.campaign_id}`} onClick={() => setOpen(false)}>
              <Flag size={14} /> Campaign
            </Link>
          ) : null}
          <button type='button' role='menuitem' className={characterMenuItemClass} onClick={() => void run('pdf')}>
            <Download size={14} /> Export PDF
          </button>
          <button type='button' role='menuitem' className={characterMenuItemClass} onClick={() => void run('json')}>
            <Download size={14} /> Export JSON
          </button>
          <a
            role='menuitem'
            className={characterMenuItemClass}
            href={`/stat-block/character/${character.id}`}
            target='_blank'
            rel='noreferrer'
            onClick={() => setOpen(false)}
          >
            <AlignLeft size={14} /> Open Stat Block
          </a>
          <a
            role='menuitem'
            className={characterMenuItemClass}
            href={`${OLD_UI_ORIGIN}/sheet/${character.id}`}
            target='_blank'
            rel='noreferrer'
            onClick={() => setOpen(false)}
          >
            <ExternalLink size={14} /> Open classic UI
          </a>
          <div className='mx-2 my-1 border-t border-p1-border' />
          <label className='flex items-center gap-2 px-3 py-2 text-sm text-p1-muted'>
            XP
            <input
              className='ml-auto w-16 bg-transparent text-right text-p1-text outline-none'
              value={xpDraft}
              disabled={!canEdit}
              onChange={(event) => onXpDraftChange(event.target.value)}
              onBlur={onXpCommit}
              onKeyDown={(event) => {
                if (event.key === 'Enter') (event.target as HTMLInputElement).blur();
              }}
            />
          </label>
        </div>,
        document.body,
      )}
    </div>
  );
}

function firstRecord<T>(value: T | T[] | null | undefined): T | null {
  if (Array.isArray(value)) return value[0] ?? null;
  return value ?? null;
}

function UnauthorizedSheet() {
  return (
    <SheetError
      code='401'
      title='Private character'
      body='This character sheet is private. To view it, the sheet must be public, you must own the character, or you must own a campaign the character is in.'
    />
  );
}

function SheetError({ code = 'Error', title, body }: { code?: string; title: string; body: string }) {
  return (
    <div className='grid min-h-screen place-items-center bg-p1-page p-6 text-p1-text'>
      <div className='max-w-lg border border-p1-border bg-p1-surface p-6 text-center'>
        <Eyebrow>{code}</Eyebrow>
        <h1 className='mt-2 text-xl font-semibold'>{title}</h1>
        <p className='mt-3 text-sm leading-6 text-p1-muted'>{body}</p>
        <Link to='/phase1/characters' className='mt-5 inline-block text-sm text-p1-accent hover:underline'>Back to characters</Link>
      </div>
    </div>
  );
}
