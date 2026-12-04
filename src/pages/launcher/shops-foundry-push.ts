/** Production AMBA (session cookie host). Same registrable domain as wgui.wandersguide.site, so Lax cookies attach on credentialed fetch. */
export const DEFAULT_AMBA_ORIGIN = 'https://amba.wandersguide.site';
/** Local AdventureMakerByAct Vite UI (proxies `/api` to the API on 3101). */
export const LOCAL_AMBA_ORIGIN = 'http://localhost:5190';

/** AMBA leases shop delivery for 60s; keep polling past that while GM import may still run. */
export const SHOP_PUSH_POLL_MS = 90_000;

export type ShopFoundryPushResult = {
  ok: boolean;
  folder?: { id?: string | null; name?: string | null } | null;
  items?: { action?: string }[];
  errors?: string[];
};

export type ShopFoundryPushStatus = {
  id: string;
  status: 'queued' | 'done';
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
  if (location && isLoopbackHost(location.hostname)) {
    return LOCAL_AMBA_ORIGIN;
  }
  return DEFAULT_AMBA_ORIGIN;
}

function shopPushPath(id?: string) {
  return id ? `/api/foundry/shop-pushes/${encodeURIComponent(id)}` : '/api/foundry/shop-pushes';
}

export function shopPushRequestUrl(id?: string, env: Record<string, string | undefined> = import.meta.env as Record<string, string | undefined>) {
  return `${ambaApiOrigin(env)}${shopPushPath(id)}`;
}

async function readError(response: Response) {
  const body = await response.json().catch(() => ({ error: response.statusText }));
  const error = typeof body?.error === 'string' ? body.error.trim() : '';
  if (response.status === 401) {
    if (error && error !== 'Not authenticated' && error !== 'Session expired') return error;
    return 'Sign in to AMBA with Foundry paired, then try again.';
  }
  if (error) return error;
  return response.statusText || 'Could not reach AMBA.';
}

function sleep(ms: number) {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}

export function shopPushResultFailed(status: ShopFoundryPushStatus): boolean {
  const result = status.result;
  if (result?.ok === false) return true;
  if ((result?.errors ?? []).length > 0) return true;
  return false;
}

export function formatShopPushResult(status: ShopFoundryPushStatus) {
  const result = status.result;
  if (!result && status.status === 'queued') return 'Waiting for the paired Foundry world…';
  const folder = result?.folder?.name || status.folder;
  const created = (result?.items ?? []).filter((row) => row.action === 'created').length;
  const updated = (result?.items ?? []).filter((row) => row.action === 'updated').length;
  const skipped = (result?.items ?? []).filter((row) => row.action === 'skipped' || row.action === 'unchanged').length;
  const errors = result?.errors ?? [];
  const parts = [
    folder ? `Folder ${folder}` : '',
    created ? `${created} created` : '',
    updated ? `${updated} updated` : '',
    skipped ? `${skipped} skipped` : '',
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
  const created = await fetchImpl(shopPushRequestUrl(), {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ manifest }),
    signal,
  });
  if (!created.ok) throw new Error(await readError(created));
  const queued = (await created.json()) as ShopFoundryPushStatus;
  const started = Date.now();
  while (Date.now() - started < SHOP_PUSH_POLL_MS) {
    if (signal?.aborted) throw new Error('Push cancelled.');
    const poll = await fetchImpl(shopPushRequestUrl(queued.id), { credentials: 'include', signal });
    if (!poll.ok) throw new Error(await readError(poll));
    const status = (await poll.json()) as ShopFoundryPushStatus;
    if (status.status === 'done') return status;
    await wait(1000);
  }
  throw new Error('Foundry did not pick up this shop. Check that AMBA is paired and the GM client is open.');
}