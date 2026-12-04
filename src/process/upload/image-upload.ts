import { makeRequest } from "@requests/request-manager";
import { phase1Request } from '../../pages/phase1/phase1-api';
import { artUploadCategory, isSiteRelativeArtPath, publicArtSrc } from "@utils/public-art-url";

export async function uploadImage(file: File, category: string): Promise<string> {
  const result = await makeRequest<{ url: string } | null>('upload-public-file', {
    data: (await toBase64(file)).split(';base64,')[1],
    category: category,
    type: file.type.split('/')[1],
  });
  return result?.url ?? '';
}

/**
 * Same upload as uploadImage, but a rejection reaches the caller.
 *
 * uploadImage goes through makeRequest, which returns null for an HTTP error response
 * and only writes its body to the console, so every refusal looks like "no URL".
 * This one goes through phase1Request, which reads the edge function's own message
 * (for example the reason upload-public-file refused the file) and throws it as
 * "upload-public-file: <message>". Callers show that message instead of a generic one.
 */
export async function uploadImageStrict(file: File, category: string): Promise<string> {
  const result = await phase1Request<{ url?: unknown } | null>('upload-public-file', {
    data: bytesToBase64(new Uint8Array(await file.arrayBuffer())),
    category: category,
    type: file.type.split('/')[1],
  });
  if (typeof result?.url !== 'string' || !result.url) throw new Error('upload-public-file: the upload succeeded but returned no URL');
  return result.url;
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 8192) binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return btoa(binary);
}

/** Ordinary image picker convenience; never use this best-effort fallback for campaign copies. */
export async function persistPublicArtUrl(raw: string, category?: string): Promise<string> {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  if (!isSiteRelativeArtPath(trimmed)) return trimmed;
  const absolute = publicArtSrc(trimmed);
  const bucket = category ?? artUploadCategory(trimmed);
  try {
    const response = await fetch(absolute, { mode: 'cors', credentials: 'omit', referrerPolicy: 'no-referrer' });
    if (!response.ok) return absolute;
    const blob = await response.blob();
    const header = blob.type.split(';')[0]?.trim().toLowerCase() ?? '';
    const type = header === 'image/png' || header === 'image/jpeg' || header === 'image/webp' ? header : '';
    if (!type) return absolute;
    const extension = type === 'image/jpeg' ? 'jpg' : type.split('/')[1];
    const uploaded = await uploadImage(new File([blob], `art.${extension}`, { type }), bucket);
    return uploaded || absolute;
  } catch {
    return absolute;
  }
}

const toBase64 = (file: File): Promise<string> =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.readAsDataURL(file);
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = reject;
  });
