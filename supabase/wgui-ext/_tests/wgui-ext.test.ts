// Guards the wgui-ext carve-out: campaign members read campaign encounters and the
// campaign roster through a service-role path, while the underlying owner-only
// `encounter` policy and the campaign-scoped `character` policy stay exactly as they
// were. Properties:
//   1. The GM sees every encounter in their campaign.
//   2. A player sees an encounter their PC is a combatant on, with the full payload.
//   3. A player does NOT see a campaign encounter their PC is not on.
//   4. A user with no character in the campaign is refused.
//   5. An unauthenticated caller is refused (the gateway policy is not load-bearing).
//   6. Stock find-encounter({ campaign_id }) as that same player still returns [] —
//      the extension did not weaken RLS.
//   7. The roster endpoint gives a player the other party members' rows, which stock
//      find-character({ campaign_id }) does not.
//
// Run with `npm run test:wgui-ext`, which starts a Deno container on the stack's docker
// network. The seed helpers below are deliberately inlined rather than imported from the
// wanderers-guide `_tests/seed.ts`, so this repo owns the extension end to end.

import { assert, assertEquals } from 'https://deno.land/std@0.203.0/assert/mod.ts';
import { createClient, SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2.7.1';
import { encounterRequiredColumns } from '../_wgui-ext/seed-defaults.ts';
import { MISSING_PUBLIC_USER_CREATE_CAMPAIGN_MESSAGE } from '../_wgui-ext/public-user-profile.ts';

const SUPABASE_URL =
  Deno.env.get('PUBLIC_SUPABASE_URL') ?? Deno.env.get('SUPABASE_URL') ?? 'http://127.0.0.1:54321';
const SERVICE_ROLE_KEY =
  Deno.env.get('SERVICE_ROLE_KEY') ?? Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
const ANON_KEY =
  Deno.env.get('PUBLIC_ANON_KEY') ??
  Deno.env.get('ANON_KEY') ??
  Deno.env.get('SUPABASE_ANON_KEY') ??
  '';
const FUNCTIONS_URL = `${SUPABASE_URL}/functions/v1`;
const TEST_EMAIL = Deno.env.get('TEST_EMAIL') ?? 'test@wanderersguide.app';
const TEST_PASSWORD = Deno.env.get('TEST_PASSWORD') ?? 'test1234';

// Session persistence and token auto-refresh start an interval the Deno test sanitizer
// flags as a resource leak.
const NO_BG_REFRESH = { auth: { persistSession: false, autoRefreshToken: false } };

const admin: SupabaseClient = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, NO_BG_REFRESH);

/** Skip rather than fail when the local stack env keys are not set. */
const skip = !SERVICE_ROLE_KEY || !ANON_KEY;

/** Sign in (or create then sign in) the canonical test user. */
async function ensureTestUser(): Promise<{ userId: string; jwt: string }> {
  const anon = createClient(SUPABASE_URL, ANON_KEY, NO_BG_REFRESH);
  let { data, error } = await anon.auth.signInWithPassword({
    email: TEST_EMAIL,
    password: TEST_PASSWORD,
  });
  if (error || !data?.session) {
    const { error: createError } = await admin.auth.admin.createUser({
      email: TEST_EMAIL,
      password: TEST_PASSWORD,
      email_confirm: true,
    });
    if (createError && !/already|exists|registered/i.test(createError.message)) throw createError;
    ({ data, error } = await anon.auth.signInWithPassword({
      email: TEST_EMAIL,
      password: TEST_PASSWORD,
    }));
    if (error || !data?.session) throw error ?? new Error('Test user sign-in failed');
  }
  return { userId: data.user!.id, jwt: data.session!.access_token };
}

/**
 * POST an edge function. Each function gets its own worker, cold-started on first call,
 * and a loaded machine can 5xx or drop the connection on that first hit even though the
 * stack is healthy — retry those, since the real assertions run on the reply.
 */
