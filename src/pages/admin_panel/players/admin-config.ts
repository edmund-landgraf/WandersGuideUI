import { PublicUser } from '@schemas/content';

/**
 * Mirror of the server flag in wanderers-guide `supabase/functions/_shared/admin-access.ts`.
 * The server value is authoritative; this only controls what the UI shows.
 */
export const ADMIN_SCREENS_ALLOW_MODS = false;

/** Same character cap the player view shows for non-patrons (src/constants/data.ts). */
export { CHARACTER_SLOT_CAP as ADMIN_PC_CAP } from '@constants/data';

/**
 * Hardcoded on purpose. Published-module campaigns and characters are moved onto
 * these accounts so a normal player login cannot edit or delete them. There is no
 * database role for that. The player list only returns a masked email, so a row
 * matches when its mask equals the mask of an address here. Matching rows stay in
 * the first list spot and are not moved by sorting.
 */
export const PUBLISHED_CAMPAIGN_OWNERS = ['published_campaigns@wandersguide.site'] as const;

function maskedAddress(email: string): string {
  const at = email.indexOf('@');
  if (at <= 0) return '';
  return `${email.slice(0, 1)}***${email.slice(at)}`.toLowerCase();
}

const PUBLISHED_OWNER_MASKS = new Set(PUBLISHED_CAMPAIGN_OWNERS.map((email) => maskedAddress(email)));

export function isPublishedCampaignOwner(player: { masked_email?: string | null }): boolean {
  return PUBLISHED_OWNER_MASKS.has((player.masked_email ?? '').toLowerCase());
}

/** Keeps published-campaign owners in the first rows. The remaining order is unchanged. */
export function pinPublishedCampaignOwners<T extends { masked_email?: string | null }>(players: T[]): T[] {
  const pinned = players.filter(isPublishedCampaignOwner);
  const rest = players.filter((player) => !isPublishedCampaignOwner(player));
  return [...pinned, ...rest];
}

export function canUseAdminScreens(user: PublicUser | null | undefined): boolean {
  if (!user || user.deactivated) return false;
  return !!user.is_admin || (ADMIN_SCREENS_ALLOW_MODS && (user as any).is_mod === true);
}