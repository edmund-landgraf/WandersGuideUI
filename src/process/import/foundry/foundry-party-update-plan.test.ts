import { describe, expect, it } from 'vitest';
import type { Character } from '@schemas/content';
import type { FoundryListRow } from './single-pc';
import { planPartyUpdateTargets } from './foundry-party-update-plan';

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

  it('offers import for party-folder actors with no WG character', () => {
    const targets = planPartyUpdateTargets({
      listRows: [row('new1', 'f1')],
      campaignPlayers: [],
      accountCharacters: [],
      inParty: () => false,
    });
    expect(targets).toEqual([{ kind: 'import', listRow: expect.objectContaining({ id: 'new1' }) }]);
  });
});