async function callFunction(
  name: string,
  body: unknown,
  opts?: { token?: string }
): Promise<{ status: number; body: any }> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (opts?.token) headers['Authorization'] = `Bearer ${opts.token}`;

  const MAX_TRIES = 3;
  let res: Response = undefined as unknown as Response;
  let text = '';
  for (let attempt = 1; attempt <= MAX_TRIES; attempt++) {
    try {
      res = await fetch(`${FUNCTIONS_URL}/${name}`, {
        method: 'POST',
        headers,
        body: JSON.stringify(body ?? {}),
      });
      text = await res.text();
    } catch (err) {
      if (attempt === MAX_TRIES) throw err;
      await new Promise((r) => setTimeout(r, 1500 * attempt));
      continue;
    }
    if (res.status < 500 || attempt === MAX_TRIES) break;
    await new Promise((r) => setTimeout(r, 1500 * attempt));
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    parsed = text;
  }
  return { status: res.status, body: parsed };
}

async function createSignedInUser(): Promise<{ userId: string; jwt: string }> {
  const email = `wgui-ext-${crypto.randomUUID().slice(0, 8)}@wanderersguide.test`;
  const password = 'test1234';
  const { data, error } = await admin.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
  });
  if (error || !data?.user) throw error ?? new Error('failed to create user');

  // Sign in on a throwaway anon client: signing in on `admin` would replace its
  // service-role Authorization header with this user's token and quietly subject every
  // later fixture write in the file to RLS.
  const anon = createClient(SUPABASE_URL, ANON_KEY, NO_BG_REFRESH);
  const { data: session, error: signInError } = await anon.auth.signInWithPassword({
    email,
    password,
  });
  if (signInError || !session?.session) throw signInError ?? new Error('failed to sign in user');

  return { userId: data.user.id, jwt: session.session.access_token };
}

async function seedCampaign(ownerId: string) {
  const { data, error } = await admin
    .from('campaign')
    .insert({
      user_id: ownerId,
      name: `wgui-ext-camp-${crypto.randomUUID().slice(0, 8)}`,
      join_key: `key-${crypto.randomUUID().slice(0, 8)}`,
    })
    .select()
    .single();
  if (error || !data) throw error ?? new Error('failed to seed campaign');
  return data;
}

async function seedCharacter(ownerId: string, campaignId: number | null) {
  const { data, error } = await admin
    .from('character')
    .insert({
      user_id: ownerId,
      name: `wgui-ext-char-${crypto.randomUUID().slice(0, 8)}`,
      level: 1,
      campaign_id: campaignId,
    })
    .select()
    .single();
  if (error || !data) throw error ?? new Error('failed to seed character');
  return data;
}

async function seedEncounter(ownerId: string, campaignId: number, characterIds: number[]) {
  const { data, error } = await admin
    .from('encounter')
    .insert({
      user_id: ownerId,
      campaign_id: campaignId,
      name: `wgui-ext-enc-${crypto.randomUUID().slice(0, 8)}`,
      ...encounterRequiredColumns({ icon: 'sword', color: '#ff0000' }),
      meta_data: { party_level: 1, party_size: characterIds.length },
      combatants: {
        list: [
          ...characterIds.map((id) => ({
            _id: crypto.randomUUID(),
            type: 'CHARACTER',
            ally: true,
            character: id,
            initiative: 10,
          })),
          { _id: crypto.randomUUID(), type: 'CREATURE', ally: false, initiative: 5 },
        ],
      },
    })
    .select()
    .single();
  if (error || !data) throw error ?? new Error('failed to seed encounter');
  return data;
}

