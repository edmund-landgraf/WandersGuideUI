/** One Foundry character actor, read into Wanderer's Guide. No content is guessed. */

/** Browser reads go to the relay, not to a route inside the Foundry module. */
export const RELAY_CHARACTERS = '/foundry-relay/v1/characters';
export const RELAY_ACTOR = '/foundry-relay/v1/actor';
export const RELAY_APPLY = '/foundry-relay/v1/apply';
export const RELAY_ASSET = '/foundry-relay/v1/asset';
export const RELAY_INBOX = '/foundry-relay/v1/inbox';
export const RELAY_INBOX_RESULT = '/foundry-relay/v1/inbox-result';

export const FOUNDRY_CONNECTION_CODE_LENGTH = 16;

/** Same decimal code shape the Foundry module generates for the read relay. */
export function generateFoundryConnectionCode(length = FOUNDRY_CONNECTION_CODE_LENGTH): string {
  const want = Math.min(Math.max(length, FOUNDRY_CONNECTION_CODE_LENGTH), 128);
  let out = '';
  while (out.length < want) {
    if (globalThis.crypto?.getRandomValues) {
      const bytes = new Uint8Array(want - out.length);
      globalThis.crypto.getRandomValues(bytes);
      for (const byte of bytes) out += String(byte % 10);
    } else {
      out += String(Math.floor(Math.random() * 10));
    }
  }
  return out.slice(0, want);
}

export type FoundryListRow = {
  id: string;
  name: string;
  level: number | null;
  ancestry: string | null;
  className: string | null;
  worldId: string;
  folderId?: string;
  folderName?: string;
};

export type PartyFolder = { folderId: string; folderName: string; actorIds: string[] };

/** Actor folders that contain at least one listed character. Direct members only. */
export function partyFolders(rows: readonly FoundryListRow[]): PartyFolder[] {
  const byId = new Map<string, PartyFolder>();
  for (const row of rows) {
    if (!row.folderId || !row.id) continue;
    const existing = byId.get(row.folderId);
    if (existing) existing.actorIds.push(row.id);
    else byId.set(row.folderId, { folderId: row.folderId, folderName: row.folderName?.trim() || 'Party', actorIds: [row.id] });
  }
  return [...byId.values()];
}

export type CoverageStatus = 'mapped' | 'included' | 'unresolved' | 'leftover-preserved' | 'dropped';

export type CoverageRow = { path: string; status: CoverageStatus; reason: string };

export type SinglePcPlan = {
  name: string | null;
  level: number | null;
  worldId: string;
  actorId: string;
  rows: CoverageRow[];
  leftovers: Record<string, unknown>;
  counts: Record<CoverageStatus, number>;
};

type ActorSource = {
  name?: unknown;
  _id?: unknown;
  id?: unknown;
  system?: { details?: { level?: { value?: unknown }; biography?: unknown } };
  [key: string]: unknown;
};

const DROPPED_PREFIX = 'system.details.biography';

export const LOOPBACK_RELAY_URL = 'http://127.0.0.1:8787';

/** A hosted page calls the relay on its own origin. Apache proxies `/foundry-relay` to the loopback process. */
export function foundryRelayUrl(pageOrigin = globalThis.location?.origin): string {
  const env = (import.meta as ImportMeta & { env?: Record<string, string | undefined> }).env;
  const configured = env?.VITE_FOUNDRY_RELAY_URL?.trim();
  if (configured) return configured.replace(/\/$/, '');
  if (pageOrigin && !/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(pageOrigin)) {
    return pageOrigin.replace(/\/$/, '');
  }
  return LOOPBACK_RELAY_URL;
}

