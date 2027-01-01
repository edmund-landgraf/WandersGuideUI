import type { Campaign, Character, Encounter } from '@schemas/content';
import { supabase, supabaseInvokeHeaders } from '../../supabase-client';
import { isMissingPublicUserMessage } from '../../../supabase/wgui-ext/_wgui-ext/public-user-profile';
import { parseCopyEncounterManifest } from './phase1-campaign-copy-manifest';
import { encounterSaveBody, verifyEncounterSave, type EncounterSavePatch } from './phase1-encounter-revision';

type ApiEnvelope<T> = { status: 'success' | 'fail' | 'error'; data?: T; message?: string };

function messageFromPayload(payload: unknown): string | null {
  if (!payload || typeof payload !== 'object') return null;
  const record = payload as { message?: unknown; msg?: unknown; error?: unknown; data?: { message?: unknown } };
  for (const value of [record.message, record.data?.message, record.msg, record.error]) {
    if (typeof value === 'string' && value.trim()) return value.trim();
  }
  return null;
}

/** supabase-js hides the function body behind a generic message. Read JSON, then text. */
async function edgeErrorDetail(error: { message?: string; context?: unknown }): Promise<string> {
  const fallback = error.message || 'Request failed';
  const direct = messageFromPayload(error.context);
  if (direct) return direct;
  const response = error.context as { clone?: () => Response; json?: () => Promise<unknown>; text?: () => Promise<string> } | null;
  if (!response || (typeof response.json !== 'function' && typeof response.clone !== 'function')) return fallback;
  const read = () => (typeof response.clone === 'function' ? response.clone() : response);
  try {
    const body = read();
    if (typeof body.json !== 'function') throw new Error('no json');
    const fromJson = messageFromPayload(await body.json());
    if (fromJson) return fromJson;
  } catch {
    try {
      const body = read();
      if (typeof body.text !== 'function') throw new Error('no text');
      const text = (await body.text()).trim();
      if (text) return text.slice(0, 300);
    } catch {
      // Keep the SDK message when the body cannot be read.
    }
  }
  return fallback;
}

export async function phase1Request<T>(functionName: string, body: Record<string, unknown>, accessToken?: string): Promise<T> {
  const headers = await supabaseInvokeHeaders(accessToken);
  const { data, error } = await supabase.functions.invoke(functionName, { body, headers });
  if (error) {
    throw new Error(functionName + ': ' + (await edgeErrorDetail(error)));
  }
  const envelope = data as ApiEnvelope<T> | null;
  if (!envelope) throw new Error(functionName + ': empty response');
  if (envelope.status !== 'success')   throw new Error(functionName + ': ' + (envelope.message || 'request failed'));
  return envelope.data as T;
}

/** Existing encounters are never saved through the stock create endpoint. */
export async function savePhase1Encounter(row: Encounter, patch?: EncounterSavePatch): Promise<Encounter> {
  return verifyEncounterSave(row,await phase1Request<unknown>('wgui-ext-save-encounter',encounterSaveBody(row,patch)));
}

function isMissingEdgeFunction(error: unknown, functionName: string): boolean {
  const message = error instanceof Error ? error.message : String(error);
  if (!message.startsWith(functionName + ':')) return false;
  const detail = message.slice(functionName.length + 2);
  if (isMissingPublicUserMessage(detail)) return false;
  return /404|function not found|requested function|failed to send a request to the edge function/i.test(detail);
}

/**
 * Auth can leave a session without a `public_user` row. Stock create-campaign then
 * returns "Sign in again to create a campaign." Swallow only a missing endpoint so an
 * older stack can still try the stock write; real ensure failures must surface.
 */
export async function ensurePhase1PublicUser(accessToken?: string): Promise<void> {
  try {
    await phase1Request('wgui-ext-ensure-public-user', {}, accessToken);
  } catch (error) {
    if (isMissingEdgeFunction(error, 'wgui-ext-ensure-public-user')) return;
    throw error;
  }
}

type JoinResult = { character: Character; campaign: Campaign; already: boolean };

