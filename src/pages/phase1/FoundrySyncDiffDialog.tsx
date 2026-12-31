import { phase1Request } from '@pages/phase1/phase1-api';
import { applyFoundrySyncRow } from '@import/foundry/foundry-sync-apply';
import { buildFoundrySyncDiff, SYNC_TABS, type SyncDiffRow, type SyncFoundryApply, type SyncTab } from '@import/foundry/foundry-sync-diff';
import { loadWgSyncSheet } from '@import/foundry/foundry-sync-sheet';
import {
  buildFoundryRowBundle,
  readFoundryActorPlan,
} from '@import/foundry/foundry-import-apply';
import { loadFoundryReverseCatalog, resetFoundryReverseCache, type FoundryReverseCatalog } from '@import/foundry/foundry-reverse';
import {
  FoundryListRow,
  foundryRelayApply,
  foundryRelayRead,
  foundryRelayUrl,
  generateFoundryConnectionCode,
  normalizeFoundryWorldAddress,
  readFoundryRelayLink,
  writeFoundryRelayLink,
} from '@import/foundry/single-pc';
import type { Character } from '@schemas/content';
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  FOUNDRY_ORIGIN_CUSTOM,
  FOUNDRY_ORIGIN_PRESETS,
  type FoundryOriginPreset,
} from './foundry-connect-fields';

type Props = {
  accessToken: string | undefined;
  characterId: number;
  onClose: () => void;
  onDone: (message: string) => void;
};

function stampLabel(catalog: FoundryReverseCatalog | null): string {
  if (!catalog) return 'Mapping lookup is unavailable.';
  const stamp = catalog.stamp;
  const parts = [
    catalog.stale ? 'Checked-in reverse JSON fallback' : 'Live mapping lookup from vps-unwh',
    catalog.generatedAt ? `generated ${catalog.generatedAt}` : null,
    stamp?.pf2eVersion ? `PF2e ${stamp.pf2eVersion}` : null,
    stamp?.matchCatalogPf2eVersion ? `catalog ${stamp.matchCatalogPf2eVersion}` : null,
    stamp?.matchCatalogGeneratedAt ? `catalog ${stamp.matchCatalogGeneratedAt}` : null,
    stamp?.wgSnapshotCapturedAt ? `WG snapshot ${stamp.wgSnapshotCapturedAt}` : null,
    catalog.stale ? 'live lookup was unavailable' : null,
  ];
  return parts.filter(Boolean).join(' · ');
}

