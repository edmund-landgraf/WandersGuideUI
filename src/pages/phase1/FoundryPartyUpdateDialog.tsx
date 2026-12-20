import { phase1Request } from '@pages/phase1/phase1-api';
import {
  applyFoundryPlans,
  buildFoundryRowBundle,
  previewFoundryRowOutcome,
  readFoundryActorPlan,
  type FoundryRowBundle,
} from '@import/foundry/foundry-import-apply';
import { foundryChoiceSummary } from '@import/foundry/foundry-choices';
import { foundryIdentitySummary } from '@import/foundry/foundry-identity';
import { foundryLoadoutSummary } from '@import/foundry/foundry-loadout';
import { planPartyUpdateTargets, type PartyUpdateRowKind, type PartyUpdateTarget } from '@import/foundry/foundry-party-update-plan';
import {
  FoundryListRow,
  foundryRelayRead,
  foundryRelayUrl,
  generateFoundryConnectionCode,
  normalizeFoundryWorldAddress,
  readFoundryRelayLink,
  writeFoundryRelayLink,
} from '@import/foundry/single-pc';
import type { Character } from '@schemas/content';
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import {
  FOUNDRY_ORIGIN_CUSTOM,
  FOUNDRY_ORIGIN_PRESETS,
  type FoundryOriginPreset,
} from './foundry-connect-fields';

type Props = {
  accessToken: string | undefined;
  userId: string;
  campaignPlayers: Character[];
  inParty: (characterId: number) => boolean;
  onClose: () => void;
  onDone: (message: string) => void;
  onAddCampaignCharacterById?: (characterId: number) => Promise<unknown>;
  focusCharacterId?: number;
};

type ChecklistRow = {
  target: PartyUpdateTarget;
  bundle: FoundryRowBundle;
  preview: ReturnType<typeof previewFoundryRowOutcome>;
};

const KIND_LABEL: Record<PartyUpdateRowKind, string> = {
  update: 'Update',
  import: 'Import',
  'add-existing': 'Add',
};

