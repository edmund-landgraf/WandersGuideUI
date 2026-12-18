// Shaping for admin-list-characters. Pure helpers are unit-tested without the edge runtime.

export interface AdminCharacterListRow {
  id: number;
  name: string;
  ancestry: string | null;
  class_label: string | null;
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
  return text(d.class?.name) ?? text(d.class_2?.name);
}

export function ancestryFromDetails(details: unknown): string | null {
  if (!details || typeof details !== 'object') return null;
  const d = details as { ancestry?: { name?: unknown } };
  return text(d.ancestry?.name);
}

export function rowFromCharacter(
  character: { id: number; user_id: string; name?: string | null; details?: unknown },
  ownerDisplayName: string | null | undefined,
  maskedEmail: string | null | undefined,
): AdminCharacterListRow {
  return {
    id: character.id,
    name: character.name?.trim() || `Character ${character.id}`,
    ancestry: ancestryFromDetails(character.details),
    class_label: classLabelFromDetails(character.details),
    user_id: character.user_id,
    owner_display_name: text(ownerDisplayName),
    masked_email: maskedEmail ?? null,
  };
}