export function FoundrySyncDiffDialog({ accessToken, characterId, onClose, onDone }: Props) {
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
  const [character, setCharacter] = useState<Character | null>(null);
  const [listRows, setListRows] = useState<FoundryListRow[]>([]);
  const [pickedActorId, setPickedActorId] = useState<string | null>(null);
  const [rows, setRows] = useState<SyncDiffRow[]>([]);
  const [tab, setTab] = useState<SyncTab>('Details');
  const [queued, setQueued] = useState<Record<string, 'to-wg' | 'to-foundry'>>({});
  const [catalog, setCatalog] = useState<FoundryReverseCatalog | null>(null);
  const queuedCount = Object.keys(queued).length;
  const tabRows = rows.filter((entry) => entry.tab === tab);
  const tabDiffs = (name: SyncTab) => rows.filter((entry) => entry.tab === name && entry.status !== 'equal').length;

  const assetOrigin = useMemo(() => {
    try {
      return normalizeFoundryWorldAddress(origin);
    } catch {
      return origin.trim();
    }
  }, [origin]);

  const loadDiff = useCallback(async (actorId?: string | null) => {
    setBusy(true);
    setError(null);
    try {
      writeFoundryRelayLink(origin, code);
      resetFoundryReverseCache();
      const liveCatalog = await loadFoundryReverseCatalog();
      setCatalog(liveCatalog);
      const loaded = await phase1Request<Character | Character[]>('find-character', { id: characterId }, accessToken);
      const sheet = Array.isArray(loaded) ? loaded[0] : loaded;
      if (!sheet) throw new Error('The Wanderer\'s Guide character was not found.');
      setCharacter(sheet);
      const link = sheet.meta_data?.foundry;
      let nextActorId = actorId ?? pickedActorId ?? link?.actorId ?? null;
      let worldId = link?.worldId ?? '';
      if (!nextActorId) {
        const listBody = await foundryRelayRead<{ characters?: FoundryListRow[] }>(foundryRelayUrl(), origin, code, 'list');
        const listed = (listBody.characters ?? []).filter((row) => row.id);
        setListRows(listed);
        setShowConnect(false);
        return;
      }
      const listed = listRows.find((row) => row.id === nextActorId);
      const read = await readFoundryActorPlan(origin, code, {
        id: nextActorId,
        name: listed?.name ?? sheet.name,
        level: listed?.level ?? sheet.level,
        ancestry: listed?.ancestry ?? null,
        className: listed?.className ?? null,
        worldId: listed?.worldId || worldId,
      });
      const bundle = await buildFoundryRowBundle(read, [sheet], assetOrigin);
      const wgSheet = await loadWgSyncSheet(sheet).catch(() => null);
      const nextRows = buildFoundrySyncDiff(sheet, bundle, liveCatalog?.lookup ?? null, wgSheet, liveCatalog?.rows ?? []);
      setRows(nextRows);
      setQueued({});
      setTab((current) => (nextRows.some((entry) => entry.tab === current) ? current : 'Details'));
      setPickedActorId(nextActorId);
      setShowConnect(false);
      setListRows([]);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'The Foundry world did not answer.');
    } finally {
      setBusy(false);
    }
  }, [accessToken, assetOrigin, characterId, code, listRows, origin, pickedActorId]);

  useEffect(() => {
    void loadFoundryReverseCatalog().then(setCatalog);
    if (stored && !showConnect) void loadDiff();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps -- stamp on open; scan once when a saved relay link exists

  function queueRow(entry: SyncDiffRow, direction: 'to-wg' | 'to-foundry') {
    setQueued((current) => {
      const next = { ...current };
      if (next[entry.id] === direction) delete next[entry.id];
      else next[entry.id] = direction;
      return next;
    });
  }

  async function applyQueued() {
    if (!character || !pickedActorId || !queuedCount) return;
    setBusy(true);
    setError(null);
    try {
      let sheet = character;
      const toFoundry: SyncFoundryApply[] = [];
      for (const entry of rows) {
        const direction = queued[entry.id];
        if (direction === 'to-wg' && entry.apply) {
          sheet = await applyFoundrySyncRow(sheet, entry.apply, accessToken);
        }
        if (direction === 'to-foundry' && entry.applyToFoundry) toFoundry.push(entry.applyToFoundry);
      }
      if (toFoundry.length) {
        await foundryRelayApply(foundryRelayUrl(), origin, code, pickedActorId, toFoundry);
      }
      onDone(`Applied ${queuedCount} queued change${queuedCount === 1 ? '' : 's'}.`);
      await loadDiff(pickedActorId);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'The queued changes could not be applied.');
      setBusy(false);
    }
  }

  return (
    <div className='fixed inset-0 z-[100] grid place-items-center bg-black/75 p-5' onMouseDown={(event) => { if (event.target === event.currentTarget && !busy) onClose(); }}>
      <section className='flex max-h-[90vh] w-full max-w-6xl flex-col overflow-hidden border border-p1-border bg-p1-surface p-5'>
        <h2 className='text-lg font-semibold'>Sync from Foundry</h2>
        <p className='mt-2 text-sm text-p1-muted'>
          Compare this Wanderer&apos;s Guide character with the linked Foundry actor. Click tabs, queue arrows, then apply the queue. Left copies Foundry onto the sheet. Right copies the sheet onto Foundry.
        </p>
        <p className='mt-1 text-xs text-p1-faint'>{stampLabel(catalog)}</p>
        {error ? <p className='mt-3 text-sm text-p1-danger-soft'>{error}</p> : null}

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
        ) : listRows.length ? (
          <div className='mt-4 overflow-auto text-sm'>
            <p className='text-p1-muted'>This character is not linked. Pick the Foundry actor to compare.</p>
            <ul className='mt-2'>
              {listRows.map((row) => (
                <li key={row.id}>
                  <button type='button' className='block w-full px-2 py-1.5 text-left hover:bg-p1-hover' onClick={() => void loadDiff(row.id)}>
                    {row.name} {row.level != null ? `· level ${row.level}` : ''}
                  </button>
                </li>
              ))}
            </ul>
          </div>
        ) : (
          <>
            <div className='mt-4 grid grid-cols-5 border border-p1-border bg-p1-inset' role='tablist' aria-label='Sync comparison tabs'>
              {SYNC_TABS.map((item) => {
                const diffs = tabDiffs(item);
                return (
                  <button
                    key={item}
                    type='button'
                    role='tab'
                    aria-selected={tab === item}
                    className={`border-b-2 px-2 py-1.5 text-[11px] ${tab === item ? 'border-p1-accent text-p1-accent-soft' : 'border-transparent text-p1-faint hover:text-p1-text'}`}
                    onClick={() => setTab(item)}
                  >
                    {item}{diffs ? ` · ${diffs}` : ''}
                  </button>
                );
              })}
            </div>
            <div className='min-h-0 flex-1 overflow-auto border border-t-0 border-p1-border'>
              {tabRows.length ? (
                <table className='w-full border-collapse text-sm'>
                  <thead className='sticky top-0 bg-p1-surface text-xs uppercase text-p1-faint'>
                    <tr>
                      <th className='border-b border-p1-border px-2 py-1 text-left'>Wanderer&apos;s Guide</th>
                      <th className='border-b border-p1-border px-2 py-1 text-center'> </th>
                      <th className='border-b border-p1-border px-2 py-1 text-left'>Foundry</th>
                    </tr>
                  </thead>
                  <tbody>
                    {tabRows.map((entry) => (
                      <tr key={entry.id} className={entry.status === 'equal' ? 'text-p1-muted' : ''}>
                        <td className='border-b border-p1-border/60 px-2 py-1.5 align-top'>
                          <div className='text-xs uppercase text-p1-faint'>{entry.label}</div>
                          <div>{entry.wgValue ?? '—'}</div>
                        </td>
                        <td className='border-b border-p1-border/60 px-2 py-1.5 text-center align-middle'>
                          <span className='inline-flex gap-1'>
                            {entry.arrow ? (
                              <button type='button' className={`toolbar-button px-2 ${queued[entry.id] === 'to-wg' ? 'border-p1-accent text-p1-accent-soft' : ''}`} disabled={busy} title={`Queue ${entry.label} from Foundry`} onClick={() => queueRow(entry, 'to-wg')}>←</button>
                            ) : null}
                            {entry.arrowToFoundry ? (
                              <button type='button' className={`toolbar-button px-2 ${queued[entry.id] === 'to-foundry' ? 'border-p1-accent text-p1-accent-soft' : ''}`} disabled={busy} title={`Queue ${entry.label} to Foundry`} onClick={() => queueRow(entry, 'to-foundry')}>→</button>
                            ) : null}
                          </span>
                        </td>
                        <td className='border-b border-p1-border/60 px-2 py-1.5 align-top'>
                          <div className='text-xs uppercase text-p1-faint'>{entry.status.replace('-', ' ')}</div>
                          <div>{entry.foundryValue ?? '—'}</div>
                          {entry.message ? <p className='mt-1 text-xs text-p1-danger-soft'>{entry.message}</p> : null}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              ) : (
                <p className='px-3 py-4 text-sm text-p1-muted'>Nothing to compare on {tab}.</p>
              )}
            </div>
          </>
        )}

        <div className='mt-4 flex flex-wrap justify-end gap-2'>
          <button type='button' className='toolbar-button' disabled={busy} onClick={onClose}>Close</button>
          {!showConnect ? (
            <>
              <button type='button' className='toolbar-button' disabled={busy} onClick={() => setShowConnect(true)}>Change connection</button>
              <button type='button' className='toolbar-button' disabled={busy} onClick={() => void loadDiff(pickedActorId)}>Refresh</button>
              <button type='button' className='toolbar-button' disabled={busy || !queuedCount} onClick={() => void applyQueued()}>Apply {queuedCount || ''} queued</button>
            </>
          ) : (
            <button type='button' className='toolbar-button' disabled={busy} onClick={() => void loadDiff()}>Connect</button>
          )}
        </div>
      </section>
    </div>
  );
}
