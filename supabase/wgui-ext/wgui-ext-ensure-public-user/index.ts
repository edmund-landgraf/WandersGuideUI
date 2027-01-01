// @ts-ignore
import { serve } from 'std/server';
import type { PublicUser } from '../_shared/content';
import { connect, createServiceClient, fetchData } from '../_shared/helpers.ts';
import { HttpError } from '../_shared/http-errors.ts';
import { requireCallerId } from '../_wgui-ext/shared.ts';
import { displayNameFromAuthUser } from '../_wgui-ext/public-user-profile.ts';

/**
 * Create the caller's `public_user` row if Auth created an account without one.
 *
 * `create-campaign` looks up that row and returns "Sign in again to create a campaign."
 * when it is missing (`create-character` may still say "User not found"). Direct REST
 * insert was revoked (migration 20260905010000); the remaining path is the Auth trigger
 * in wanderers-guide `data/auth-trigger.sql`. Accounts created before that trigger was
 * applied, or on a stack that never loaded it, can sign in but cannot create campaigns.
 * This endpoint inserts the same default row the trigger would have, via the
 * service-role client, for the already-authenticated caller.
 */
serve(async (req: Request) => {
  return await connect(req, async (client, _body, token) => {
    const userId = await requireCallerId(client, token);
    const admin = createServiceClient();

    const existing = await fetchData<PublicUser>(admin, 'public_user', [
      { column: 'user_id', value: userId },
    ]);
    if (existing[0]) {
      return { status: 'success', data: existing[0] };
    }

    const {
      data: { user },
    } = await client.auth.getUser(token);
    // insertData().select() can fail after public_user column grants were tightened even
    // when the insert itself succeeded. Write, then re-read the caller's row.
    const { error: insertError } = await admin.from('public_user').insert({
      user_id: userId,
      display_name: displayNameFromAuthUser(user ?? {}),
    });
    if (insertError && insertError.code !== '23505') {
      throw insertError;
    }

    const retry = await fetchData<PublicUser>(admin, 'public_user', [
      { column: 'user_id', value: userId },
    ]);
    if (retry[0]) {
      return { status: 'success', data: retry[0] };
    }
    throw new HttpError(500, 'Could not create a user profile.', 'PUBLIC_USER_CREATE_FAILED');
  });
});
