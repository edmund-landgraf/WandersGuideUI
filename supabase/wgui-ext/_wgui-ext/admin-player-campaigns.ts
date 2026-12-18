// Shaping for admin-get-player-campaigns (WGUI #123). Pure functions, no I/O, so the
// mapping can be unit-tested without the edge runtime.

export interface AdminCharacterSummary {
  id: number;
  user_id: string;
  name: string;
  level: number | null;
  campaign_id: number | null;
  updated_at: string | null;
  ancestry: string | null;
  heritage: string | null;
  background: string | null;
  class: string | null;
  class_2: string | null;
  image_url: string | null;
  background_image_url: string | null;
}

export interface AdminCampaignSummary {
  id: number;
  user_id: string;
  name: string;
  description: string | null;
  created_at: string | null;
  image_url: string | null;
  image_focus_y: number | null;
  join_key: string | null;
  player_count: number;
  characters: AdminCharacterSummary[];
}

const text = (v: unknown): string | null => (typeof v === 'string' && v.trim() !== '' ? v : null);

/** Same rule as wgui-ext-find-key-campaigns: first absolute http(s) URL, undoing doubled pastes. */
export function campaignArt(meta: any): { image_url: string | null; image_focus_y: number | null } {
  const raw = typeof meta?.image_url === 'string' ? meta.image_url.trim() : '';
  let url: string | null = null;
  if (/^https?:\/\//i.test(raw)) {
    const second = raw.slice(1).search(/https?:\/\//i);
    url = second >= 0 ? raw.slice(0, second + 1) : raw;
  } else if (raw) {
    url = raw;
  }
  const y = Number(meta?.image_focus_y);
  return {
    image_url: url,
    image_focus_y: meta?.image_focus_y != null && meta?.image_focus_y !== '' && Number.isFinite(y) ? y : null,
  };
}

export function characterSummary(c: any): AdminCharacterSummary {
  const d = c?.details ?? {};
  return {
    id: c.id,
    user_id: c.user_id,
    name: c.name ?? '',
    level: c.level ?? null,
    campaign_id: c.campaign_id ?? null,
    updated_at: c.updated_at ?? null,
    ancestry: text(d.ancestry?.name),
    heritage: text(d.heritage?.name),
    background: text(d.background?.name),
    class: text(d.class?.name),
    class_2: text(d.class_2?.name),
    image_url: text(d.image_url) ?? text(d.info?.image_url),
    background_image_url: text(d.background_image_url),
  };
}

/**
 * Campaigns (owned by the requested player) with every character assigned to them
 * (`character.campaign_id`). `player_count` is the number of distinct owners of those
 * characters. Campaigns are ordered by name, then id; characters by name, then id.
 */
export function buildCampaignSummaries(campaigns: any[], characters: any[]): AdminCampaignSummary[] {
  const byCampaign = new Map<number, any[]>();
  for (const c of characters ?? []) {
    if (c?.campaign_id == null) continue;
    const list = byCampaign.get(c.campaign_id) ?? [];
    list.push(c);
    byCampaign.set(c.campaign_id, list);
  }
  const byName = (a: any, b: any) =>
    String(a.name ?? '').localeCompare(String(b.name ?? '')) || Number(a.id) - Number(b.id);
  return [...(campaigns ?? [])].sort(byName).map((k) => {
    const rows = (byCampaign.get(k.id) ?? []).sort(byName);
    const owners = new Set(rows.map((c) => String(c.user_id ?? '').trim().toLowerCase()).filter(Boolean));
    return {
      id: k.id,
      user_id: k.user_id,
      name: k.name ?? '',
      description: k.description ?? null,
      created_at: k.created_at ?? null,
      ...campaignArt(k.meta_data),
      join_key: k.join_key ?? null,
      player_count: owners.size,
      characters: rows.map(characterSummary),
    };
  });
}