Deno.test({
  name: 'wgui-ext: the GM sees every campaign encounter; a player sees only fights their PC is on',
  ignore: skip,
  async fn() {
    const gm = await createSignedInUser();
    const { userId: playerId, jwt: playerJwt } = await ensureTestUser();
    const campaign = await seedCampaign(gm.userId);
    const playerCharacter = await seedCharacter(playerId, campaign.id);
    const onFight = await seedEncounter(gm.userId, campaign.id, [playerCharacter.id]);
    const prepFight = await seedEncounter(gm.userId, campaign.id, []);

    try {
      const gmResult = await callFunction(
        'wgui-ext-find-encounter',
        { campaign_id: campaign.id },
        { token: gm.jwt }
      );
      assertEquals(gmResult.body?.status, 'success');
      assertEquals(
        (gmResult.body.data as { id: number }[]).map((e) => e.id).sort((a, b) => a - b),
        [onFight.id, prepFight.id].sort((a, b) => a - b),
        'the GM must see every encounter in their campaign'
      );

      const playerResult = await callFunction(
        'wgui-ext-find-encounter',
        { campaign_id: campaign.id },
        { token: playerJwt }
      );
      assertEquals(playerResult.body?.status, 'success');
      const visible = playerResult.body.data as {
        id: number;
        combatants: { list: unknown[] };
        meta_data: unknown;
      }[];
      assertEquals(
        visible.map((e) => e.id),
        [onFight.id],
        'a player sees the fight their PC is on and not the prep fight'
      );
      // "No dual view": the player's row is the GM's row, combatants and all.
      assertEquals(
        visible[0].combatants.list.length,
        2,
        'the player must receive the full combatant list, including the creature'
      );
      assert(visible[0].meta_data, 'the player must receive encounter meta_data');

      // The carve-out is the endpoint, not the policy: stock find-encounter is unchanged.
      const stock = await callFunction(
        'find-encounter',
        { campaign_id: campaign.id },
        { token: playerJwt }
      );
      assertEquals(stock.body?.status, 'success');
      assertEquals(
        stock.body.data,
        [],
        'stock find-encounter must still return nothing for a player — RLS was not weakened'
      );
    } finally {
      await admin.from('encounter').delete().in('id', [onFight.id, prepFight.id]);
      await admin.from('character').delete().eq('id', playerCharacter.id);
      await admin.from('campaign').delete().eq('id', campaign.id);
      await admin.auth.admin.deleteUser(gm.userId);
    }
  },
});

Deno.test({
  name: 'wgui-ext: player_visible shows an encounter to the whole party and false hides it',
  ignore: skip,
  async fn() {
    const gm = await createSignedInUser();
    const { userId: playerId, jwt: playerJwt } = await ensureTestUser();
    const campaign = await seedCampaign(gm.userId);
    const playerCharacter = await seedCharacter(playerId, campaign.id);
    const shown = await seedEncounter(gm.userId, campaign.id, []);
    const hidden = await seedEncounter(gm.userId, campaign.id, [playerCharacter.id]);
    const shownUpdate = await admin.from('encounter').update({
      meta_data: { ...(shown.meta_data ?? {}), player_visible: true },
    }).eq('id', shown.id);
    const hiddenUpdate = await admin.from('encounter').update({
      meta_data: { ...(hidden.meta_data ?? {}), player_visible: false },
    }).eq('id', hidden.id);
    if (shownUpdate.error || hiddenUpdate.error) throw shownUpdate.error ?? hiddenUpdate.error;

    try {
      const playerResult = await callFunction(
        'wgui-ext-find-encounter',
        { campaign_id: campaign.id },
        { token: playerJwt }
      );
      assertEquals(playerResult.body?.status, 'success');
      assertEquals(
        (playerResult.body.data as { id: number }[]).map((row) => row.id),
        [shown.id],
        'a shown encounter is visible without the player character; a hidden one is not, even when they are in it'
      );
    } finally {
      await admin.from('encounter').delete().in('id', [shown.id, hidden.id]);
      await admin.from('character').delete().eq('id', playerCharacter.id);
      await admin.from('campaign').delete().eq('id', campaign.id);
      await admin.auth.admin.deleteUser(gm.userId);
    }
  },
});

