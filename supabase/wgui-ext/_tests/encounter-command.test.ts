import { assertEquals } from 'https://deno.land/std@0.203.0/assert/mod.ts';
import { createClient, SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2.7.1';
import { creatureRequiredColumns, encounterRequiredColumns } from '../_wgui-ext/seed-defaults.ts';

const SUPABASE_URL = Deno.env.get('PUBLIC_SUPABASE_URL') ?? Deno.env.get('SUPABASE_URL') ?? 'http://127.0.0.1:54321';
const SERVICE_ROLE_KEY = Deno.env.get('SERVICE_ROLE_KEY') ?? Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
const ANON_KEY = Deno.env.get('PUBLIC_ANON_KEY') ?? Deno.env.get('ANON_KEY') ?? Deno.env.get('SUPABASE_ANON_KEY') ?? '';
const FUNCTIONS_URL = SUPABASE_URL + '/functions/v1';
const NO_BG_REFRESH = { auth: { persistSession: false, autoRefreshToken: false } };
const admin: SupabaseClient = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, NO_BG_REFRESH);
const skip = !SERVICE_ROLE_KEY || !ANON_KEY;

async function user() {
  const email = 'wgui-command-' + crypto.randomUUID().slice(0, 8) + '@wanderersguide.test';
  const password = 'test1234';
  const created = await admin.auth.admin.createUser({ email, password, email_confirm: true });
  if (created.error || !created.data.user) throw created.error ?? new Error('user create failed');
  const anon = createClient(SUPABASE_URL, ANON_KEY, NO_BG_REFRESH);
  const signed = await anon.auth.signInWithPassword({ email, password });
  if (signed.error || !signed.data.session) throw signed.error ?? new Error('user sign-in failed');
  return { id: created.data.user.id, jwt: signed.data.session.access_token };
}

async function call(name: string, body: unknown, jwt?: string) {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (jwt) headers.Authorization = 'Bearer ' + jwt;
  const response = await fetch(FUNCTIONS_URL + '/' + name, {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
  });
  const text = await response.text();
  return { status: response.status, body: JSON.parse(text) };
}

async function campaign(userId: string) {
  const result = await admin.from('campaign').insert({
    user_id: userId,
    name: 'wgui-command-' + crypto.randomUUID().slice(0, 8),
    join_key: 'command-' + crypto.randomUUID().slice(0, 8),
  }).select().single();
  if (result.error || !result.data) throw result.error ?? new Error('campaign seed failed');
  return result.data;
}

async function character(userId: string, campaignId: number | null) {
  const result = await admin.from('character').insert({
    user_id: userId,
    name: 'wgui-command-character',
    level: 1,
    campaign_id: campaignId,
  }).select().single();
  if (result.error || !result.data) throw result.error ?? new Error('character seed failed');
  return result.data;
}