/**
 * Stock join is find-campaign({ join_key }) then update-character({ campaign_id }). The
 * membership trigger only keeps that write when a campaign_join_grant row exists, and the
 * grant is best-effort in find-campaign, so the write can silently leave campaign_id
 * unchanged while the UI reports success. Re-reading the saved row catches that.
 */
async function joinByKeyWithStockCalls(characterId: number, joinKey: string, accessToken?: string): Promise<JoinResult> {
  const campaign = asRecordList(await phase1Request<Campaign | Campaign[]>('find-campaign', { join_key: joinKey }, accessToken))[0];
  if (!campaign) throw new Error('Invalid join key. Please ask your GM for a valid key.');
  const campaignId = numericId(campaign.id);
  const character = asRecordList(
    await phase1Request<Character | Character[]>('update-character', { id: characterId, campaign_id: campaignId }, accessToken)
  )[0];
  if (!character || numericId(character.campaign_id) !== campaignId) {
    throw new Error('Could not join that campaign. Ask your GM to add the character instead.');
  }
  return { character, campaign, already: false };
}

/**
 * wgui-ext writes campaign_id with the service-role client after checking the key and the
 * character's owner. It is bind-mounted into the edge runtime rather than resident in it,
 * so fall back to the stock pair when the endpoint is not deployed.
 */
export async function joinPhase1CharacterByKey(characterId: number, joinKey: string, accessToken?: string): Promise<JoinResult> {
  try {
    return await phase1Request('wgui-ext-join-campaign', { character_id: characterId, join_key: joinKey }, accessToken);
  } catch {
    return await joinByKeyWithStockCalls(characterId, joinKey, accessToken);
  }
}

type GmAddCampaignCharacterResult = { character: Character; already: boolean };

/** GM force-attach any PC to a campaign by id (wgui-ext overlay). */
export async function gmAddPhase1CampaignCharacter(
  campaignId: number,
  characterId: number,
  accessToken?: string,
): Promise<GmAddCampaignCharacterResult> {
  return phase1Request<GmAddCampaignCharacterResult>(
    'wgui-ext-gm-add-campaign-character',
    { campaign_id: campaignId, character_id: characterId },
    accessToken,
  );
}

export function asRecordList<T>(value: T | T[] | null | undefined): T[] {
  if (value == null) return [];
  return Array.isArray(value) ? value : [value];
}

/** Auth ids are UUIDs; stored copies sometimes differ only by case or surrounding space. */
export function sameUserId(a: string | null | undefined, b: string | null | undefined): boolean {
  if (!a || !b) return false;
  return a.trim().toLowerCase() === b.trim().toLowerCase();
}

export function numericId(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim() && Number.isFinite(Number(value))) return Number(value);
  return null;
}

function campaignIdOf(character: Character): number | null {
  return numericId(character.campaign_id);
}

export function encounterBelongsToCampaign(encounter: Encounter, campaignId: number): boolean {
  return numericId(encounter.campaign_id) === campaignId;
}

export function ownCharacterIds(characters: Character[], userId: string): Set<number> {
  const sessionId = userId.trim().toLowerCase();
  return new Set(
    characters
      .filter((item) => (item.user_id ?? '').trim().toLowerCase() === sessionId)
      .map((item) => numericId(item.id))
      .filter((id): id is number => id !== null)
  );
}

function combatantCharacterId(item: Encounter['combatants']['list'][number]): number | null {
  if (item.type && item.type !== 'CHARACTER') return null;
  const nested = item.data && typeof item.data === 'object' && 'id' in item.data ? item.data.id : undefined;
  return numericId(item.character) ?? numericId(nested);
}

export function encounterIncludesOwnCharacter(encounter: Encounter, characterIds: Set<number>): boolean {
  const list = encounter.combatants?.list ?? [];
  return list.some((item) => {
    const id = combatantCharacterId(item);
    return id != null && characterIds.has(id);
  });
}

/** Explicit GM show/hide. Undefined means the encounter has never been toggled. */
export function encounterPlayerVisibleFlag(encounter: Encounter): boolean | undefined {
  const flag = encounter.meta_data?.player_visible;
  return flag === true || flag === false ? flag : undefined;
}

function encounterHasPlayerCharacter(encounter: Encounter): boolean {
  return (encounter.combatants?.list ?? []).some((item) => !item.type || item.type === 'CHARACTER');
}