Deno.test({
  name: 'wgui-ext: copy authorization is independent of play access and revocable',
  ignore: skip,
  async fn() {
    const gm = await createSignedInUser();
    const player = await createSignedInUser();
    const visitor = await createSignedInUser();
    const campaign = await seedCampaign(gm.userId);
    const character = await seedCharacter(player.userId, campaign.id);
    const onFight = await seedEncounter(gm.userId, campaign.id, [character.id]);
    const prepFight = await seedEncounter(gm.userId, campaign.id, []);
    const find = (jwt?: string) => callFunction('wgui-ext-find-encounter',
      { campaign_id: campaign.id, for_campaign_copy: true }, { token: jwt });
    const copy = (jwt?: string, prepare = true) => callFunction('wgui-ext-copy-campaign',
      { campaign_id: campaign.id, operation_id: crypto.randomUUID(), prepare }, { token: jwt });
    const permission = (jwt: string, enabled: boolean) => callFunction('wgui-ext-campaign-copy-permission',
      { campaign_id: campaign.id, enabled }, { token: jwt });
    let copiedId: number | undefined;
    try {
      const normal = await callFunction('wgui-ext-find-encounter', { campaign_id: campaign.id }, { token: player.jwt });
      assertEquals(normal.body?.status, 'success');
      assertEquals(normal.body.data.map((e: {id: number}) => e.id), [onFight.id]);
      for (const jwt of [player.jwt, visitor.jwt, undefined]) {
        for (const result of [await find(jwt), await copy(jwt), await copy(jwt, false)]) {
          assert(result.status >= 400, 'unauthorized copy should fail');
          assert(result.body?.status !== 'success', 'must not disclose copy data');
        }
      }
      assert((await permission(player.jwt, true)).status >= 400);
      const ownerRead = await find(gm.jwt);
      assertEquals(ownerRead.body?.status, 'success');
      assertEquals(ownerRead.body.data.map((e: {id: number}) => e.id).sort((x:number,y:number)=>x-y),
        [onFight.id,prepFight.id].sort((x,y)=>x-y));
      assertEquals((await copy(gm.jwt)).body?.status, 'success');
      const counted = await callFunction('wgui-ext-find-encounter',
        { campaign_id: campaign.id, for_campaign_copy: true, copy_manifest: true }, { token: gm.jwt });
      assertEquals(counted.body?.data?.encounterCount, 2);
      assertEquals(counted.body?.data?.encounters?.length, 2);

      assertEquals((await permission(gm.jwt, true)).body?.status, 'success');
      const memberRead = await find(player.jwt);
      assertEquals(memberRead.body?.status, 'success');
      assertEquals(memberRead.body.data.length, 2);
      assertEquals((await copy(player.jwt)).body?.status, 'success');
      const operationId = crypto.randomUUID();
      const prepared = await callFunction('wgui-ext-copy-campaign',
        { campaign_id: campaign.id, operation_id: operationId, prepare: true }, { token: player.jwt });
      assertEquals(prepared.body?.status, 'success');
      const committed = await callFunction('wgui-ext-copy-campaign',
        { campaign_id: campaign.id, operation_id: operationId, art_map: {}, expected_encounter_ids: prepared.body.data.encounterIds }, { token: player.jwt });
      copiedId = committed.body?.data?.created?.id;
      assertEquals(committed.body?.status, 'success');
      assert(copiedId != null);
      assertEquals(committed.body.data.encounterNames.length, 2);
      const copiedPermission = await callFunction('wgui-ext-campaign-copy-permission',
        { campaign_id: copiedId }, { token: player.jwt });
      assertEquals(copiedPermission.body?.data, { enabled: false, canCopy: true });
      const revokeOperation = crypto.randomUUID();
      assertEquals((await callFunction('wgui-ext-copy-campaign',
        { campaign_id: campaign.id, operation_id: revokeOperation, prepare: true }, { token: player.jwt })).body?.status, 'success');
      // A non-member can copy only if the normal caller-scoped campaign read permits it.
      const visitorClient = createClient(SUPABASE_URL, ANON_KEY, {
        ...NO_BG_REFRESH, global: { headers: { Authorization: 'Bearer ' + visitor.jwt } },
      });
      const readable = await visitorClient.from('campaign').select('id').eq('id', campaign.id).maybeSingle();
      const visitorResult = await find(visitor.jwt);
      if (readable.data && !readable.error) {
        assertEquals(visitorResult.body?.status, 'success');
        assertEquals(visitorResult.body.data.length, 2);
        assertEquals((await copy(visitor.jwt)).body?.status, 'success');
      } else {
        assert(visitorResult.status >= 400);
        assert((await copy(visitor.jwt)).status >= 400);
      }
      assertEquals((await permission(gm.jwt, false)).body?.status, 'success');
      // A successful prepare is not a capability token: commit must recheck consent.
      const revokedCommit = await callFunction('wgui-ext-copy-campaign',
        { campaign_id: campaign.id, operation_id: revokeOperation, art_map: {}, expected_encounter_ids: [onFight.id,prepFight.id].sort((a,b)=>a-b) }, { token: player.jwt });
      assert(revokedCommit.status >= 400);
      assert(revokedCommit.body?.status !== 'success');
      assert((await find(player.jwt)).status >= 400);
      assert((await copy(player.jwt, false)).status >= 400);
      const stillNormal = await callFunction('wgui-ext-find-encounter', { campaign_id: campaign.id }, { token: player.jwt });
      assertEquals(stillNormal.body.data.map((e: {id: number}) => e.id), [onFight.id]);
    } finally {
      await admin.from('encounter').delete().in('id', [onFight.id, prepFight.id]);
      await admin.from('character').delete().eq('id', character.id);
      await admin.from('campaign').delete().eq('id', campaign.id);
      if (copiedId != null) {
        await admin.from('encounter').delete().eq('campaign_id', copiedId);
        await admin.from('campaign').delete().eq('id', copiedId);
      }
      for (const user of [gm, player, visitor]) await admin.auth.admin.deleteUser(user.userId);
    }
  },
});

