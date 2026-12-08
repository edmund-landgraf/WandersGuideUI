/**
 * Production AMBA API. amba.wandersguide.site serves only the AMBA web app (its /api
 * answers with index.html), so a deployed page pushes here. A local page pushes to
 * local AMBA. Set VITE_AMBA_ORIGIN to switch either way.
 * The call is cross-site, so WGUI authenticates with its Supabase session JWT
 * (Authorization: Bearer) instead of relying on a third-party AMBA cookie.
 */
export const DEFAULT_AMBA_ORIGIN = 'https://amba.unwhelm.online';
/** Local AdventureMakerByAct Vite UI (proxies `/api` to the API on 3101). */
export const LOCAL_AMBA_ORIGIN = 'http://localhost:5190';

/** How long a push may stay queued (no GM client picked it up) before WGUI stops waiting. */
export const SHOP_PUSH_POLL_MS = 90_000;
/** Once Foundry has taken a push, wait this long for the import result (AMBA marks it lost after 5 minutes). */
export const SHOP_PUSH_IMPORT_MS = 5 * 60_000 + 15_000;

export const SHOP_PUSH_LOST_MESSAGE = 'AMBA lost this push (it restarted or the push expired). Push again.';
export const SHOP_PUSH_NO_REPORT_MESSAGE =
  'Foundry took this shop but did not report back. Check Player Purchases in Foundry before you push again.';
export const SHOP_PUSH_NOT_PICKED_UP_MESSAGE =
  'Foundry has not picked up this shop yet. AMBA keeps it queued for 10 minutes: open the paired world as GM with AMBA Bridge enabled and it imports then.';

export type ShopFoundryPushResult = {
  ok: boolean;
  folder?: { id?: string | null; name?: string | null } | null;
  items?: { action?: string }[];
  errors?: string[];
  actor?: { id?: string | null; name?: string | null; action?: string; items?: number } | null;
};

export type ShopFoundryPushStatus = {
  id: string;
  status: 'queued' | 'taken' | 'done' | 'lost';
  folder: string;
  title: string;
  result?: ShopFoundryPushResult;
};

function normalizeAmbaOrigin(origin: string) {
  return origin.replace(/\/$/, '').replace(/\/api\/v1$/i, '').replace(/\/api$/i, '');
}

function isLoopbackHost(hostname: string) {
  return hostname === 'localhost' || hostname === '127.0.0.1';
}

export function ambaApiOrigin(
  env: Record<string, string | undefined> = import.meta.env as Record<string, string | undefined>,
  location: Pick<Location, 'hostname'> | null | undefined = typeof window !== 'undefined' ? window.location : undefined,
) {
  const configured = env.VITE_AMBA_ORIGIN?.trim() || env.VITE_AMBA_API_ORIGIN?.trim();
  if (configured) return normalizeAmbaOrigin(configured);
  if (location && isLoopbackHost(location.hostname)) return LOCAL_AMBA_ORIGIN;
  return DEFAULT_AMBA_ORIGIN;
}

function shopPushPath(id?: string) {
  return id ? `/api/foundry/shop-pushes/${encodeURIComponent(id)}` : '/api/foundry/shop-pushes';
}

export function shopPushRequestUrl(id?: string, env: Record<string, string | undefined> = import.meta.env as Record<string, string | undefined>) {
  return `${ambaApiOrigin(env)}${shopPushPath(id)}`;
}

async function readError(response: Response, polling = false) {
  const body = await response.json().catch(() => ({ error: response.statusText }));
  const error = typeof body?.error === 'string' ? body.error.trim() : '';
  const code = typeof body?.code === 'string' ? body.code : '';
  if (polling && response.status === 404) return SHOP_PUSH_LOST_MESSAGE;
  if (code === 'not_paired') return error || 'Your Foundry world is not paired with AMBA.';
  if (response.status === 401) {
    if (error && error !== 'Not authenticated' && error !== 'Session expired') return error;
    return 'Sign in to WGUI, then try again.';
  }
  if (error) return error;
  return response.statusText || 'Could not reach AMBA.';
}

/** Current WGUI Supabase access token, or null when signed out. */
async function currentAccessToken(): Promise<string | null> {
  try {
    const { supabase } = await import('../../supabase-client');
    const { data } = await supabase.auth.getSession();
    let session = data.session;
    if (session && (session.expires_at ?? 0) * 1000 < Date.now() + 60_000) {
      const refreshed = await supabase.auth.refreshSession();
      session = refreshed.data.session ?? session;
    }
    return session?.access_token ?? null;
  } catch {
    return null;
  }
}

function authInit(token: string | null): Pick<RequestInit, 'credentials' | 'headers'> {
  // With a WGUI token, no AMBA cookie is needed. Without one, fall back to an AMBA session cookie.
  return token
    ? { credentials: 'omit', headers: { Authorization: `Bearer ${token}` } }
    : { credentials: 'include', headers: {} };
}

function sleep(ms: number) {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}

export function shopPushResultFailed(status: ShopFoundryPushStatus): boolean {
  const result = status.result;
  if (status.status === 'lost') return true;
  if (result?.ok === false) return true;
  if ((result?.errors ?? []).length > 0) return true;
  return false;
}

export type ShopSkippedLine = { name?: string; status?: string };

