import { describe, expect, it } from 'vitest';
import type { Character } from '@schemas/content';
import type { FoundryListRow } from './single-pc';
import { planPartyUpdateTargets } from './foundry-party-update-plan';
import { previewFoundryRowOutcome, type FoundryRowBundle } from './foundry-import-apply';

const row = (id: string, folderId?: string): FoundryListRow => ({
  id,
  name: id,
  level: 1,
  ancestry: null,
  className: null,
  worldId: 'world-a',
  folderId,
  folderName: folderId ? 'Party' : undefined,
});

function bundle(overrides: Partial<FoundryRowBundle> & { actorId?: string; name?: string; level?: number | null }): FoundryRowBundle {
  const actorId = overrides.actorId ?? 'actor1';
  return {
    plan: {
      name: overrides.name ?? 'Kota',
      level: overrides.level === undefined ? 1 : overrides.level,
      worldId: 'world-a',
      actorId,
      rows: [],
      leftovers: {},
      counts: { mapped: 0, included: 0, unresolved: 0, 'leftover-preserved': 0, dropped: 0 },
    },
    actor: {},
    link: overrides.link ?? {},
    identitySeed: overrides.identitySeed ?? {
      details: {},
      operation_data: { selections: {} },
      matched: {},
      unresolved: [],
    },
    loadoutSeed: overrides.loadoutSeed ?? {
      matchedItems: [],
      unresolvedItems: [],
      featLabels: [],
      matchedSpells: [],
      unresolvedSpells: [],
    },
    choiceSeed: overrides.choiceSeed ?? { selections: {}, matched: [], remaining: 0, complete: true },
  };
}

describe('planPartyUpdateTargets', () => {
  const inParty = (id: number) => id === 10;

  it('includes active party PCs with a matching Foundry row', () => {
    const players = [{
      id: 10,
      meta_data: { foundry: { actorId: 'actor1', worldId: 'world-a' } },
    }] as Character[];
    const targets = planPartyUpdateTargets({
      listRows: [row('actor1', 'f1')],
      campaignPlayers: players,
      accountCharacters: players,
      inParty,
    });
    expect(targets).toEqual([{ kind: 'update', listRow: expect.objectContaining({ id: 'actor1' }), campaignCharacterId: 10 }]);
  });

  it('skips away party PCs', () => {
    const players = [{
      id: 10,
      meta_data: { foundry: { actorId: 'actor1', worldId: 'world-a' } },
    }] as Character[];
    const targets = planPartyUpdateTargets({
      listRows: [row('actor1', 'f1')],
      campaignPlayers: players,
      accountCharacters: players,
      inParty: () => false,
    });
    expect(targets.filter((target) => target.kind === 'update')).toEqual([]);
  });

  it('offers import for party-folder actors with no WG character', () => {
    const targets = planPartyUpdateTargets({
      listRows: [row('new1', 'f1')],
      campaignPlayers: [],
      accountCharacters: [],
      inParty: () => false,
    });
    expect(targets).toEqual([{ kind: 'import', listRow: expect.objectContaining({ id: 'new1' }) }]);
  });

  it('offers add-existing when the account already has the actor but the campaign does not', () => {
    const account = [{
      id: 22,
      meta_data: { foundry: { actorId: 'linked1', worldId: 'world-a' } },
    }] as Character[];
    const targets = planPartyUpdateTargets({
      listRows: [row('linked1', 'f1')],
      campaignPlayers: [],
      accountCharacters: account,
      inParty: () => false,
    });
    expect(targets).toEqual([{
      kind: 'add-existing',
      listRow: expect.objectContaining({ id: 'linked1' }),
      campaignCharacterId: 22,
    }]);
  });
});

describe('previewFoundryRowOutcome', () => {
  it('marks a create as writable', () => {
    const preview = previewFoundryRowOutcome([], bundle({}));
    expect(preview).toMatchObject({ writable: true, blocked: false });
  });

  it('blocks incomplete builder choices', () => {
    const preview = previewFoundryRowOutcome([], bundle({
      choiceSeed: { selections: {}, matched: [], remaining: 1, complete: false },
    }));
    expect(preview).toMatchObject({ writable: false, blocked: true, reason: 'Builder choices are incomplete.' });
  });

  it('blocks a host mismatch', () => {
    const characters = [{ id: 7, name: 'Kota', meta_data: null }] as Character[];
    const preview = previewFoundryRowOutcome(characters, bundle({
      link: { wgId: 7, host: 'https://other.example/functions/v1' },
    }));
    expect(preview.blocked).toBe(true);
    expect(preview.reason).toMatch(/different Wanderer's Guide server/);
  });

  it('reports up to date when an existing character has no writable patch', () => {
    const characters = [{
      id: 7,
      name: 'Kota',
      level: 1,
      details: { ancestry: { name: 'Human' }, class: { name: 'Fighter' }, background: { name: 'Acolyte' } },
      meta_data: { foundry: { actorId: 'actor1', worldId: 'world-a' } },
    }] as Character[];
    const preview = previewFoundryRowOutcome(characters, bundle({
      identitySeed: {
        details: { ancestry: { name: 'Human' }, class: { name: 'Fighter' }, background: { name: 'Acolyte' } },
        operation_data: { selections: {} },
        matched: {},
        unresolved: [],
      },
    }));
    expect(preview.writable).toBe(false);
    expect(preview.blocked).toBe(false);
    expect(preview.summaryLines).toEqual(['Up to date']);
  });
});
