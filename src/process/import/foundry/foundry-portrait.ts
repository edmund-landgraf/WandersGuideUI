import { phase1Request } from '@pages/phase1/phase1-api';
import { internalStorageHost, isSiteRelativeArtPath } from '@utils/public-art-url';
import { foundryRelayFetchAsset, normalizeFoundryWorldAddress } from './single-pc';

const PORTRAIT_MIME = new Set(['image/png', 'image/jpeg', 'image/webp']);
const MAX_BYTES = 2 * 1024 * 1024;

export function isStoredPublicPortrait(value: string | null | undefined): boolean {
  const trimmed = value?.trim() ?? '';
  if (!trimmed || !isSiteRelativeArtPath(trimmed)) {
    try {
      const url = new URL(trimmed);
      return internalStorageHost(url.hostname) && url.pathname.includes('/storage/v1/object/public/');
    } catch {
      return false;
    }
  }
  return true;
}

function assetPathOnOrigin(absoluteUrl: string, foundryOrigin: string): string | null {
  try {
    const asset = new URL(absoluteUrl);
    const world = new URL(normalizeFoundryWorldAddress(foundryOrigin));
    if (asset.origin !== world.origin) return null;
    return `${asset.pathname}${asset.search}`;
  } catch {
    return null;
  }
}

async function readRemotePortrait(
  url: string,
  fetchImpl: typeof fetch,
): Promise<{ bytes: Uint8Array; mime: string } | null> {
  let response: Response;
  try {
    response = await fetchImpl(url, {
      mode: 'cors',
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
      redirect: 'error',
      cache: 'no-store',
    });
  } catch {
    return null;
  }
  if (!response.ok) return null;
  const mime = (response.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase();
  if (!PORTRAIT_MIME.has(mime)) return null;
  const length = Number(response.headers.get('content-length'));
  if (Number.isFinite(length) && length > MAX_BYTES) return null;
  const buffer = await response.arrayBuffer();
  if (buffer.byteLength > MAX_BYTES || buffer.byteLength === 0) return null;
  return { bytes: new Uint8Array(buffer), mime };
}

export type FoundryPortraitPersistOptions = {
  accessToken?: string;
  relayUrl?: string;
  foundryOrigin?: string;
  code?: string;
  fetchImpl?: typeof fetch;
};

/**
 * Copy a Foundry-hosted portrait into public storage so the sheet can load it
 * (Foundry worlds usually omit CORS). Falls back to the original URL on failure.
 */
export async function persistFoundryPortraitUrl(
  remoteUrl: string,
  options: FoundryPortraitPersistOptions = {},
): Promise<string> {
  const trimmed = remoteUrl.trim();
  if (!trimmed || isStoredPublicPortrait(trimmed)) return trimmed;

  const fetchImpl = options.fetchImpl ?? fetch;
  let payload = await readRemotePortrait(trimmed, fetchImpl);

  if (!payload && options.relayUrl && options.foundryOrigin && options.code?.trim()) {
    const path = assetPathOnOrigin(trimmed, options.foundryOrigin);
    if (path) {
      try {
        const relay = await foundryRelayFetchAsset(
          options.relayUrl,
          options.foundryOrigin,
          options.code,
          path,
          fetchImpl,
        );
        const bytes = Uint8Array.from(atob(relay.data), (c) => c.charCodeAt(0));
        if (bytes.byteLength > 0 && bytes.byteLength <= MAX_BYTES && PORTRAIT_MIME.has(relay.mime)) {
          payload = { bytes, mime: relay.mime };
        }
      } catch {
        payload = null;
      }
    }
  }

  if (!payload) return trimmed;

  try {
    let binary = '';
    for (let i = 0; i < payload.bytes.length; i += 8192) {
      binary += String.fromCharCode(...payload.bytes.subarray(i, i + 8192));
    }
    const result = await phase1Request<{ url?: unknown }>(
      'upload-public-file',
      { data: btoa(binary), category: 'portraits', type: payload.mime.split('/')[1] },
      options.accessToken,
    );
    if (typeof result?.url === 'string' && result.url) return result.url;
  } catch {
    /* keep remote URL */
  }
  return trimmed;
}