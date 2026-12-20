import gitShas from 'virtual:wgui-git-shas';

/** Cache-bust query used when checking a just-deployed patch. The app never reads it. */
export const HOTPATCH_PARAM = 'hotpatch';

export function runningGitShas(): string[] {
  return Array.isArray(gitShas) ? gitShas : [];
}

function hexToken(value: string): string {
  return value.trim().toLowerCase().replace(/[^0-9a-f]/g, '');
}

/** True when `token` names this commit or an ancestor, including a cache-bust suffix. */
export function hotPatchIsApplied(token: string, shas: readonly string[]): boolean {
  const hex = hexToken(token);
  if (hex.length < 7 || shas.length === 0) return false;
  return shas.some((sha) => {
    const current = sha.toLowerCase();
    return current.startsWith(hex) || hex.startsWith(current.slice(0, 7));
  });
}

/**
 * Drop `hotpatch` after this build already contains that commit.
 * Returns the cleaned path+search+hash, or null when the URL should stay.
 */
export function cleanedHotPatchUrl(href: string, shas: readonly string[] = runningGitShas()): string | null {
  const url = new URL(href);
  const token = url.searchParams.get(HOTPATCH_PARAM);
  if (token == null) return null;
  // No git list means the query still cannot apply a patch; strip the leftover.
  if (shas.length > 0 && !hotPatchIsApplied(token, shas)) return null;
  url.searchParams.delete(HOTPATCH_PARAM);
  return `${url.pathname}${url.search}${url.hash}`;
}

export function stripAppliedHotPatchFromLocation(
  locationLike: Pick<Location, 'href'> = window.location,
  historyLike: Pick<History, 'replaceState'> = window.history,
  shas: readonly string[] = runningGitShas()
): boolean {
  const next = cleanedHotPatchUrl(locationLike.href, shas);
  if (next == null) return false;
  historyLike.replaceState(null, '', next);
  return true;
}
