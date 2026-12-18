// @ts-ignore
import { serve } from 'std/server';
import { connect, createServiceClient } from '../_shared/helpers.ts';
import { HttpError } from '../_shared/http-errors.ts';
import { requireCallerId } from '../_wgui-ext/shared.ts';
import { buildCampaignSummaries } from '../_wgui-ext/admin-player-campaigns.ts';

interface CampaignsBody {
  user_id?: string;
  admin_unlock?: string;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * WGUI #123: campaigns owned by one player (`campaign.user_id`), each with its join key,
 * art (`meta_data.image_url`, `image_focus_y`), player count, and the characters assigned
 * to it. Same admin gate as wgui-ext-admin-list-player-shops: a signed-in caller plus the
 * wanderers-guide admin unlock token. Reads use the service role; read-only.
 *
 * The directory is named without the `wgui-ext-` prefix because the admin UI calls
 * `admin-get-player-campaigns`; docker/wgui-functions.compose.yml copies it in by name.
 */
serve(async (req: Request) => {
  return await connect<CampaignsBody>(req, async (client, body, token) => {
    await requireCallerId(client, token);
    let assertAdminUnlock: (b: { admin_unlock?: unknown }) => Promise<void>;
    try {
      const mod = await import('../_shared/admin-panel.ts');
      if (typeof mod.assertAdminUnlock !== 'function') throw new Error('missing export');
      assertAdminUnlock = mod.assertAdminUnlock;
    } catch {
      throw new HttpError(503, 'Admin unlock verification is not available on this stack.', 'ADMIN_UNLOCK_UNAVAILABLE');
    }
    await assertAdminUnlock(body ?? {});

    const userId = typeof body?.user_id === 'string' ? body.user_id.trim() : '';
    if (!UUID.test(userId)) throw new HttpError(400, 'user_id is required.', 'BAD_REQUEST');

    const admin = createServiceClient();
    const campaigns = await admin
      .from('campaign')
      .select('id, user_id, name, description, created_at, join_key, meta_data')
      .eq('user_id', userId)
      .order('name');
    if (campaigns.error) throw campaigns.error;
    const rows = (campaigns.data ?? []) as any[];
    if (rows.length === 0) return { status: 'success', data: [] };

    const characters = await admin
      .from('character')
      .select('id, user_id, name, level, campaign_id, updated_at, details')
      .in('campaign_id', rows.map((k) => k.id));
    if (characters.error) throw characters.error;

    return { status: 'success', data: buildCampaignSummaries(rows, (characters.data ?? []) as any[]) };
  });
});