/**
 * Whether this encounter belongs on a player's list.
 * Off hides it. On shows it to the whole party. An encounter the GM has not toggled
 * stays on the party list when a player character is already in it — that is the same
 * state the Players switch shows — and otherwise only for the player whose character is in it.
 */
export function encounterListedForPlayers(encounter: Encounter, characterIds: Set<number>): boolean {
  const flag = encounterPlayerVisibleFlag(encounter);
  if (flag === false) return false;
  if (flag === true || encounterHasPlayerCharacter(encounter)) return true;
  return encounterIncludesOwnCharacter(encounter, characterIds);
}

/** Checked state of the GM switch. Untoggled encounters read as on when a player character is already in them. */
export function gmEncounterShownToPlayers(encounter: Encounter): boolean {
  const flag = encounterPlayerVisibleFlag(encounter);
  if (flag != null) return flag;
  return encounterHasPlayerCharacter(encounter);
}

/** On unless the GM turned masking off. Players then see enemy initials and the usual combat filters. */
export function encounterMasksCombatants(encounter: Encounter): boolean {
  return encounter.meta_data?.mask_combatants !== false;
}

export function visibleCampaignEncounters(
  encounters: Encounter[],
  campaignId: number,
  isGm: boolean,
  characterIds: Set<number>
): Encounter[] {
  const forCampaign = encounters.filter((encounter) => encounterBelongsToCampaign(encounter, campaignId));
  if (isGm) return forCampaign;
  return forCampaign.filter((encounter) => encounterListedForPlayers(encounter, characterIds));
}

async function findCharacterList(body: Record<string, unknown>, accessToken?: string): Promise<Character[]> {
  try {
    return asRecordList(await phase1Request<Character | Character[]>('find-character', body, accessToken));
  } catch {
    return [];
  }
}

function jwtExpired(token: string): boolean {
  try {
    const payload = token.split('.')[1];
    if (!payload) return true;
    const json = JSON.parse(atob(payload.replace(/-/g, '+').replace(/_/g, '/'))) as { exp?: number };
    return typeof json.exp === 'number' && json.exp * 1000 < Date.now() + 15_000;
  } catch {
    return false;
  }
}

/** Refresh when the caller has no token yet, or the one it captured is about to expire. */
async function usableAccessToken(accessToken?: string): Promise<string | undefined> {
  if (accessToken && !jwtExpired(accessToken)) return accessToken;
  const { data } = await supabase.auth.refreshSession();
  return data.session?.access_token || accessToken;
}

export async function loadPhase1Campaigns(userId: string, accessToken?: string): Promise<Campaign[]> {
  const token = await usableAccessToken(accessToken);
  const owned = asRecordList(await phase1Request<Campaign | Campaign[]>('find-campaign', { user_id: userId }, token))
    .filter((campaign) => sameUserId(campaign.user_id, userId));
  const characters = asRecordList(await phase1Request<Character | Character[]>('find-character', { user_id: userId }, token))
    .filter((character) => sameUserId(character.user_id, userId));
  const joinedIds = [...new Set(characters.map(campaignIdOf).filter((id): id is number => id !== null))];
  const joined = (
    await Promise.all(
      joinedIds.map(async (id) => {
        try {
          return asRecordList(await phase1Request<Campaign | Campaign[]>('find-campaign', { id }, token));
        } catch {
          return [];
        }
      })
    )
  ).flat();
  return [...new Map([...joined, ...owned].map((campaign) => [campaign.id, campaign])).values()];
}

/**
 * The whole party, for the GM and for players alike.
 *
 * `find-character` is scoped by RLS to self, public and campaign-owner rows, so a player
 * calling it with a campaign_id gets back only their own PCs. wgui-ext serves the roster
 * the GM sees; the stock call remains as a fallback so the page still renders the
 * caller's own characters against a backend where the extension is not deployed yet.
 */