/** Lines the manifest left out because they had no Foundry catalog match. */
export function shopManifestSkipped(manifest: unknown): ShopSkippedLine[] {
  const skipped = (manifest as { skipped?: unknown } | null)?.skipped;
  return Array.isArray(skipped) ? skipped.filter((row): row is ShopSkippedLine => !!row && typeof row === 'object') : [];
}

function skippedSuffix(skipped: ShopSkippedLine[] | undefined) {
  const names = (skipped ?? []).map((row) => row.name?.trim()).filter(Boolean);
  return names.length ? ` Not sent (no Foundry match): ${names.join(', ')}.` : '';
}

export function formatShopPushResult(status: ShopFoundryPushStatus, skipped?: ShopSkippedLine[]) {
  return formatShopPushResultCore(status) + (status.status === 'done' ? skippedSuffix(skipped) : '');
}

function formatShopPushResultCore(status: ShopFoundryPushStatus) {
  const result = status.result;
  if (!result && status.status === 'queued') return 'Waiting for the paired Foundry world…';
  if (!result && status.status === 'taken') return 'Foundry is importing…';
  if (!result && status.status === 'lost') return SHOP_PUSH_NO_REPORT_MESSAGE;
  const folder = result?.folder?.name || status.folder;
  const created = (result?.items ?? []).filter((row) => row.action === 'created').length;
  const updated = (result?.items ?? []).filter((row) => row.action === 'updated').length;
  const skipped = (result?.items ?? []).filter((row) => row.action === 'skipped' || row.action === 'unchanged').length;
  const errors = result?.errors ?? [];
  const actorAction = result?.actor?.action;
  const held = result?.actor?.items;
  const heldLabel = typeof held === 'number' ? ` (${held} in the actor)` : '';
  const actorLabel = actorAction === 'created'
    ? `Loot actor created${heldLabel}`
    : actorAction === 'updated'
      ? `Loot actor updated${heldLabel}`
      : actorAction === 'deleted'
        ? 'Loot actor deleted'
        : actorAction === 'missing'
          ? 'No loot actor for this shop'
          : '';
  const parts = [
    folder ? `Folder ${folder}` : '',
    created ? `${created} created` : '',
    updated ? `${updated} updated` : '',
    skipped ? `${skipped} skipped` : '',
    actorLabel,
  ].filter(Boolean);
  const summary = parts.join('. ');
  if (errors.length) {
    const lead = result?.ok === false ? 'Import failed.' : (summary || 'Import finished.');
    return `${lead} ${errors.join('; ')}`;
  }
  if (result?.ok === false) return summary ? `Import failed. ${summary}` : 'Import failed.';
  return summary || 'Pushed to Foundry.';
}

export type PushShopManifestOptions = {
  fetchImpl?: typeof fetch;
  wait?: (ms: number) => Promise<void>;
  signal?: AbortSignal;
  /** Defaults to the signed-in WGUI Supabase session. */
  getAccessToken?: () => Promise<string | null>;
  /** Called with each non-final status while WGUI waits. */
  onStatus?: (status: ShopFoundryPushStatus) => void;
  now?: () => number;
};

export async function pushShopManifestToFoundry(
  manifest: unknown,
  fetchOrOptions: typeof fetch | PushShopManifestOptions = fetch,
  legacyWait?: (ms: number) => Promise<void>,
): Promise<ShopFoundryPushStatus> {
  const options: PushShopManifestOptions = typeof fetchOrOptions === 'function'
    ? { fetchImpl: fetchOrOptions, wait: legacyWait }
  : fetchOrOptions;
  const fetchImpl = options.fetchImpl ?? fetch;
  const wait = options.wait ?? sleep;
  const signal = options.signal;
  const now = options.now ?? Date.now;
  const token = await (options.getAccessToken ?? currentAccessToken)();
  const auth = authInit(token);
  // `manifest` is the same object the dialog stringifies for Copy. No second payload shape.
  const created = await fetchImpl(shopPushRequestUrl(), {
    method: 'POST',
    credentials: auth.credentials,
    headers: { 'Content-Type': 'application/json', ...auth.headers },
    body: JSON.stringify({ manifest }),
    signal,
  });
  if (!created.ok) throw new Error(await readError(created));
  const queued = (await created.json()) as ShopFoundryPushStatus;
  options.onStatus?.({ ...queued, status: 'queued' });
  const started = now();
  let takenAt: number | null = null;
  for (;;) {
    if (signal?.aborted) throw new Error('Push cancelled.');
    const poll = await fetchImpl(shopPushRequestUrl(queued.id), { credentials: auth.credentials, headers: auth.headers, signal });
    if (!poll.ok) throw new Error(await readError(poll, true));
    const status = (await poll.json()) as ShopFoundryPushStatus;
    if (status.status === 'done' || status.status === 'lost') return status;
    options.onStatus?.(status);
    if (status.status === 'taken') {
      takenAt ??= now();
      if (now() - takenAt >= SHOP_PUSH_IMPORT_MS) return { ...status, status: 'lost' };
    } else if (now() - started >= SHOP_PUSH_POLL_MS) {
      throw new Error(SHOP_PUSH_NOT_PICKED_UP_MESSAGE);
    }
    await wait(1000);
  }
}