Deno.test({
  name: 'wgui-ext: non-members and unauthenticated callers are refused',
  ignore: skip,
  async fn() {
    const gm = await createSignedInUser();
    const outsider = await createSignedInUser();
    const campaign = await seedCampaign(gm.userId);
    // The outsider owns a character, just not one in this campaign.
    const strayCharacter = await seedCharacter(outsider.userId, null);
    const encounter = await seedEncounter(gm.userId, campaign.id, []);

    try {
      const refused = await callFunction(
        'wgui-ext-find-encounter',
        { campaign_id: campaign.id },
        { token: outsider.jwt }
      );
      assertEquals(refused.status, 403, 'knowing a campaign id must not grant access');
      assertEquals(refused.body?.status, 'fail');

      const refusedRoster = await callFunction(
        'wgui-ext-find-campaign-characters',
        { campaign_id: campaign.id },
        { token: outsider.jwt }
      );
      assertEquals(refusedRoster.status, 403, 'the roster endpoint uses the same gate');

      // verify_jwt is not enforced on the self-hosted gateway, so the handler must
      // reject an anonymous caller itself rather than assume the platform did.
      const anonymous = await callFunction('wgui-ext-find-encounter', {
        campaign_id: campaign.id,
      });
      assertEquals(anonymous.status, 401, 'an unauthenticated caller must be rejected');

      // A campaign that does not exist looks the same as one you are not in.
      const missing = await callFunction(
        'wgui-ext-find-encounter',
        { campaign_id: 0 },
        { token: outsider.jwt }
      );
      assertEquals(missing.status, 403, 'a missing campaign must not be distinguishable');

      const noCampaign = await callFunction(
        'wgui-ext-find-encounter',
        { id: encounter.id },
        { token: outsider.jwt }
      );
      assertEquals(noCampaign.status, 400, 'an encounter id alone must not self-authorize');
    } finally {
      await admin.from('encounter').delete().eq('id', encounter.id);
      await admin.from('character').delete().eq('id', strayCharacter.id);
      await admin.from('campaign').delete().eq('id', campaign.id);
      await admin.auth.admin.deleteUser(gm.userId);
      await admin.auth.admin.deleteUser(outsider.userId);
    }
  },
});

Deno.test({
  name: 'wgui-ext: ensure-public-user recreates a missing profile so create-campaign can find the caller',
  ignore: skip,
  async fn() {
    const user = await createSignedInUser();
    try {
      await admin.from('public_user').delete().eq('user_id', user.userId);

      const anonymous = await callFunction('wgui-ext-ensure-public-user', {});
      assertEquals(anonymous.status, 401, 'an unauthenticated caller must be rejected');

      const missing = await callFunction('create-campaign', { name: 'should-fail' }, { token: user.jwt });
      assertEquals(missing.body?.status, 'error');
      assertEquals(missing.body?.message, MISSING_PUBLIC_USER_CREATE_CAMPAIGN_MESSAGE);

      const ensured = await callFunction('wgui-ext-ensure-public-user', {}, { token: user.jwt });
      assertEquals(ensured.body?.status, 'success');
      assertEquals(ensured.body?.data?.user_id, user.userId);

      const again = await callFunction('wgui-ext-ensure-public-user', {}, { token: user.jwt });
      assertEquals(again.body?.status, 'success');
      assertEquals(again.body?.data?.user_id, user.userId);

      const created = await callFunction(
        'create-campaign',
        { name: 'wgui-ext-ensured', description: 'profile backfill' },
        { token: user.jwt }
      );
      assertEquals(created.body?.status, 'success');
      const campaignId = created.body?.data?.id;
      assert(typeof campaignId === 'number');
      await admin.from('campaign').delete().eq('id', campaignId);
    } finally {
      await admin.from('campaign').delete().eq('user_id', user.userId);
      await admin.from('public_user').delete().eq('user_id', user.userId);
      await admin.auth.admin.deleteUser(user.userId);
    }
  },
});