/** `foundry.unwhelm.net` and `localhost:30000` become origins. The relay matches the origin, not the label. */
export function normalizeFoundryWorldAddress(raw: string): string {
  const text = String(raw ?? '').trim();
  if (!text) throw new Error('Enter the Foundry world address.');
  const hasScheme = /^https?:\/\//i.test(text);
  const candidate = hasScheme
    ? text
    : `${/^(localhost|127\.0\.0\.1)(:|\/|$)/i.test(text) ? 'http' : 'https'}://${text}`;
  let url: URL;
  try {
    url = new URL(candidate);
  } catch {
    throw new Error('Enter a full Foundry world address, such as https://foundry.unwhelm.net.');
  }
  if (url.username || url.password || url.search || url.hash) {
    throw new Error('Enter a Foundry world address with no user, password, query, or fragment.');
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new Error('Enter an http or https Foundry world address.');
  }
  if (url.pathname !== '/' && url.pathname !== '') {
    throw new Error('Enter the Foundry world address without a path.');
  }
  return url.origin;
}

/** Fetch one static asset from the connected Foundry origin through the relay (no CORS on the browser). */
export async function foundryRelayFetchAsset(
  relayUrl: string,
  origin: string,
  code: string,
  path: string,
  fetchImpl: typeof fetch = fetch,
): Promise<{ mime: string; data: string }> {
  const base = relayUrl.trim().replace(/\/$/, '');
  const world = normalizeFoundryWorldAddress(origin);
  if (!base || !code.trim() || !path.trim()) throw new Error('The Foundry world did not answer.');
  let response: Response;
  try {
    response = await fetchImpl(`${base}${RELAY_ASSET}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ origin: world, code: code.trim(), path }),
    });
  } catch {
    throw new Error('The Foundry world did not answer.');
  }
  if (response.status === 401 || response.status === 403) throw new Error('Connection code rejected.');
  if (!response.ok) throw new Error('The Foundry world did not answer.');
  try {
    const body = (await response.json()) as { mime?: unknown; data?: unknown };
    if (typeof body.mime !== 'string' || typeof body.data !== 'string') {
      throw new Error('shape');
    }
    return { mime: body.mime, data: body.data };
  } catch {
    throw new Error('The Foundry world did not answer.');
  }
}

/** Read one list or one actor from the relay. The relay does not fetch `origin`. */
export async function foundryRelayRead<T>(
  relayUrl: string,
  origin: string,
  code: string,
  op: 'list' | 'actor',
  actorId?: string,
): Promise<T> {
  const base = relayUrl.trim().replace(/\/$/, '');
  const world = normalizeFoundryWorldAddress(origin);
  if (!base) throw new Error('Enter the Foundry world address.');
  if (!code.trim()) throw new Error('Enter the connection code.');
  const path = op === 'list' ? RELAY_CHARACTERS : RELAY_ACTOR;
  let response: Response;
  try {
    response = await fetch(`${base}${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        origin: world,
        code: code.trim(),
        ...(actorId ? { actorId } : {}),
      }),
    });
  } catch {
    throw new Error('The Foundry world did not answer.');
  }
  if (response.status === 401 || response.status === 403) throw new Error('Connection code rejected.');
  if (!response.ok) throw new Error('The Foundry world did not answer.');
  try {
    return (await response.json()) as T;
  } catch {
    throw new Error('The Foundry world did not answer.');
  }
}

