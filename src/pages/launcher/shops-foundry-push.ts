const DEFAULT_AMBA_ORIGIN = 'https://amba.unwhelm.online';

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

export function ambaApiOrigin(env: Record<string, string | undefined> = import.meta.env as Record<string, string | undefined>) {
  const configured = env.VITE_AMBA_ORIGIN?.trim() || env.VITE_AMBA_API_ORIGIN?.trim();
  if (configured) return configured.replace(/\/$/, '').replace(/\/api\/v1$/i, '').replace(/\/api$/i, '');
  return DEFAULT_AMBA_ORIGIN;
}

function shopPushUrl(id?: string) {
  const path = id ? `/api/foundry/shop-pushes/${encodeURIComponent(id)}` : '/api/foundry/shop-pushes';
  return `${ambaApiOrigin()}${path}`;
}

async function readError(response: Response) {
  const body = await response.json().catch(() => ({ error: response.statusText }));
  const error = typeof body?.error === 'string' ? body.error : response.statusText;
  if (response.status === 401) return 'Sign in to AMBA with Foundry paired, then try again.';
  return error || 'Could not reach AMBA.';
}

function sleep(ms: number) {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}

export function formatShopPushResult(status: ShopFoundryPushStatus) {
  const result = status.result;
  if (!result && status.status === 'queued') return 'Waiting for the paired Foundry world…';
  const folder = result?.folder?.name || status.folder;
  const created = (result?.items ?? []).filter((row) => row.action === 'created').length;
  const updated = (result?.items ?? []).filter((row) => row.action === 'updated').length;
  const errors = result?.errors ?? [];
  const parts = [
    folder ? `Folder ${folder}` : 'Imported',
    created ? `${created} created` : '',
    updated ? `${updated} updated` : '',
  ].filter(Boolean);
  if (errors.length) return `${parts.join('. ')}. ${errors.join('; ')}`;
  if (result && result.ok === false) return `${parts.join('. ') || 'Import failed'}.`;
  return parts.join('. ') || 'Pushed to Foundry.';
}

export async function pushShopManifestToFoundry(
  manifest: unknown,
  fetchImpl: typeof fetch = fetch,
  wait = sleep,
): Promise<ShopFoundryPushStatus> {
  const created = await fetchImpl(shopPushUrl(), {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ manifest }),
  });
  if (!created.ok) throw new Error(await readError(created));
  const queued = (await created.json()) as ShopFoundryPushStatus;
  const started = Date.now();
  while (Date.now() - started < 30_000) {
    const poll = await fetchImpl(shopPushUrl(queued.id), { credentials: 'include' });
    if (!poll.ok) throw new Error(await readError(poll));
    const status = (await poll.json()) as ShopFoundryPushStatus;
    if (status.status === 'done') return status;
    await wait(1000);
  }
  throw new Error('Foundry did not pick up this shop. Check that AMBA is paired and the GM client is open.');
}