Deno.test({
  name: 'wgui-ext: a player gets the whole campaign roster, which find-character does not give them',
  ignore: skip,
  async fn() {
    const gm = await createSignedInUser();
    const ally = await createSignedInUser();
    const { userId: playerId, jwt: playerJwt } = await ensureTestUser();
    const campaign = await seedCampaign(gm.userId);
    const playerCharacter = await seedCharacter(playerId, campaign.id);
    const allyCharacter = await seedCharacter(ally.userId, campaign.id);

    try {
      const roster = await callFunction(
        'wgui-ext-find-campaign-characters',
        { campaign_id: campaign.id },
        { token: playerJwt }
      );
      assertEquals(roster.body?.status, 'success');
      assertEquals(
        (roster.body.data as { id: number }[]).map((c) => c.id).sort((a, b) => a - b),
        [playerCharacter.id, allyCharacter.id].sort((a, b) => a - b),
        'a player must see every character in the campaign'
      );

      const stock = await callFunction(
        'find-character',
        { campaign_id: campaign.id },
        { token: playerJwt }
      );
      assertEquals(stock.body?.status, 'success');
      assertEquals(
        (stock.body.data as { id: number }[]).map((c) => c.id),
        [playerCharacter.id],
        'stock find-character must still show a player only their own PCs'
      );
    } finally {
      await admin.from('character').delete().in('id', [playerCharacter.id, allyCharacter.id]);
      await admin.from('campaign').delete().eq('id', campaign.id);
      await admin.auth.admin.deleteUser(gm.userId);
      await admin.auth.admin.deleteUser(ally.userId);
    }
  },
});

Deno.test({
  name: 'wgui-ext: join-campaign sets campaign_id when the caller knows the join key',
  ignore: skip,
  async fn() {
    const gm = await createSignedInUser();
    const player = await createSignedInUser();
    const campaign = await seedCampaign(gm.userId);
    const character = await seedCharacter(player.userId, null);

    try {
      const joined = await callFunction(
        'wgui-ext-join-campaign',
        { character_id: character.id, join_key: campaign.join_key },
        { token: player.jwt }
      );
      assertEquals(joined.body?.status, 'success');
      assertEquals(joined.body?.data?.character?.campaign_id, campaign.id);
      assertEquals(joined.body?.data?.already, false);
      assertEquals(joined.body?.data?.campaign?.join_key, undefined);

      const { data: saved } = await admin.from('character').select('campaign_id').eq('id', character.id).single();
      assertEquals(saved?.campaign_id, campaign.id);

      const badKey = await callFunction(
        'wgui-ext-join-campaign',
        { character_id: character.id, join_key: 'nope-nope' },
        { token: player.jwt }
      );
      assertEquals(badKey.status, 400);

      const outsider = await createSignedInUser();
      try {
        const stolen = await callFunction(
          'wgui-ext-join-campaign',
          { character_id: character.id, join_key: campaign.join_key },
          { token: outsider.jwt }
        );
        assertEquals(stolen.status, 403);
      } finally {
        await admin.auth.admin.deleteUser(outsider.userId);
      }
    } finally {
      await admin.from('character').delete().eq('id', character.id);
      await admin.from('campaign').delete().eq('id', campaign.id);
      await admin.auth.admin.deleteUser(gm.userId);
      await admin.auth.admin.deleteUser(player.userId);
    }
  },
});