export async function loadPhase1CampaignPlayers(campaignId: number, userId: string, accessToken?: string): Promise<Character[]> {
  try {
    return asRecordList(
      await phase1Request<Character | Character[]>('wgui-ext-find-campaign-characters', { campaign_id: campaignId }, accessToken)
    );
  } catch {
    const [roster, mine] = await Promise.all([
      findCharacterList({ campaign_id: campaignId }, accessToken),
      findCharacterList({ user_id: userId }, accessToken),
    ]);
    const mineInCampaign = mine.filter((item) => campaignIdOf(item) === campaignId);
    return [...new Map([...roster, ...mineInCampaign].map((item) => [numericId(item.id) ?? item.id, item])).values()];
  }
}

/**
 * Campaign encounters for whoever is asking.
 *
 * Prefer wgui-ext: the `encounter` policy is owner-only, so stock `find-encounter` is
 * empty for every player, and the GM gets the identical payload there — one request path
 * feeding one view.
 *
 * The extension is bind-mounted into the edge runtime rather than resident in it, so a
 * stack brought up without the override simply does not have the endpoint. Falling back
 * to `find-encounter` keeps the GM working normally on such a stack and leaves a player
 * with an empty list, which is the pre-extension behaviour — better than error-paging
 * both roles.
 */
/**
 * A character sheet the viewer may open: their own row, a public row, or a fellow
 * party member from the campaign roster. Party members are read-only unless the
 * caller also owns the character or the campaign.
 */
export async function loadPhase1SheetCharacter(characterId: number, userId: string | undefined, accessToken?: string): Promise<Character | null> {
  const direct = (await findCharacterList({ id: characterId }, accessToken))[0];
  if (direct) return direct;
  if (!userId) return null;
  const campaigns = await loadPhase1Campaigns(userId, accessToken);
  for (const campaign of campaigns) {
    const roster = await loadPhase1CampaignPlayers(campaign.id, userId, accessToken);
    const match = roster.find((character) => numericId(character.id) === characterId);
    if (match) return match;
  }
  return null;
}

export type CampaignCopyPermission = { enabled: boolean; canCopy: boolean };

export function loadCampaignCopyPermission(campaignId: number, accessToken?: string): Promise<CampaignCopyPermission> {
  return phase1Request('wgui-ext-campaign-copy-permission', { campaign_id: campaignId }, accessToken);
}

export function setCampaignCopyPermission(campaignId: number, enabled: boolean, accessToken?: string): Promise<CampaignCopyPermission> {
  return phase1Request('wgui-ext-campaign-copy-permission', { campaign_id: campaignId, enabled }, accessToken);
}

/** Copy reads must fail closed; a play-filtered list is not a copy permission. */
export async function loadEncountersForCampaignCopy(campaignId: number, accessToken?: string): Promise<Encounter[]> {
  const manifest = await phase1Request<unknown>('wgui-ext-find-encounter',
    { campaign_id: campaignId, for_campaign_copy: true, copy_manifest: true }, accessToken);
  return parseCopyEncounterManifest(manifest,campaignId);
}

export async function loadPhase1CampaignEncounters(campaignId: number, accessToken?: string, userId?: string): Promise<Encounter[]> {
  let fromCampaign: Encounter[] = [];
  try {
    fromCampaign = asRecordList(
      await phase1Request<Encounter | Encounter[]>('wgui-ext-find-encounter', { campaign_id: campaignId }, accessToken)
    );
  } catch {
    try {
      fromCampaign = asRecordList(
        await phase1Request<Encounter | Encounter[]>('find-encounter', { campaign_id: campaignId }, accessToken)
      );
    } catch {
      fromCampaign = [];
    }
  }
  // The original campaign page lists find-encounter({ user_id }) filtered by campaign.
  // The extension can return an empty success (player filter, or a stack where the
  // campaign_id read misses rows the owner query still has). Merge the owner's rows in.
  let owned: Encounter[] = [];
  if (userId) {
    try {
      owned = asRecordList(await phase1Request<Encounter | Encounter[]>('find-encounter', { user_id: userId }, accessToken));
    } catch {
      owned = [];
    }
  }
  const byId = new Map<number, Encounter>();
  for (const item of [...fromCampaign, ...owned]) {
    if (!encounterBelongsToCampaign(item, campaignId)) continue;
    const id = numericId(item.id);
    if (id == null || byId.has(id)) continue;
    byId.set(id, item);
  }
  return [...byId.values()];
}