export async function foundryRelayApply(
  relayUrl: string,
  origin: string,
  code: string,
  actorId: string,
  changes: unknown[],
): Promise<{ applied?: number }> {
  const base = relayUrl.trim().replace(/\/$/, '');
  const world = normalizeFoundryWorldAddress(origin);
  if (!base) throw new Error('Enter the Foundry world address.');
  if (!code.trim()) throw new Error('Enter the connection code.');
  let response: Response;
  try {
    response = await fetch(`${base}${RELAY_APPLY}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ origin: world, code: code.trim(), actorId, changes }),
    });
  } catch {
    throw new Error('The Foundry world did not answer.');
  }
  if (response.status === 401 || response.status === 403) throw new Error('Connection code rejected.');
  if (!response.ok) throw new Error('The Foundry world did not answer.');
  try {
    return (await response.json()) as { applied?: number };
  } catch {
    throw new Error('The Foundry world did not answer.');
  }
}

const RELAY_LINK_KEY = 'wgui-foundry-relay-link';

export function readFoundryRelayLink(): { origin: string; code: string } | null {
  try {
    const raw = localStorage.getItem(RELAY_LINK_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { origin?: unknown; code?: unknown };
    if (typeof parsed.origin !== 'string' || typeof parsed.code !== 'string') return null;
    if (!parsed.origin.trim() || parsed.code.trim().length < 16) return null;
    return { origin: parsed.origin, code: parsed.code };
  } catch {
    return null;
  }
}

export function writeFoundryRelayLink(origin: string, code: string) {
  localStorage.setItem(RELAY_LINK_KEY, JSON.stringify({ origin, code }));
}

async function relayPost<T>(relayUrl: string, path: string, body: Record<string, unknown>, signal?: AbortSignal): Promise<T> {
  const base = relayUrl.trim().replace(/\/$/, '');
  let response: Response;
  try {
    response = await fetch(`${base}${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
      signal,
    });
  } catch (error) {
    if (signal?.aborted) throw error;
    throw new Error('The Foundry world did not answer.');
  }
  if (response.status === 401 || response.status === 403) throw new Error('Connection code rejected.');
  if (!response.ok) throw new Error("Wanderer's Guide did not answer.");
  return (await response.json()) as T;
}

export function foundryRelayInbox<T>(relayUrl: string, origin: string, code: string, signal?: AbortSignal): Promise<T> {
  return relayPost(relayUrl, RELAY_INBOX, { origin: normalizeFoundryWorldAddress(origin), code: code.trim() }, signal);
}

export function foundryRelayInboxResult(
  relayUrl: string,
  origin: string,
  code: string,
  body: { requestId: string; ok: boolean; encounterId?: number; message?: string; linkedActorIds?: string[] },
): Promise<{ ok?: boolean }> {
  return relayPost(relayUrl, RELAY_INBOX_RESULT, {
    origin: normalizeFoundryWorldAddress(origin),
    code: code.trim(),
    ...body,
  });
}

/** Classify one actor. Name and level are copied when they are already a string and a number. Everything else is kept verbatim or dropped with a reason. */
export function planSinglePc(actor: ActorSource, worldId: string): SinglePcPlan {
  const actorId = typeof actor._id === 'string' ? actor._id : typeof actor.id === 'string' ? actor.id : '';
  if (!actorId) throw new Error('This actor has no id.');
  if (!worldId) throw new Error('This world has no id.');

  const rows: CoverageRow[] = [];
  const leftovers: Record<string, unknown> = {};
  let name: string | null = null;
  let level: number | null = null;

  walk(actor, '', (path, value) => {
    if (path === '_id' || path === 'id') return;
    if (path === 'name') {
      if (typeof value === 'string' && value.trim()) {
        name = value.trim();
        rows.push({ path, status: 'mapped', reason: 'actor name' });
      } else {
        rows.push({ path, status: 'leftover-preserved', reason: 'not interpreted' });
        leftovers[path] = value ?? null;
      }
      return;
    }
    if (path === 'system.details.level.value') {
      if (typeof value === 'number' && Number.isFinite(value)) {
        level = value;
        rows.push({ path, status: 'mapped', reason: 'actor level' });
      } else {
        rows.push({ path, status: 'leftover-preserved', reason: 'not interpreted' });
        leftovers[path] = value ?? null;
      }
      return;
    }
    if (path === DROPPED_PREFIX || path.startsWith(`${DROPPED_PREFIX}.`)) {
      rows.push({ path, status: 'dropped', reason: 'biography and GM notes are omitted' });
      return;
    }
    rows.push({ path, status: 'leftover-preserved', reason: 'not interpreted' });
    leftovers[path] = value ?? null;
  });

  if (!rows.some((row) => row.path === 'name')) {
    rows.push({ path: 'name', status: 'unresolved', reason: 'actor name is missing' });
  }
  if (!rows.some((row) => row.path === 'system.details.level.value')) {
    rows.push({ path: 'system.details.level.value', status: 'unresolved', reason: 'actor level is missing' });
  }

  const counts: SinglePcPlan['counts'] = { mapped: 0, included: 0, unresolved: 0, 'leftover-preserved': 0, dropped: 0 };
  for (const row of rows) counts[row.status] += 1;
  if (rows.some((row) => row.status === 'dropped' && !row.reason)) {
    throw new Error('A dropped path has no reason.');
  }
  return {
    name,
    level,
    worldId,
    actorId,
    rows,
    leftovers,
    counts,
  };
}

