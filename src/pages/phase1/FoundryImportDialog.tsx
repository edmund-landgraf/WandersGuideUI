import { Character } from '@schemas/content';
import { useState } from 'react';
import {
  applyFoundryPlans,
  buildFoundryRowBundle,
  matchFoundryPlan,
  readFoundryActorPlan,
  type FoundryActorLink,
} from '@import/foundry/foundry-import-apply';
import {
  foundryChoiceSummary,
} from '@import/foundry/foundry-choices';
import {
  foundryIdentitySummary,
  type FoundryIdentitySeed,
} from '@import/foundry/foundry-identity';
import { foundryLoadoutSummary, type FoundryLoadoutSeed } from '@import/foundry/foundry-loadout';
import {
  FoundryListRow,
  SinglePcPlan,
  findImportedCharacter,
  foundryRelayRead,
  foundryRelayUrl,
  writeFoundryRelayLink,
  generateFoundryConnectionCode,
  normalizeFoundryWorldAddress,
  partyFolders,
  planImportWrite,
} from '@import/foundry/single-pc';
import type { FoundryChoiceSeed } from '@import/foundry/foundry-choices';
import {
  FOUNDRY_ORIGIN_CUSTOM,
  FOUNDRY_ORIGIN_PRESETS,
  type FoundryOriginPreset,
} from './foundry-connect-fields';

type Step = 'connect' | 'pick' | 'review';

type Props = {
  accessToken: string | undefined;
  characters: Character[];
  onClose: () => void;
  onImported: (message: string, closeDialog?: boolean) => void;
};

function linkedCharacter(characters: Character[], worldId: string, actorId: string) {
  const match = findImportedCharacter(characters, worldId, actorId);
  if (!match || match.id == null) return undefined;
  return {
    id: match.id,
    name: match.name,
    meta_data: (match.meta_data ?? undefined) as Record<string, unknown> | undefined,
  };
}

