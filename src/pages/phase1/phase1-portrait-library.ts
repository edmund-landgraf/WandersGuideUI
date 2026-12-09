import type { ShippedPortrait } from '@utils/portrait-images';

export type DateSort = 'newest' | 'oldest' | 'default';
export type NameSort = 'az' | 'neither' | 'default';

export type PortraitTile = ShippedPortrait & { origin: 'shipped' | 'bucket'; previewUrl?: string; description?: string };

/** Two or three lines in a hover tip. */
export const PORTRAIT_DESCRIPTION_MAX = 240;

export function portraitNote(metadata: unknown): { name?: string; description?: string } {
  if (!metadata || typeof metadata !== 'object') return {};
  const record = metadata as { name?: unknown; description?: unknown };
  const name = typeof record.name === 'string' ? record.name.trim().slice(0, 80) : '';
  const description = typeof record.description === 'string' ? record.description.trim().slice(0, PORTRAIT_DESCRIPTION_MAX) : '';
  return { name: name || undefined, description: description || undefined };
}

export function sortPortraitTiles(items: PortraitTile[], dateSort: DateSort, nameSort: NameSort): PortraitTile[] {
  const copy = items.slice();
  if (dateSort === 'default' && nameSort !== 'az') return copy;
  const byName = (a: PortraitTile, b: PortraitTile) =>
    (a.name ?? '').localeCompare(b.name ?? '', undefined, { sensitivity: 'base' }) || a.url.localeCompare(b.url);
  if (dateSort === 'default') return copy.sort(byName);
  copy.sort((a, b) => {
    const missingA = !Number.isFinite(a.addedAt);
    const missingB = !Number.isFinite(b.addedAt);
    if (missingA || missingB) {
      if (missingA && missingB) return nameSort === 'az' ? byName(a, b) : 0;
      return missingA ? 1 : -1;
    }
    const delta = dateSort === 'oldest' ? a.addedAt - b.addedAt : b.addedAt - a.addedAt;
    if (delta !== 0) return delta;
    return nameSort === 'az' ? byName(a, b) : 0;
  });
  return copy;
}

/** True when the URL is an object in this user's portraits folder, not a shipped file or portraits/default. */
export function isOwnPortraitUrl(url: string, userId: string | undefined): boolean {
  if (!userId || !url) return false;
  let pathname = url;
  try {
    pathname = new URL(url, 'https://portraits.local').pathname;
  } catch {
    return false;
  }
  let decoded = pathname;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    decoded = pathname;
  }
  const marker = `/object/public/portraits/${userId}/`;
  const storage = decoded.includes(marker);
  const direct = decoded.includes(`/portraits/${userId}/`) && decoded.includes('/storage/');
  return (storage || direct) && !decoded.includes('/portraits/default/');
}

export function ownPortraitPath(url: string, userId: string): string | null {
  if (!isOwnPortraitUrl(url, userId)) return null;
  let pathname = url;
  try {
    pathname = decodeURIComponent(new URL(url, 'https://portraits.local').pathname);
  } catch {
    return null;
  }
  const marker = `/portraits/${userId}/`;
  const index = pathname.indexOf(marker);
  if (index < 0) return null;
  return `${userId}/${pathname.slice(index + marker.length)}`;
}

const PORTRAIT_NAMES = 'wgui-added-portrait-names';

export function readAddedPortraitNames(): Record<string, string> {
  try {
    const parsed = JSON.parse(localStorage.getItem(PORTRAIT_NAMES) || '{}') as unknown;
    if (!parsed || typeof parsed !== 'object') return {};
    return Object.fromEntries(Object.entries(parsed).filter((entry): entry is [string, string] => typeof entry[1] === 'string'));
  } catch {
    return {};
  }
}

export function writeAddedPortraitName(path: string, name: string) {
  const names = readAddedPortraitNames();
  const trimmed = name.trim();
  if (trimmed) names[path] = trimmed;
  else delete names[path];
  localStorage.setItem(PORTRAIT_NAMES, JSON.stringify(names));
}

export function forgetAddedPortraitName(path: string) {
  const names = readAddedPortraitNames();
  delete names[path];
  localStorage.setItem(PORTRAIT_NAMES, JSON.stringify(names));
}

export function bucketPortraitTile(
  file: { name: string; created_at?: string | null },
  publicUrl: string,
): PortraitTile | null {
  if (!file.name || file.name.startsWith('.')) return null;
  const created = file.created_at ? Date.parse(file.created_at) : Number.NaN;
  const base = file.name.replace(/\.[^.]+$/, '').replace(/[-_]+/g, ' ').trim();
  return {
    name: base.replace(/\b\w/g, (letter) => letter.toUpperCase()) || file.name,
    url: publicUrl,
    source: 'Your uploads',
    origin: 'bucket',
    addedAt: Number.isFinite(created) ? created : Number.NaN,
  };
}
