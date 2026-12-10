// @ts-ignore
import { serve } from 'std/server';
import { connect, createServiceClient, fetchData } from '../_shared/helpers.ts';
import { HttpError } from '../_shared/http-errors.ts';
import { requireCallerId, sameUserId, toId } from '../_wgui-ext/shared.ts';

type Kind = 'campaign' | 'character';

interface ReassignBody {
  kind?: Kind;
  id?: number;
  to_user_id?: string;
  admin_unlock?: string;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Admin-only owner change for one campaign or one character.
 *
 * Updates `user_id` only. A character keeps `campaign_id`. The unlock token is
 * checked by wanderers-guide `assertAdminUnlock`. If that module is not mounted,
 * this handler throws before any service-role write.
 */
serve(async (req: Request) => {
  return await connect<ReassignBody>(req, async (client, body, token) => {
    const callerId = await requireCallerId(client, token);
    const assertAdminUnlock = await loadUnlockVerifier();
    await assertAdminUnlock(body ?? {});

    const kind = body?.kind;
    const id = toId(body?.id);
    const toUserId = typeof body?.to_user_id === 'string' ? body.to_user_id.trim() : '';
    if ((kind !== 'campaign' && kind !== 'character') || id === null || id <= 0 || !UUID.test(toUserId)) {
      throw new HttpError(400, 'Choose a campaign or character and a user to receive it.', 'INVALID_REASSIGN');
    }

    const admin = createServiceClient();
    const callers = await fetchData<{ user_id: string; is_admin?: boolean | null }>(admin, 'public_user', [
      { column: 'user_id', value: callerId },
    ]);
    if (!callers[0]?.is_admin) {
      throw new HttpError(403, 'Administrator access is required.', 'ADMIN_REQUIRED');
    }

    const targets = await fetchData<{ user_id: string }>(admin, 'public_user', [
      { column: 'user_id', value: toUserId },
    ]);
    if (!targets[0]) {
      throw new HttpError(400, 'That user does not exist.', 'USER_NOT_FOUND');
    }

    const table = kind === 'campaign' ? 'campaign' : 'character';
    const rows = await fetchData<{ id: number; user_id: string }>(admin, table, [{ column: 'id', value: id }]);
    const row = rows[0];
    if (!row) {
      throw new HttpError(404, kind === 'campaign' ? 'Campaign not found.' : 'Character not found.', 'NOT_FOUND');
    }

    const previousUserId = row.user_id;
    if (!sameUserId(previousUserId, toUserId)) {
      const { error } = await admin.from(table).update({ user_id: toUserId }).eq('id', id);
      if (error) throw error;
    }

    const audit = await writeAudit(admin, {
      actor_user_id: callerId,
      action: kind === 'campaign' ? 'reassign_campaign' : 'reassign_character',
      target_user_id: toUserId,
      from_user_id: previousUserId,
      record_id: id,
    });

    return {
      status: 'success',
      data: { id, previous_user_id: previousUserId, audit },
    };
  });
});

async function loadUnlockVerifier(): Promise<(body: { admin_unlock?: unknown }) => Promise<void>> {
  try {
    const mod = await import('../_shared/admin-panel.ts');
    if (typeof mod.assertAdminUnlock !== 'function') {
      throw new Error('missing export');
    }
    return mod.assertAdminUnlock;
  } catch {
    throw new HttpError(
      503,
      'Admin unlock verification is not available on this stack.',
      'ADMIN_UNLOCK_UNAVAILABLE',
    );
  }
}

async function writeAudit(
  admin: ReturnType<typeof createServiceClient>,
  row: {
    actor_user_id: string;
    action: string;
    target_user_id: string;
    from_user_id: string;
    record_id: number;
  },
): Promise<'written' | 'skipped'> {
  const probe = await admin.from('admin_audit_log').select('actor_user_id').limit(0);
  if (probe.error) return 'skipped';
  const inserted = await admin.from('admin_audit_log').insert({
    actor_user_id: row.actor_user_id,
    action: row.action,
    target_user_id: row.target_user_id,
    from_user_id: row.from_user_id,
    record_id: row.record_id,
  });
  if (!inserted.error) return 'written';
  const minimal = await admin.from('admin_audit_log').insert({
    actor_user_id: row.actor_user_id,
    action: row.action,
    target_user_id: row.target_user_id,
  });
  return minimal.error ? 'skipped' : 'written';
}