export function FoundryImportDialog({ accessToken, characters, onClose, onImported }: Props) {
  const [step, setStep] = useState<Step>('connect');
  const [originPreset, setOriginPreset] = useState<FoundryOriginPreset>(FOUNDRY_ORIGIN_PRESETS[0].value);
  const [customOrigin, setCustomOrigin] = useState('');
  const [codeVisible, setCodeVisible] = useState(false);
  const origin = originPreset === FOUNDRY_ORIGIN_CUSTOM ? customOrigin : originPreset;
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [rows, setRows] = useState<FoundryListRow[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [selectedFolderId, setSelectedFolderId] = useState<string | null>(null);
  const [plans, setPlans] = useState<SinglePcPlan[]>([]);
  const [actors, setActors] = useState<Record<string, Record<string, unknown>>>({});
  const [identitySeeds, setIdentitySeeds] = useState<Record<string, FoundryIdentitySeed>>({});
  const [loadoutSeeds, setLoadoutSeeds] = useState<Record<string, FoundryLoadoutSeed>>({});
  const [choiceSeeds, setChoiceSeeds] = useState<Record<string, FoundryChoiceSeed>>({});
  const [links, setLinks] = useState<Record<string, FoundryActorLink>>({});

  async function connect() {
    setBusy(true);
    setError(null);
    try {
      writeFoundryRelayLink(origin, code);
      const body = await foundryRelayRead<{ characters?: FoundryListRow[] }>(foundryRelayUrl(), origin, code, 'list');
      const list = (body.characters ?? []).filter((row) => row.id);
      setRows(list);
      setSelectedFolderId(null);
      setSelectedId(list.length === 1 ? list[0].id : null);
      setStep('pick');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'The Foundry world did not answer.');
    } finally {
      setBusy(false);
    }
  }

  const parties = partyFolders(rows);
  const chosenParty = parties.find((party) => party.folderId === selectedFolderId) ?? null;

  function foundryOriginForAssets() {
    try {
      return normalizeFoundryWorldAddress(origin);
    } catch {
      return origin.trim();
    }
  }

  function matchPlan(plan: SinglePcPlan) {
    return matchFoundryPlan(characters, plan, links[plan.actorId] ?? {});
  }

  async function review() {
    const targets = chosenParty
      ? rows.filter((row) => chosenParty.actorIds.includes(row.id))
      : rows.filter((row) => row.id === selectedId);
    if (!targets.length) return;
    setBusy(true);
    setError(null);
    try {
      const next: SinglePcPlan[] = [];
      const nextActors: Record<string, Record<string, unknown>> = {};
      const nextSeeds: Record<string, FoundryIdentitySeed> = {};
      const nextLoadouts: Record<string, FoundryLoadoutSeed> = {};
      const nextChoices: Record<string, FoundryChoiceSeed> = {};
      const nextLinks: Record<string, FoundryActorLink> = {};
      const assetOrigin = foundryOriginForAssets();
      for (const row of targets) {
        const read = await readFoundryActorPlan(origin, code, row);
        const bundle = await buildFoundryRowBundle(read, characters, assetOrigin);
        next.push(bundle.plan);
        nextActors[bundle.plan.actorId] = bundle.actor;
        nextLinks[bundle.plan.actorId] = bundle.link;
        nextSeeds[bundle.plan.actorId] = bundle.identitySeed;
        nextLoadouts[bundle.plan.actorId] = bundle.loadoutSeed;
        nextChoices[bundle.plan.actorId] = bundle.choiceSeed;
      }
      setPlans(next);
      setActors(nextActors);
      setIdentitySeeds(nextSeeds);
      setLoadoutSeeds(nextLoadouts);
      setChoiceSeeds(nextChoices);
      setLinks(nextLinks);
      setStep('review');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not read that character.');
    } finally {
      setBusy(false);
    }
  }

  async function write() {
    if (!plans.length) return;
    setBusy(true);
    setError(null);
    const completed = new Set<string>();
    try {
      const bundles = plans.map((plan) => ({
        plan,
        actor: actors[plan.actorId],
        link: links[plan.actorId] ?? {},
        identitySeed: identitySeeds[plan.actorId],
        loadoutSeed: loadoutSeeds[plan.actorId],
        choiceSeed: choiceSeeds[plan.actorId],
      }));
      const result = await applyFoundryPlans({
        accessToken,
        characters,
        bundles,
        assetOrigin: foundryOriginForAssets(),
        connectionCode: code,
      });
      for (const actorId of result.completedActorIds) completed.add(actorId);
      const partyName = chosenParty?.folderName;
      if (plans.length === 1 && !chosenParty) {
        onImported(result.updated ? `Updated "${plans[0].name ?? 'this character'}".` : `Imported "${plans[0].name ?? 'this character'}".`);
      } else {
        const parts = [`Imported ${result.created}`, result.updated ? `updated ${result.updated}` : ''].filter(Boolean).join(', ');
        onImported(`${parts} from "${partyName ?? 'the party'}".`);
      }
      onClose();
    } catch (cause) {
      const partial = cause instanceof Error
        ? (cause as Error & { partial?: { completedActorIds: string[]; created: number; updated: number } }).partial
        : undefined;
      if (partial) {
        for (const actorId of partial.completedActorIds) completed.add(actorId);
      }
      setError(cause instanceof Error ? cause.message : 'Import failed.');
      if (completed.size) {
        setPlans((current) => current.filter((plan) => !completed.has(plan.actorId)));
        onImported(`Partial import: imported ${partial?.created ?? 0}, updated ${partial?.updated ?? 0}. Retry covers the remaining characters.`, false);
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className='fixed inset-0 z-[100] grid place-items-center bg-black/75 p-5' onMouseDown={(event) => { if (event.target === event.currentTarget && !busy) onClose(); }}>
      <section className='max-h-[85vh] w-full max-w-lg overflow-auto border border-p1-border bg-p1-surface p-5'>
        <h2 className='text-lg font-semibold'>Import from Foundry</h2>
        <p className='mt-2 text-sm text-p1-muted'>
          In Foundry, open this world as GM and set the same connection code under Configure Settings → Wanderer's Guide Import
          (Generate random number there, or here). Connect lists every player character in that world; pick one or a party folder.
          The code stays in your browser only. Cancel writes nothing.
        </p>
        {error ? <p className='mt-3 text-sm text-p1-danger-soft'>{error}</p> : null}

        {step === 'connect' && (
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
                <input
                  className='settings-input mt-1 h-9 w-full'
                  value={customOrigin}
                  placeholder='https://your-foundry.example'
                  onChange={(event) => setCustomOrigin(event.target.value)}
                />
              </label>
            ) : null}
            <label className='mt-3 block text-sm'>
              Connection code
              <span className='mt-1 flex gap-2'>
                <input
                  className='settings-input h-9 min-w-0 flex-1'
                  type={codeVisible ? 'text' : 'password'}
                  value={code}
                  autoComplete='off'
                  onChange={(event) => setCode(event.target.value)}
                />
                <button
                  type='button'
                  className='toolbar-button h-9 w-9 shrink-0 px-0 text-sm font-semibold italic'
                  title={codeVisible ? 'Hide connection code' : 'Show connection code'}
                  aria-pressed={codeVisible}
                  onClick={() => setCodeVisible((visible) => !visible)}
                >
                  i
                </button>
              </span>
            </label>
            <button
              type='button'
              className='toolbar-button mt-2'
              onClick={() => {
                setCode(generateFoundryConnectionCode());
                setCodeVisible(true);
              }}
            >
              Generate random number
            </button>
          </>
        )}

        {step === 'pick' && (
          <ul className='mt-4 space-y-2'>
            {rows.length === 0 ? <li className='text-sm text-p1-muted'>No characters.</li> : null}
            {parties.map((party) => (
              <li key={party.folderId}>
                <label className='flex items-start gap-2 text-sm'>
                  <input
                    type='radio'
                    name='foundry-pc'
                    checked={selectedFolderId === party.folderId}
                    onChange={() => { setSelectedFolderId(party.folderId); setSelectedId(null); }}
                  />
                  <span>Party: {party.folderName} · {party.actorIds.length} character{party.actorIds.length === 1 ? '' : 's'}</span>
                </label>
              </li>
            ))}
            {rows.map((row) => (
              <li key={row.id}>
                <label className='flex items-start gap-2 text-sm'>
                  <input type='radio' name='foundry-pc' checked={selectedId === row.id} onChange={() => { setSelectedId(row.id); setSelectedFolderId(null); }} />
                  <span>
                    {row.name || 'Unnamed'} {row.level != null ? `· level ${row.level}` : ''} {row.className ? `· ${row.className}` : ''}
                    {linkedCharacter(characters, row.worldId, row.id) ? ' · already in this account' : ''}
                  </span>
                </label>
              </li>
            ))}
          </ul>
        )}

        {step === 'review' && plans.length > 0 && (
          <div className='mt-4 space-y-3 text-sm'>
            {plans.map((plan) => {
              const found = matchPlan(plan);
              const rejected = found.action === 'reject' || (found.action === 'create' && planImportWrite(plan, undefined).action === 'reject');
              const verb = found.action === 'update' ? 'update' : 'create';
              return (
                <div key={plan.actorId}>
                  <p>{plan.counts.mapped} mapped, {plan.counts.included} included, {plan.counts.unresolved} unresolved, {plan.counts['leftover-preserved']} leftover-preserved, {plan.counts.dropped} dropped.</p>
                  <details className='mt-2'>
                    <summary className='cursor-pointer'>Review every received data path</summary>
                    <ul className='mt-2 max-h-48 space-y-1 overflow-auto text-xs'>
                      {plan.rows.map((row, index) => (
                        <li key={`${row.path}-${index}`}><code>{row.path}</code> — {row.status}: {row.reason}</li>
                      ))}
                    </ul>
                  </details>
                  {found.action === 'reject' ? (
                    <p className='mt-2'>{found.reason === 'host-mismatch'
                      ? `"${plan.name ?? 'This character'}" is linked to a different Wanderer's Guide server. Nothing will be written.`
                      : `The linked Wanderer's Guide character for "${plan.name ?? 'this character'}" was not found. Nothing will be created.`}</p>
                  ) : rejected ? (
                    <p className='mt-2'>Import needs a string name and a numeric level to create "{plan.name ?? 'this character'}". The other values stay in the leftovers.</p>
                  ) : (
                    <>
                      <p className='mt-2'>Import will {verb} "{plan.name ?? 'this character'}"{plan.level != null ? `, level ${plan.level}` : ''}.</p>
                      {identitySeeds[plan.actorId] ? (
                        <p className='mt-1 text-p1-muted'>{foundryIdentitySummary(identitySeeds[plan.actorId])}</p>
                      ) : null}
                      {loadoutSeeds[plan.actorId] ? (
                        <p className='mt-1 text-p1-muted'>{foundryLoadoutSummary(loadoutSeeds[plan.actorId])}</p>
                      ) : null}
                      {choiceSeeds[plan.actorId] ? (
                        <p className='mt-1 text-p1-muted'>{foundryChoiceSummary(choiceSeeds[plan.actorId])}</p>
                      ) : null}
                      <p className='mt-1 text-xs text-p1-muted'>Biography and GM notes are not sent by the Foundry module. Full JSON is kept under meta_data.foundry for anything else.</p>
                    </>
                  )}
                </div>
              );
            })}
            <p className='text-xs text-p1-muted'>This review lists the payload received by Wanderer’s Guide. The Foundry Import module removes biography, descriptions, notes, and secret fields before sending data, so those source paths are not available to this review.</p>
          </div>
        )}

        <div className='mt-4 flex justify-end gap-2'>
          <button type='button' className='toolbar-button' disabled={busy} onClick={onClose}>Cancel</button>
          {step === 'connect' && <button type='button' className='toolbar-button' disabled={busy} onClick={() => void connect()}>Connect</button>}
          {step === 'pick' && <button type='button' className='toolbar-button' disabled={busy || (!selectedId && !selectedFolderId)} onClick={() => void review()}>Review</button>}
          {step === 'review' && (
            <button
              type='button'
              className='toolbar-button'
              disabled={busy || plans.length === 0 || plans.some((plan) => {
                const found = matchPlan(plan);
                const choices = choiceSeeds[plan.actorId];
                return found.action === 'reject'
                  || (found.action === 'create' && planImportWrite(plan, undefined).action === 'reject')
                  || (choices != null && !choices.complete);
              })}
              onClick={() => void write()}
            >
              Import
            </button>
          )}
        </div>
      </section>
    </div>
  );
}