export function FoundryPartyUpdateDialog({
  accessToken,
  userId,
  campaignPlayers,
  inParty,
  onClose,
  onDone,
  onAddCampaignCharacterById,
  focusCharacterId,
}: Props) {
  const stored = readFoundryRelayLink();
  const [originPreset, setOriginPreset] = useState<FoundryOriginPreset>(() => {
    const match = FOUNDRY_ORIGIN_PRESETS.find((preset) => preset.value === stored?.origin);
    return match ? match.value : stored?.origin ? FOUNDRY_ORIGIN_CUSTOM : FOUNDRY_ORIGIN_PRESETS[0].value;
  });
  const [customOrigin, setCustomOrigin] = useState(() => (
    stored?.origin && !FOUNDRY_ORIGIN_PRESETS.some((preset) => preset.value === stored.origin) ? stored.origin : ''
  ));
  const origin = originPreset === FOUNDRY_ORIGIN_CUSTOM ? customOrigin : originPreset;
  const [code, setCode] = useState(stored?.code ?? '');
  const [codeVisible, setCodeVisible] = useState(false);
  const [showConnect, setShowConnect] = useState(!stored);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [scanLabel, setScanLabel] = useState<string | null>(null);
  const [listRows, setListRows] = useState<FoundryListRow[]>([]);
  const [accountCharacters, setAccountCharacters] = useState<Character[]>(campaignPlayers);
  const [checklist, setChecklist] = useState<ChecklistRow[]>([]);
  const [checked, setChecked] = useState<Record<string, boolean>>({});
  const [addToCampaign, setAddToCampaign] = useState<Record<string, boolean>>({});

  const assetOrigin = useMemo(() => {
    try {
      return normalizeFoundryWorldAddress(origin);
    } catch {
      return origin.trim();
    }
  }, [origin]);

  const runScan = useCallback(async () => {
    const previousChecked = checked;
    const previousAdd = addToCampaign;
    setBusy(true);
    setError(null);
    setChecklist([]);
    setScanLabel(null);
    try {
      writeFoundryRelayLink(origin, code);
      const account = await phase1Request<Character[]>('find-character', { user_id: userId });
      setAccountCharacters(account ?? []);
      const listBody = await foundryRelayRead<{ characters?: FoundryListRow[] }>(foundryRelayUrl(), origin, code, 'list');
      const rows = (listBody.characters ?? []).filter((row) => row.id);
      setListRows(rows);
      const targets = planPartyUpdateTargets({
        listRows: rows,
        campaignPlayers,
        accountCharacters: account ?? [],
        inParty,
        signedInHost: import.meta.env.VITE_SUPABASE_URL,
      });
      if (!targets.length) {
        setShowConnect(false);
        return;
      }
      const next: ChecklistRow[] = [];
      let index = 0;
      for (const target of targets) {
        index += 1;
        setScanLabel(`Reading ${index} of ${targets.length}…`);
        const read = await readFoundryActorPlan(origin, code, target.listRow);
        const bundle = await buildFoundryRowBundle(read, account ?? [], assetOrigin);
        const preview = previewFoundryRowOutcome(account ?? [], bundle);
        next.push({ target, bundle, preview });
      }
      setChecklist(next);
      const initialChecked: Record<string, boolean> = {};
      const initialAdd: Record<string, boolean> = {};
      for (const row of next) {
        const id = row.bundle.plan.actorId;
        const canSelect = !row.preview.blocked && (
          row.preview.writable
          || row.target.kind === 'add-existing'
        );
        const focused = focusCharacterId == null
          || row.target.campaignCharacterId === focusCharacterId;
        initialChecked[id] = Object.hasOwn(previousChecked, id)
          ? previousChecked[id] && canSelect
          : canSelect && focused;
        if (row.target.kind === 'import' || row.target.kind === 'add-existing') {
          initialAdd[id] = Object.hasOwn(previousAdd, id) ? previousAdd[id] : true;
        }
      }
      setChecked(initialChecked);
      setAddToCampaign(initialAdd);
      setShowConnect(false);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'The Foundry world did not answer.');
    } finally {
      setBusy(false);
      setScanLabel(null);
    }
  }, [addToCampaign, assetOrigin, campaignPlayers, checked, code, focusCharacterId, inParty, origin, userId]);

  useEffect(() => {
    if (stored && !showConnect && checklist.length === 0 && !busy && !error) {
      void runScan();
    }
  }, []); // eslint-disable-line react-hooks/exhaustive-deps -- scan once on open when link is saved

  const selectedCount = checklist.filter((row) => checked[row.bundle.plan.actorId]).length;

  async function updateAll() {
    const selected = checklist.filter((row) => checked[row.bundle.plan.actorId]);
    if (!selected.length) return;
    setBusy(true);
    setError(null);
    const completed = new Set<string>();
    let created = 0;
    let updated = 0;
    let createdByActorId: Record<string, number> = {};
    try {
      const toApply = selected.filter((row) => row.preview.writable && !row.preview.blocked);
      const bundles = toApply.map((row) => row.bundle);
      if (bundles.length) {
        const result = await applyFoundryPlans({
          accessToken,
          characters: accountCharacters,
          bundles,
          assetOrigin,
          connectionCode: code,
        });
        created = result.created;
        updated = result.updated;
        createdByActorId = result.createdByActorId;
        for (const actorId of result.completedActorIds) completed.add(actorId);
      }

      if (onAddCampaignCharacterById) {
        for (const row of selected) {
          const actorId = row.bundle.plan.actorId;
          if (!addToCampaign[actorId]) continue;
          if (row.target.kind === 'import') {
            const id = createdByActorId[actorId];
            if (id != null) await onAddCampaignCharacterById(id);
          } else if (row.target.kind === 'add-existing' && row.target.campaignCharacterId != null) {
            await onAddCampaignCharacterById(row.target.campaignCharacterId);
          }
        }
      }

      onDone(`Updated ${updated}, imported ${created} from Foundry.`);
      onClose();
    } catch (cause) {
      const partial = cause instanceof Error
        ? (cause as Error & { partial?: { completedActorIds: string[]; created: number; updated: number } }).partial
        : undefined;
      if (partial) {
        for (const actorId of partial.completedActorIds) completed.add(actorId);
        created = partial.created;
        updated = partial.updated;
      }
      setError(cause instanceof Error ? cause.message : 'Update failed.');
      if (completed.size) {
        setChecklist((current) => current.filter((row) => !completed.has(row.bundle.plan.actorId)));
        onDone(`Partial update: imported ${created}, updated ${updated}. Retry for the rest.`);
      }
    } finally {
      setBusy(false);
    }
  }

  function toggleChecked(actorId: string, value: boolean) {
    setChecked((current) => ({ ...current, [actorId]: value }));
  }

  const grouped = useMemo(() => {
    const order: PartyUpdateRowKind[] = ['update', 'import', 'add-existing'];
    return order.map((kind) => ({
      kind,
      rows: checklist.filter((row) => row.target.kind === kind),
    })).filter((group) => group.rows.length > 0);
  }, [checklist]);

  return (
    <div className='fixed inset-0 z-[100] grid place-items-center bg-black/75 p-5' onMouseDown={(event) => { if (event.target === event.currentTarget && !busy) onClose(); }}>
      <section className='max-h-[85vh] w-full max-w-lg overflow-auto border border-p1-border bg-p1-surface p-5'>
        <h2 className='text-lg font-semibold'>Update from Foundry</h2>
        <p className='mt-2 text-sm text-p1-muted'>
          Sync active party characters from a connected Foundry world. Uses the same connection code as Import from Foundry and combat push.
        </p>
        {error ? <p className='mt-3 text-sm text-p1-danger-soft'>{error}</p> : null}
        {scanLabel ? <p className='mt-2 text-sm text-p1-muted'>{scanLabel}</p> : null}

        {showConnect ? (
          <>
            <label className='mt-4 block text-sm'>
              Foundry world address
              <select
                className='settings-input mt-1 h-9 w-full'
                value={originPreset}
                onChange={(event) => {
                  const next = event.target.value as FoundryOriginPreset;
                  setOriginPreset(next);
                  if (next !== FOUNDRY_ORIGIN_CUSTOM) setCustomOrigin('');
                }}
              >
                {FOUNDRY_ORIGIN_PRESETS.map((preset) => (
                  <option key={preset.value} value={preset.value}>{preset.label}</option>
                ))}
                <option value={FOUNDRY_ORIGIN_CUSTOM}>Other…</option>
              </select>
            </label>
            {originPreset === FOUNDRY_ORIGIN_CUSTOM ? (
              <label className='mt-2 block text-sm'>
                Custom world address
                <input className='settings-input mt-1 h-9 w-full' value={customOrigin} placeholder='https://your-foundry.example' onChange={(event) => setCustomOrigin(event.target.value)} />
              </label>
            ) : null}
            <label className='mt-3 block text-sm'>
              Connection code
              <span className='mt-1 flex gap-2'>
                <input className='settings-input h-9 min-w-0 flex-1' type={codeVisible ? 'text' : 'password'} value={code} autoComplete='off' onChange={(event) => setCode(event.target.value)} />
                <button type='button' className='toolbar-button h-9 w-9 shrink-0 px-0 text-sm font-semibold italic' title={codeVisible ? 'Hide connection code' : 'Show connection code'} aria-pressed={codeVisible} onClick={() => setCodeVisible((visible) => !visible)}>i</button>
              </span>
            </label>
            <button type='button' className='toolbar-button mt-2' onClick={() => { setCode(generateFoundryConnectionCode()); setCodeVisible(true); }}>Generate random number</button>
          </>
        ) : (
          <CategoryList
            grouped={grouped}
            checked={checked}
            addToCampaign={addToCampaign}
            onToggle={toggleChecked}
            onToggleAdd={(actorId, value) => setAddToCampaign((current) => ({ ...current, [actorId]: value }))}
            showAddOption={Boolean(onAddCampaignCharacterById)}
            empty={!busy && checklist.length === 0}
          />
        )}

        <div className='mt-4 flex flex-wrap justify-end gap-2'>
          <button type='button' className='toolbar-button' disabled={busy} onClick={onClose}>Cancel</button>
          {!showConnect ? (
            <>
              <button type='button' className='toolbar-button' disabled={busy} onClick={() => setShowConnect(true)}>Change connection</button>
              <button type='button' className='toolbar-button' disabled={busy} onClick={() => void runScan()}>Refresh</button>
              <button
                type='button'
                className='toolbar-button'
                disabled={busy || !selectedCount}
                onClick={() => void updateAll()}
              >
                Update all
              </button>
            </>
          ) : (
            <button type='button' className='toolbar-button' disabled={busy} onClick={() => void runScan()}>Connect</button>
          )}
        </div>
      </section>
    </div>
  );
}

