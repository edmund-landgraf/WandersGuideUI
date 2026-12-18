// @ts-ignore
import { serve } from 'std/server';
import type { SupabaseClient } from '@supabase/supabase-js';
import { connect, createServiceClient } from '../_shared/helpers.ts';
import { requireUnlockedAdmin } from '../_wgui-ext/admin-access.ts';
import { maskEmail, rowFromCharacter, type AdminCharacterListRow } from '../_wgui-ext/admin-character-list.ts';

function rpcMissing(error: { message?: string; code?: string } | null): boolean {
  if (!error) return false;
  const message = error.message ?? '';
  return (
    error.code === 'PGRST202'
    || /admin_character_list/i.test(message)
    || /could not find the function/i.test(message)
  );
}

async function loadViaRpc(service: SupabaseClient): Promise<AdminCharacterListRow[] | null> {
  const { data, error } = await service.rpc('admin_character_list');
  if (!error && Array.isArray(data)) return data as AdminCharacterListRow[];
  if (rpcMissing(error)) return null;
  throw error;
}

/** Used when admin_character_list SQL is not applied yet; still admin-gated and service-role only. */
async function loadViaTables(service: SupabaseClient): Promise<AdminCharacterListRow[]> {
  const { data: characters, error } = await service
    .from('character')
    .select('id, user_id, name, details')
    .order('id', { ascending: true });
  if (error) throw error;
  const rows = characters ?? [];
  const userIds = [...new Set(rows.map((c) => c.user_id).filter((id): id is string => typeof id === 'string' && id !== ''))];
  const displayByUser = new Map<string, string | null>();
  if (userIds.length > 0) {
    const { data: profiles } = await service.from('public_user').select('user_id, display_name').in('user_id', userIds);
    for (const profile of profiles ?? []) {
      if (profile?.user_id) displayByUser.set(profile.user_id, profile.display_name ?? null);
    }
  }
  const emailByUser = new Map<string, string | null>();
  for (const userId of userIds) {
    const { data: authUser } = await service.auth.admin.getUserById(userId);
    emailByUser.set(userId, maskEmail(authUser?.user?.email));
  }
  return rows.map((character) =>
    rowFromCharacter(character, displayByUser.get(character.user_id), emailByUser.get(character.user_id))
  );
}

serve(async (req: Request) => {
  return await connect(req, async (client, body, token) => {
    await requireUnlockedAdmin(client, token, body);
    const service = createServiceClient();
    const fromRpc = await loadViaRpc(service);
    const data = fromRpc ?? await loadViaTables(service);
    return { status: 'success', data };
  });
});