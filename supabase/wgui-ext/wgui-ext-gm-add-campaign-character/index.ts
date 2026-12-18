// @ts-ignore
import { serve } from 'std/server';
import type { Character } from '../_shared/content';
import { connect, createServiceClient, fetchData } from '../_shared/helpers.ts';
import { HttpError } from '../_shared/http-errors.ts';
import { authorizeCampaign, requireCallerId, sameNumericId, toId } from '../_wgui-ext/shared.ts';

interface GmAddCampaignCharacterBody {
  campaign_id?: unknown;
  character_id?: unknown;
  /** Reserved for a future gate; ignored while REQUIRE_ADMIN_PASSWORD is false. */
  admin_password?: unknown;
}

/** Flip to true to require a valid admin unlock before GM force-add (see verifyAdminPassword). */
const REQUIRE_ADMIN_PASSWORD = false;

/**
 * When enabled, require `admin_password` to match ADMIN_PANEL_PASSWORD or a valid
 * admin-unlock token. Not wired yet — the Phase 1 UI stubs the client-side prompt.
 */
function verifyAdminPassword(_password: string | undefined): void {
  if (!REQUIRE_ADMIN_PASSWORD) return;
  void Deno.env.get('ADMIN_PANEL_PASSWORD');
  throw new HttpError(501, 'Admin password check is not enabled yet.', 'ADMIN_PASSWORD_NOT_CONFIGURED');
}

/**
 * GM attaches any character to their campaign by numeric id (service-role write).
 *
 * Normal join flows require the character owner and a join key. This is for ops /
 * support when a PC must land in the campaign immediately.
 */
serve(async (req: Request) => {
  return await connect<GmAddCampaignCharacterBody>(req, async (client, body, token) => {
    const campaignId = toId(body?.campaign_id);
    const characterId = toId(body?.character_id);
    if (campaignId === null) {
      throw new HttpError(400, 'A campaign_id is required.', 'CAMPAIGN_ID_REQUIRED');
    }
    if (characterId === null) {
      throw new HttpError(400, 'A character_id is required.', 'CHARACTER_ID_REQUIRED');
    }

    await requireCallerId(client, token);
    const admin = createServiceClient();
    const access = await authorizeCampaign(client, admin, token, campaignId);
    if (!access.isGm) {
      throw new HttpError(403, 'Only the game master can add a character by id.', 'GM_ADD_FORBIDDEN');
    }

    const adminPassword = typeof body?.admin_password === 'string' ? body.admin_password.trim() : undefined;
    verifyAdminPassword(adminPassword);

    const characters = await fetchData<Character>(admin, 'character', [{ column: 'id', value: characterId }]);
    const character = characters[0];
    if (!character) {
      throw new HttpError(404, 'No character exists with that id.', 'CHARACTER_NOT_FOUND');
    }

    const already = sameNumericId(character.campaign_id, campaignId);
    if (!already) {
      const { error } = await admin.from('character').update({ campaign_id: campaignId }).eq('id', characterId);
      if (error) throw error;
    }

    const updated = await fetchData<Character>(admin, 'character', [{ column: 'id', value: characterId }]);
    const saved = updated[0];
    if (!saved || !sameNumericId(saved.campaign_id, campaignId)) {
      throw new HttpError(500, 'Could not add that character to the campaign.', 'GM_ADD_NOT_SAVED');
    }

    return {
      status: 'success',
      data: { character: saved, already },
    };
  });
});