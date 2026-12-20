import type { Character } from '@schemas/content';
import { findBuilderCharacter } from './builder-delta.mjs';
import type { FoundryListRow, PartyFolder } from './single-pc';
import { findImportedCharacter, partyFolders } from './single-pc';

export type PartyUpdateRowKind = 'update' | 'import' | 'add-existing';

export type PartyUpdateTarget = {
  kind: PartyUpdateRowKind;
  listRow: FoundryListRow;
  campaignCharacterId?: number;
};

function campaignIdSet(players: Character[]) {
  return new Set(players.map((player) => player.id).filter((id): id is number => id != null));
}

function partyFolderActorIds(rows: FoundryListRow[]): Set<string> {
  const ids = new Set<string>();
  for (const party of partyFolders(rows)) {
    for (const actorId of party.actorIds) ids.add(actorId);
  }
  return ids;
}

function builderMatch(accountCharacters: Character[], row: FoundryListRow, signedInHost: string | undefined) {
  return findBuilderCharacter(accountCharacters, {
    worldId: row.worldId,
    actorId: row.id,
    signedInHost,
  });
}

/**
 * Which Foundry list rows to offer on the campaign party update modal.
 */
export function planPartyUpdateTargets(input: {
  listRows: FoundryListRow[];
  campaignPlayers: Character[];
  accountCharacters: Character[];
  inParty: (characterId: number) => boolean;
  signedInHost?: string;
}): PartyUpdateTarget[] {
  const { listRows, campaignPlayers, accountCharacters, inParty, signedInHost } = input;
  const onCampaign = campaignIdSet(campaignPlayers);
  const inFolder = partyFolderActorIds(listRows);
  const seen = new Set<string>();
  const out: PartyUpdateTarget[] = [];

  for (const player of campaignPlayers) {
    if (player.id == null || !inParty(player.id)) continue;
    const accountRow = accountCharacters.find((row) => row.id === player.id) ?? player;
    const foundry = (accountRow.meta_data as { foundry?: { actorId?: string; worldId?: string } } | null)?.foundry
      ?? (player.meta_data as { foundry?: { actorId?: string; worldId?: string } } | null)?.foundry;
    let row = foundry?.actorId && foundry.worldId
      ? listRows.find((item) => item.id === foundry.actorId && item.worldId === foundry.worldId)
      : undefined;
    if (!row) {
      row = listRows.find((item) => {
        const imported = findImportedCharacter([accountRow, player], item.worldId, item.id);
        return imported?.id === player.id;
      });
    }
    if (!row || seen.has(row.id)) continue;
    seen.add(row.id);
    out.push({ kind: 'update', listRow: row, campaignCharacterId: player.id });
  }

  for (const row of listRows) {
    if (!inFolder.has(row.id) || seen.has(row.id)) continue;
    const match = builderMatch(accountCharacters, row, signedInHost);
    if (match.action === 'create') {
      seen.add(row.id);
      out.push({ kind: 'import', listRow: row });
      continue;
    }
    if (match.action === 'update' && match.character.id != null && !onCampaign.has(match.character.id)) {
      seen.add(row.id);
      out.push({ kind: 'add-existing', listRow: row, campaignCharacterId: match.character.id });
    }
  }

  return out;
}

export function partyFoldersFromRows(rows: FoundryListRow[]): PartyFolder[] {
  return partyFolders(rows);
}