Deno.test({
  name: 'wgui encounter commands are GM-scoped and mutate only the requested combatant list',
  ignore: skip,
  async fn() {
    const gm = await user();
    const player = await user();
    const camp = await campaign(gm.id);
    const joined = await character(player.id, camp.id);
    const outsider = await character(gm.id, null);
    const combatantId = crypto.randomUUID();
    const creatureId = crypto.randomUUID();

    const encounterResult = await admin.from('encounter').insert({
      user_id: gm.id,
      campaign_id: camp.id,
      name: 'wgui-command-encounter',
      ...encounterRequiredColumns(),
      meta_data: { party_level: 1, party_size: 0, untouched: true },
      combatants: {
        list: [{
          _id: creatureId,
          type: 'CREATURE',
          ally: false,
          initiative: 5,
          creature: {
            id: 901,
            name: 'Command Creature',
            hp_current: 20,
            hp_temp: 0,
            details: { conditions: [] },
          },
        }],
      },
    }).select().single();
    if (encounterResult.error || !encounterResult.data) throw encounterResult.error ?? new Error('encounter seed failed');
    const encounter = encounterResult.data;

    try {
      const added = await call('wgui-ext-add-encounter-character', {
        campaign_id: camp.id,
        encounter_id: encounter.id,
        character_id: joined.id,
        encounter_revision: 0,
      }, gm.jwt);
      assertEquals(added.status, 200);
      assertEquals(added.body.status, 'success');
      const addedId = added.body.data.combatant._id;

      const duplicate = await call('wgui-ext-add-encounter-character', {
        campaign_id: camp.id,
        encounter_id: encounter.id,
        character_id: joined.id,
        encounter_revision: 1,
      }, gm.jwt);
      assertEquals(duplicate.status, 409);
      assertEquals(duplicate.body.code, 'CHARACTER_ALREADY_IN_ENCOUNTER');

      const patched = await call('wgui-ext-patch-encounter-combatant', {
        campaign_id: camp.id,
        encounter_id: encounter.id,
        combatant_id: creatureId,
        initiative: 12,
        hp_current: 7,
        conditions: [{ name: 'Frightened', value: 1 }],
        encounter_revision: 1,
      }, gm.jwt);
      assertEquals(patched.status, 200);
      assertEquals(patched.body.data.combatant.initiative, 12);
      assertEquals(patched.body.data.combatant.creature.hp_current, 7);
      assertEquals(patched.body.data.combatant.creature.details.conditions.length, 1);

      const playerAttempt = await call('wgui-ext-remove-encounter-character', {
        campaign_id: camp.id,
        encounter_id: encounter.id,
        combatant_id: creatureId,
        encounter_revision: 1,
      }, player.jwt);
      assertEquals(playerAttempt.status, 403);
      assertEquals(playerAttempt.body.code, 'GM_REQUIRED');

      const removed = await call('wgui-ext-remove-encounter-character', {
        campaign_id: camp.id,
        encounter_id: encounter.id,
        combatant_id: addedId,
        encounter_revision: 2,
      }, gm.jwt);
      assertEquals(removed.status, 200);
      assertEquals(removed.body.data.removed_combatant_id, addedId);

      const notJoined = await call('wgui-ext-add-encounter-character', {
        campaign_id: camp.id,
        encounter_id: encounter.id,
        character_id: outsider.id,
        encounter_revision: 3,
      }, gm.jwt);
      assertEquals(notJoined.status, 403);
      assertEquals(notJoined.body.code, 'CHARACTER_NOT_IN_CAMPAIGN');

      const saved = await admin.from('encounter').select('meta_data, combatants').eq('id', encounter.id).single();
      assertEquals(saved.data?.meta_data?.untouched, true);
      assertEquals(saved.data?.combatants?.list?.length, 1);
    } finally {
      await admin.from('encounter').delete().eq('id', encounter.id);
      await admin.from('character').delete().in('id', [joined.id, outsider.id]);
      await admin.from('campaign').delete().eq('id', camp.id);
      await admin.auth.admin.deleteUser(gm.id);
      await admin.auth.admin.deleteUser(player.id);
    }
  },
});

