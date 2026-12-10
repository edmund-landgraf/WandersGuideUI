// @ts-ignore
import { serve } from 'std/server';
import { connect, createServiceClient } from '../_shared/helpers.ts';
import { HttpError } from '../_shared/http-errors.ts';
import { requireCallerId } from '../_wgui-ext/shared.ts';

interface ListBody {
  user_id?: string;
  admin_unlock?: string;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Shops and shop folders owned by one user. Ids are unchanged by a later transfer. */
serve(async (req: Request) => {
  return await connect<ListBody>(req, async (client, body, token) => {
    await requireCallerId(client, token);
    const mod = await import('../_shared/admin-panel.ts');
    if (typeof mod.assertAdminUnlock !== 'function') {
      throw new HttpError(503, 'Admin unlock verification is not available on this stack.', 'ADMIN_UNLOCK_UNAVAILABLE');
    }
    await mod.assertAdminUnlock(body ?? {});

    const userId = typeof body?.user_id === 'string' ? body.user_id.trim() : '';
    if (!UUID.test(userId)) throw new HttpError(400, 'user_id is required.', 'BAD_REQUEST');

    const admin = createServiceClient();
    const { data, error } = await admin
      .from('syndicated_nodes')
      .select('id, name, kind, parent_id')
      .eq('user_id', userId)
      .eq('content_kind', 'shop')
      .order('name');
    if (error) throw error;
    return { status: 'success', data: data ?? [] };
  });
});