function CategoryList({
  grouped,
  checked,
  addToCampaign,
  onToggle,
  onToggleAdd,
  showAddOption,
  empty,
}: {
  grouped: { kind: PartyUpdateRowKind; rows: ChecklistRow[] }[];
  checked: Record<string, boolean>;
  addToCampaign: Record<string, boolean>;
  onToggle: (actorId: string, value: boolean) => void;
  onToggleAdd: (actorId: string, value: boolean) => void;
  showAddOption: boolean;
  empty: boolean;
}) {
  if (empty) {
    return (
      <p className='mt-4 text-sm text-p1-muted'>
        No linked party characters. Use Import from Foundry from the character menu, or import PCs from Foundry below.
      </p>
    );
  }
  return (
    <div className='mt-4 space-y-4 text-sm'>
      {grouped.map((group) => (
        <FoundryChecklistSection key={group.kind} title={group.kind === 'update' ? 'Update party' : group.kind === 'import' ? 'Import from Foundry' : 'Add existing to campaign'}>
          {group.rows.map((row) => {
            const actorId = row.bundle.plan.actorId;
            const name = row.bundle.plan.name ?? row.target.listRow.name ?? 'Character';
            const disabled = row.preview.blocked || (!row.preview.writable && row.target.kind !== 'add-existing');
            return (
              <li key={actorId} className='border-b border-p1-border/60 py-2 last:border-0'>
                <label className={`flex items-start gap-2 ${disabled ? 'text-p1-faint' : ''}`}>
                  <input
                    type='checkbox'
                    className='mt-1'
                    checked={Boolean(checked[actorId])}
                    disabled={disabled}
                    onChange={(event) => onToggle(actorId, event.target.checked)}
                  />
                  <span className='min-w-0 flex-1'>
                    <span className='font-medium'>{name}</span>
                    <span className='ml-2 text-xs uppercase text-p1-faint'>{KIND_LABEL[row.target.kind]}</span>
                    {row.preview.reason ? <p className='mt-1 text-p1-danger-soft'>{row.preview.reason}</p> : null}
                    {!row.preview.blocked && row.preview.summaryLines.length ? (
                      <p className='mt-1 text-p1-muted'>{row.preview.summaryLines.join(', ')}</p>
                    ) : null}
                    <p className='mt-1 text-xs text-p1-muted'>{foundryIdentitySummary(row.bundle.identitySeed)}</p>
                    <p className='text-xs text-p1-muted'>{foundryLoadoutSummary(row.bundle.loadoutSeed)}</p>
                    <p className='text-xs text-p1-muted'>{foundryChoiceSummary(row.bundle.choiceSeed)}</p>
                    {showAddOption && (row.target.kind === 'import' || row.target.kind === 'add-existing') ? (
                      <label className='mt-2 flex items-center gap-2 text-xs'>
                        <input type='checkbox' checked={Boolean(addToCampaign[actorId])} onChange={(event) => onToggleAdd(actorId, event.target.checked)} />
                        Add to campaign after import
                      </label>
                    ) : null}
                  </span>
                </label>
              </li>
            );
          })}
        </FoundryChecklistSection>
      ))}
    </div>
  );
}

function FoundryChecklistSection({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section>
      <h3 className='text-xs font-semibold uppercase text-p1-faint'>{title}</h3>
      <ul className='mt-1'>{children}</ul>
    </section>
  );
}