Deno.test({
  name: 'wgui-ext-roll-initiative fills empty initiative, rejects players, and keeps a retry idempotent',
  ignore: skip,
  async fn() {
    const gm = await user();
    const player = await user();
    const camp = await campaign(gm.id);
    const joined = await character(player.id, camp.id);
    const emptyId = crypto.randomUUID();
    const setId = crypto.randomUUID();
    const encounterResult = await admin.from('encounter').insert({
      user_id: gm.id,
      campaign_id: camp.id,
      name: 'wgui-initiative-encounter',
      ...encounterRequiredColumns(),
      meta_data: { party_level: 1, party_size: 0 },
      combatants: {
        list: [
          { _id: emptyId, type: 'CREATURE', ally: false, creature: { name: 'Empty' } },
          { _id: setId, type: 'CREATURE', ally: true, initiative: 8, creature: { name: 'Set' } },
          { _id: crypto.randomUUID(), type: 'CHARACTER', ally: true, character: joined.id },
        ],
      },
    }).select().single();
    if (encounterResult.error || !encounterResult.data) throw encounterResult.error ?? new Error('encounter seed failed');
    const encounter = encounterResult.data;

    try {
      const denied = await call('wgui-ext-roll-initiative', {
        campaign_id: camp.id,
        encounter_id: encounter.id,
        encounter_revision: 0,
        scope: 'empty',
        rolls: [{ combatant_id: emptyId, bonus: 4, source: 'Perception' }],
      }, player.jwt);
      assertEquals(denied.status, 403);
      assertEquals(denied.body.code, 'GM_REQUIRED');

      const rolled = await call('wgui-ext-roll-initiative', {
        campaign_id: camp.id,
        encounter_id: encounter.id,
        encounter_revision: 0,
        scope: 'empty',
        client_request_id: 'init-1',
        rolls: [
          { combatant_id: emptyId, bonus: 4, source: 'Perception' },
          { combatant_id: setId, bonus: 2, source: 'Perception' },
        ],
      }, gm.jwt);
      assertEquals(rolled.status, 200);
      assertEquals(rolled.body.data.rolled.length, 1);
      assertEquals(rolled.body.data.rolled[0]._id, emptyId);
      assertEquals(rolled.body.data.rolled[0].initiative, rolled.body.data.rolled[0].initiative_roll.die + 4);
      assertEquals(rolled.body.data.encounter_revision, 1);
      assertEquals(rolled.body.data.initiative_log_entry.entries.length, 3);
      assertEquals(rolled.body.data.initiative_log_entry.roll_batch, 1);
      assertEquals(rolled.body.data.initiative_log_entry.round, undefined);
      const pcEntry = rolled.body.data.initiative_log_entry.entries.find((entry: { calculation?: string }) => entry.calculation === 'Skipped');
      assertEquals(pcEntry?.name, 'wgui-command-character');

      const retry = await call('wgui-ext-roll-initiative', {
        campaign_id: camp.id,
        encounter_id: encounter.id,
        encounter_revision: 1,
        scope: 'all',
        client_request_id: 'init-1',
        rolls: [{ combatant_id: emptyId, bonus: 4, source: 'Perception' }],
      }, gm.jwt);
      assertEquals(retry.status, 200);
      assertEquals(retry.body.data.idempotent, true);
      assertEquals(retry.body.data.encounter_revision, 1);

      const saved = await admin.from('encounter').select('meta_data, combatants').eq('id', encounter.id).single();
      assertEquals(saved.data?.combatants?.list?.find((item: { _id: string }) => item._id === setId)?.initiative, 8);
      assertEquals(saved.data?.meta_data?.initiative_log?.length, 1);
    } finally {
      await admin.from('encounter').delete().eq('id', encounter.id);
      await admin.from('character').delete().eq('id', joined.id);
      await admin.from('campaign').delete().eq('id', camp.id);
      await admin.auth.admin.deleteUser(gm.id);
      await admin.auth.admin.deleteUser(player.id);
    }
  },
});

Deno.test({
  name: 'wgui-ext-add-encounter-creature and wgui-ext-remove-encounter-combatant are GM-only; the PC remove still rejects creatures',
  ignore: skip,
  async fn() {
    const gm = await user();
    const player = await user();
    const camp = await campaign(gm.id);
    const creatureCombatantId = crypto.randomUUID();
    const source = await admin.from('content_source').select('id').limit(1).maybeSingle();
    const creatureInsert = await admin.from('creature').insert({
      name: 'Goblin',
      level: -1,
      hp_current: 0,
      hp_temp: 0,
      ...creatureRequiredColumns(),
      ...(source.data?.id ? { content_source_id: source.data.id } : {}),
      operations: [{ data: { variable: 'MAX_HEALTH_BONUS', value: 16 } }],
      details: { description: 'test', conditions: [] },
    }).select('id').single();
    if (creatureInsert.error || !creatureInsert.data) {
      throw creatureInsert.error ?? new Error('creature seed failed');
    }
    const creatureRowId = creatureInsert.data.id as number;

    const encounterResult = await admin.from('encounter').insert({
      user_id: gm.id,
      campaign_id: camp.id,
      name: 'wgui-creature-encounter',
      ...encounterRequiredColumns(),
      meta_data: { party_level: 1, party_size: 0 },
      combatants: {
        list: [{
          _id: creatureCombatantId,
          type: 'CREATURE',
          ally: false,
          creature: { id: creatureRowId, name: 'Goblin', hp_current: 10 },
        }],
      },
    }).select().single();
    if (encounterResult.error || !encounterResult.data) throw encounterResult.error ?? new Error('encounter seed failed');
    const encounter = encounterResult.data;

    try {
      const stillCharacterOnly = await call('wgui-ext-remove-encounter-character', {
        campaign_id: camp.id,
        encounter_id: encounter.id,
        combatant_id: creatureCombatantId,
        encounter_revision: 0,
      }, gm.jwt);
      assertEquals(stillCharacterOnly.status, 400);
      assertEquals(stillCharacterOnly.body.code, 'CHARACTER_COMBATANT_REQUIRED');

      const playerRemove = await call('wgui-ext-remove-encounter-combatant', {
        campaign_id: camp.id,
        encounter_id: encounter.id,
        combatant_id: creatureCombatantId,
        encounter_revision: 0,
      }, player.jwt);
      assertEquals(playerRemove.status, 403);
      assertEquals(playerRemove.body.code, 'GM_REQUIRED');

      const added = await call('wgui-ext-add-encounter-creature', {
        campaign_id: camp.id,
        encounter_id: encounter.id,
        creature_id: creatureRowId,
        ally: false,
        encounter_revision: 0,
      }, gm.jwt);
      assertEquals(added.status, 200);
      assertEquals(added.body.status, 'success');
      assertEquals(added.body.data.combatant.type, 'CREATURE');
      assertEquals(added.body.data.combatant.creature.name, 'Goblin (2)');
      assertEquals(added.body.data.combatant.creature.hp_current, 16);
      assertEquals(added.body.data.encounter_revision, 1);

      const removed = await call('wgui-ext-remove-encounter-combatant', {
        campaign_id: camp.id,
        encounter_id: encounter.id,
        combatant_id: added.body.data.combatant._id,
        encounter_revision: 1,
      }, gm.jwt);
      assertEquals(removed.status, 200);
      assertEquals(removed.body.data.removed_combatant_id, added.body.data.combatant._id);
      assertEquals(removed.body.data.encounter_revision, 2);
    } finally {
      await admin.from('encounter').delete().eq('id', encounter.id);
      await admin.from('creature').delete().eq('id', creatureRowId);
      await admin.from('campaign').delete().eq('id', camp.id);
      await admin.auth.admin.deleteUser(gm.id);
      await admin.auth.admin.deleteUser(player.id);
    }
  },
});