Deno.test({
  name: 'wgui-ext: GM add-campaign-character attaches any PC by id',
  ignore: skip,
  async fn() {
    const gm = await createSignedInUser();
    const player = await createSignedInUser();
    const campaign = await seedCampaign(gm.userId);
    const character = await seedCharacter(player.userId, null);

    try {
      const attached = await callFunction(
        'wgui-ext-gm-add-campaign-character',
        { campaign_id: campaign.id, character_id: character.id },
        { token: gm.jwt },
      );
      assertEquals(attached.body?.status, 'success');
      assertEquals(attached.body?.data?.character?.campaign_id, campaign.id);
      assertEquals(attached.body?.data?.already, false);

      const { data: saved } = await admin.from('character').select('campaign_id').eq('id', character.id).single();
      assertEquals(saved?.campaign_id, campaign.id);

      const again = await callFunction(
        'wgui-ext-gm-add-campaign-character',
        { campaign_id: campaign.id, character_id: character.id },
        { token: gm.jwt },
      );
      assertEquals(again.body?.status, 'success');
      assertEquals(again.body?.data?.already, true);

      const notGm = await callFunction(
        'wgui-ext-gm-add-campaign-character',
        { campaign_id: campaign.id, character_id: character.id },
        { token: player.jwt },
      );
      assertEquals(notGm.status, 403);

      const missing = await callFunction(
        'wgui-ext-gm-add-campaign-character',
        { campaign_id: campaign.id, character_id: 9_999_999 },
        { token: gm.jwt },
      );
      assertEquals(missing.status, 404);
    } finally {
      await admin.from('character').delete().eq('id', character.id);
      await admin.from('campaign').delete().eq('id', campaign.id);
      await admin.auth.admin.deleteUser(gm.userId);
      await admin.auth.admin.deleteUser(player.userId);
    }
  },
});

Deno.test({
  name: 'wgui-ext: a player can patch dice state and only delete rolls they initiated',
  ignore: skip,
  async fn() {
    const gm = await createSignedInUser();
    const player = await createSignedInUser();
    const campaign = await seedCampaign(gm.userId);
    const character = await seedCharacter(player.userId, campaign.id);
    const encounter = await seedEncounter(gm.userId, campaign.id, [character.id]);

    try {
      const gmRoll = {
        id: 'gm-roll',
        title: 'Secret',
        dc: 20,
        defaultStat: 'PERCEPTION',
        entries: [{ name: 'Ulysses', ally: true, calculation: 'd20', total: 12 }],
      };
      await admin.from('encounter').update({
        meta_data: {
          party_level: 1,
          dice_roll_log: [gmRoll],
          dice_roll_state: { title: 'Keep me', dc: 15, stat: 'PERCEPTION', side: 'enemies' },
        },
      }).eq('id', encounter.id);

      const playerState = await callFunction(
        'wgui-ext-patch-encounter-dice',
        {
          campaign_id: campaign.id,
          encounter_id: encounter.id,
          dice_roll_state: { title: 'Party check', dc: 17, stat: 'SAVE_WILL', results: {} },
        },
        { token: player.jwt }
      );
      assertEquals(playerState.body?.status, 'success');
      assertEquals(playerState.body?.data?.dice_roll_state?.title, 'Party check');
      assertEquals(playerState.body?.data?.dice_roll_state?.dc, 17);
      assertEquals(playerState.body?.data?.dice_roll_state?.stat, 'SAVE_WILL');
      assertEquals(playerState.body?.data?.dice_roll_state?.side, 'enemies');

      const playerRoll = {
        id: 'player-roll',
        title: 'Mine',
        dc: 17,
        defaultStat: 'SAVE_WILL',
        initiated_by_user_id: player.userId,
        entries: [{ name: 'Ulysses', ally: true, calculation: 'd20', total: 18 }],
      };
      const appended = await callFunction(
        'wgui-ext-patch-encounter-dice',
        {
          campaign_id: campaign.id,
          encounter_id: encounter.id,
          dice_roll_log: [gmRoll, playerRoll],
        },
        { token: player.jwt }
      );
      assertEquals(appended.body?.status, 'success');
      assertEquals(appended.body?.data?.dice_roll_log?.length, 2);

      const stripped = await callFunction(
        'wgui-ext-patch-encounter-dice',
        {
          campaign_id: campaign.id,
          encounter_id: encounter.id,
          dice_roll_log: [],
        },
        { token: player.jwt }
      );
      assertEquals(stripped.body?.status, 'success');
      assertEquals(stripped.body?.data?.dice_roll_log?.length, 1);
      assertEquals(stripped.body?.data?.dice_roll_log?.[0]?.id, 'gm-roll');

      const bench = await createSignedInUser();
      const benchCharacter = await seedCharacter(bench.userId, campaign.id);
      const hidden = await seedEncounter(gm.userId, campaign.id, [character.id]);
      await admin.from('encounter').update({
        meta_data: { party_level: 1, player_visible: false },
      }).eq('id', hidden.id);
      try {
        const offRoster = await callFunction(
          'wgui-ext-patch-encounter-dice',
          {
            campaign_id: campaign.id,
            encounter_id: encounter.id,
            dice_roll_state: { title: 'From the bench', dc: 12, stat: 'PERCEPTION', results: {} },
          },
          { token: bench.jwt }
        );
        assertEquals(offRoster.body?.status, 'success');
        assertEquals(offRoster.body?.data?.dice_roll_state?.title, 'From the bench');

        const refused = await callFunction(
          'wgui-ext-patch-encounter-dice',
          {
            campaign_id: campaign.id,
            encounter_id: hidden.id,
            dice_roll_state: { title: 'nope' },
          },
          { token: bench.jwt }
        );
        assertEquals(refused.status, 403);
      } finally {
        await admin.from('encounter').delete().eq('id', hidden.id);
        await admin.from('character').delete().eq('id', benchCharacter.id);
        await admin.auth.admin.deleteUser(bench.userId);
      }
    } finally {
      await admin.from('encounter').delete().eq('id', encounter.id);
      await admin.from('character').delete().eq('id', character.id);
      await admin.from('campaign').delete().eq('id', campaign.id);
      await admin.auth.admin.deleteUser(gm.userId);
      await admin.auth.admin.deleteUser(player.userId);
    }
  },
});