function walk(value: unknown, path: string, visit: (path: string, value: unknown) => void): void {
  if (Array.isArray(value)) {
    if (value.length === 0 && path) visit(path, value);
    value.forEach((entry, index) => walk(entry, path ? `${path}[${index}]` : `[${index}]`, visit));
    return;
  }
  if (value !== null && typeof value === 'object') {
    const entries = Object.entries(value);
    if (entries.length === 0 && path) visit(path, value);
    for (const [key, entry] of entries) {
      walk(entry, path ? `${path}.${key}` : key, visit);
    }
    return;
  }
  if (path) visit(path, value);
}

export function foundryMeta(plan: SinglePcPlan, previous: Record<string, unknown> | null | undefined) {
  const prev = previous ?? {};
  const prevFoundry =
    prev.foundry && typeof prev.foundry === 'object' ? (prev.foundry as Record<string, unknown>) : {};
  return {
    ...prev,
    foundry: {
      ...prevFoundry,
      worldId: plan.worldId,
      actorId: plan.actorId,
      // The relay sends a complete snapshot. Keeping old keys leaves stale
      // values visible after they have been removed from the Foundry actor.
      leftovers: plan.leftovers,
      ledger: plan.rows,
    },
  };
}

export type FoundryLinkedCharacter = {
  id: number;
  name: string;
  meta_data?: Record<string, unknown> | null;
};

/** Match only when both the Foundry world id and the actor id are present and equal. */
export function findImportedCharacter<T extends { meta_data?: unknown }>(
  characters: readonly T[],
  worldId: string,
  actorId: string,
): T | undefined {
  if (!worldId || !actorId) return undefined;
  return characters.find((character) => {
    const meta = character.meta_data;
    if (!meta || typeof meta !== 'object') return undefined;
    const foundry = (meta as { foundry?: { worldId?: unknown; actorId?: unknown } }).foundry;
    return foundry?.worldId === worldId && foundry?.actorId === actorId;
  });
}

export const CREATE_REQUIRES_NAME_AND_LEVEL =
  'Import needs a string name and a numeric level to create a character.';

export type ImportWrite =
  | { action: 'reject'; message: string }
  | { action: 'create'; body: Record<string, unknown>; messageName: string }
  | { action: 'update'; body: Record<string, unknown>; messageName: string };

/**
 * Create needs a nonempty string name and a finite numeric level.
 * An existing world+actor match may update with either field absent.
 * The update body carries id, optional name, optional level, and meta_data only.
 */
export function planImportWrite(plan: SinglePcPlan, previous: FoundryLinkedCharacter | undefined): ImportWrite {
  if (!previous && (plan.name == null || plan.level == null)) {
    return { action: 'reject', message: CREATE_REQUIRES_NAME_AND_LEVEL };
  }
  if (previous) {
    const body: Record<string, unknown> = {
      id: previous.id,
      meta_data: foundryMeta(plan, previous.meta_data ?? undefined),
    };
    if (plan.name) body.name = plan.name;
    if (plan.level != null) body.level = plan.level;
    return { action: 'update', body, messageName: plan.name ?? previous.name };
  }
  return {
    action: 'create',
    body: {
      name: plan.name,
      level: plan.level,
      meta_data: foundryMeta(plan, { reset_hp: true }),
      details: {},
    },
    messageName: plan.name ?? 'character',
  };
}
