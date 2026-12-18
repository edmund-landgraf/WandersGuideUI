// Shaping for wgui-ext-admin-list-characters. Pure helpers are unit-tested without the edge runtime.

export interface AdminCharacterListRow {
  id: number;
  name: string;
  ancestry: string | null;
  class_label: string | null;
  level: number;
  campaign_id: number | null;
  campaign_name: string | null;
  image_url: string | null;
  user_id: string;
  owner_display_name: string | null;
  masked_email: string | null;
}

export function maskEmail(email: string | null | undefined): string | null {
  if (!email || typeof email !== 'string') return null;
  const at = email.indexOf('@');
  if (at <= 0) return null;
  return `${email.slice(0, 1)}***${email.slice(at)}`.toLowerCase();
}

const text = (v: unknown): string | null => (typeof v === 'string' && v.trim() !== '' ? v : null);

export function classLabelFromDetails(details: unknown): string | null {
  if (!details || typeof details !== 'object') return null;
  const d = details as { class?: { name?: unknown }; class_2?: { name?: unknown } };
  const parts = [text(d.class?.name), text(d.class_2?.name)].filter(Boolean);
  return parts.length ? parts.join(' / ') : null;
}

export function ancestryFromDetails(details: unknown): string | null {
  if (!details || typeof details !== 'object') return null;
  const d = details as { ancestry?: { name?: unknown } };
  return text(d.ancestry?.name);
}

export function imageUrlFromDetails(details: unknown): string | null {
  if (!details || typeof details !== 'object') return null;
  const d = details as { image_url?: unknown };
  return text(d.image_url);
}

export function rowFromCharacter(
  character: {
    id: number;
    user_id: string;
    name?: string | null;
    level?: number | null;
    campaign_id?: number | null;
    details?: unknown;
  },
  ownerDisplayName: string | null | undefined,
  maskedEmail: string | null | undefined,
  campaignName?: string | null | undefined,
): AdminCharacterListRow {
  const level = Number(character.level);
  return {
    id: character.id,
    name: character.name?.trim() || `Character ${character.id}`,
    ancestry: ancestryFromDetails(character.details),
    class_label: classLabelFromDetails(character.details),
    level: Number.isFinite(level) ? level : 0,
    campaign_id: character.campaign_id ?? null,
    campaign_name: text(campaignName),
    image_url: imageUrlFromDetails(character.details),
    user_id: character.user_id,
    owner_display_name: text(ownerDisplayName),
    masked_email: maskedEmail ?? null,
  };
}