Deno.test({
  name: 'wgui revision save: owner CAS, stale browser/dice rejection, stock update contract',
  ignore: skip,
  async fn() {
    const gm = await user();
    const outsider = await user();
    const camp = await campaign(gm.id);
    const seeded = await admin.from('encounter').insert({
      user_id: gm.id,campaign_id:camp.id,name:'revision fixture',...encounterRequiredColumns({ icon:'combat', color:'#359fdf' }),
      meta_data:{description:'keep'},combatants:{list:[]},
    }).select().single();
    if (seeded.error || !seeded.data) throw seeded.error ?? new Error('fixture seed failed');
    const encounter = seeded.data;
    try {
      const save = (jwt: string,revision:number,patch:Record<string,unknown>) => call('wgui-ext-save-encounter',{
        encounter_id:encounter.id,encounter_revision:revision,patch,
      },jwt);
      const denied = await save(outsider.jwt,0,{name:'Denied'});
      assertEquals(denied.status,403);
      const changed = await save(gm.jwt,0,{name:'Renamed'});
      assertEquals(changed.status,200);
      assertEquals(changed.body.data.meta_data.encounter_revision,1);
      assertEquals(changed.body.data.meta_data.description,'keep');
      assertEquals((await save(gm.jwt,0,{combatants:{list:[]}})).status,409);
      const staleDice = await call('wgui-ext-patch-encounter-dice',{
        campaign_id:camp.id,encounter_id:encounter.id,encounter_revision:0,dice_roll_log:[],
      },gm.jwt);
      assertEquals(staleDice.status,409);
      // Real upstream handler must preserve a current revision and reject stale snapshots.
      const stock = await call('create-encounter',{...changed.body.data,name:'Stock current'},gm.jwt);
      assertEquals(stock.body.status,'success');
      const current = await admin.from('encounter').select('*').eq('id',encounter.id).single();
      assertEquals(current.data?.name,'Stock current');
      assertEquals(current.data?.meta_data?.encounter_revision,2);
      const staleStock = await call('create-encounter',{...changed.body.data,name:'Stale stock'},gm.jwt);
      assertEquals(staleStock.body.status === 'success',false);
      const after = await admin.from('encounter').select('name,meta_data').eq('id',encounter.id).single();
      assertEquals(after.data?.name,'Stock current');
      assertEquals(after.data?.meta_data?.encounter_revision,2);
    } finally {
      await admin.from('encounter').delete().eq('id',encounter.id);
      await admin.from('campaign').delete().eq('id',camp.id);
      await admin.auth.admin.deleteUser(gm.id);
      await admin.auth.admin.deleteUser(outsider.id);
    }
  },
});