Deno.test({
  name: 'wgui-ext: a player can add and remove party members unless the GM turns it off',
  ignore: skip,
  async fn() {
    const gm = await createSignedInUser();
    const player = await createSignedInUser();
    const campaign = await seedCampaign(gm.userId);
    const character = await seedCharacter(player.userId, campaign.id);
    const other = await seedCharacter(gm.userId, campaign.id);

    try {
      const added = await callFunction(
        'wgui-ext-patch-party',
        { campaign_id: campaign.id, party_ids: [character.id, other.id] },
        { token: player.jwt },
      );
      assertEquals(added.body?.status, 'success');
      assertEquals(added.body?.data?.party_ids, [character.id, other.id]);

      const removed = await callFunction(
        'wgui-ext-patch-party',
        { campaign_id: campaign.id, party_ids: [other.id] },
        { token: player.jwt },
      );
      assertEquals(removed.body?.status, 'success');
      assertEquals(removed.body?.data?.party_ids, [other.id]);

      const { data: stored } = await admin.from('campaign').select('meta_data').eq('id', campaign.id).single();
      assertEquals(stored?.meta_data?.party_ids, [other.id]);

      await admin.from('campaign').update({
        meta_data: { ...(stored?.meta_data ?? {}), settings: { players_manage_party: false } },
      }).eq('id', campaign.id);
      const locked = await callFunction(
        'wgui-ext-patch-party',
        { campaign_id: campaign.id, party_ids: [character.id] },
        { token: player.jwt },
      );
      assertEquals(locked.status, 403);

      const stranger = await createSignedInUser();
      try {
        const forbidden = await callFunction(
          'wgui-ext-patch-party',
          { campaign_id: campaign.id, party_ids: [] },
          { token: stranger.jwt },
        );
        assertEquals(forbidden.status, 403);
      } finally {
        await admin.auth.admin.deleteUser(stranger.userId);
      }
    } finally {
      await admin.from('character').delete().eq('id', character.id);
      await admin.from('character').delete().eq('id', other.id);
      await admin.from('campaign').delete().eq('id', campaign.id);
      await admin.auth.admin.deleteUser(gm.userId);
      await admin.auth.admin.deleteUser(player.userId);
    }
  },
});
