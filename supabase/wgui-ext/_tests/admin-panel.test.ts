// Tests for the admin panel overlay (WGUI #123): the shared admin unlock helper, the
// overlay admin-* functions, the rewired WGUI admin endpoints, and the compose copy list.
//
// Run from a functions tree that has upstream _shared plus supabase/wgui-ext copied in:
//   deno test --allow-read --allow-env --import-map=_tests/admin-panel-stubs/import_map.json _tests/admin-panel.test.ts
// The import map swaps std/server and @supabase/supabase-js for in-memory stubs, so the real
// upstream helpers.connect() and the overlay handlers run without a stack.
import { assert, assertEquals, assertMatch } from 'https://deno.land/std@0.224.0/assert/mod.ts';
import { state, resetState, createClient } from './admin-panel-stubs/supabase-js.mjs';
import {
  issueAdminUnlockToken,
  requireAdminUnlock,
  requireAdminUnlockForCaller,
  timingSafeEqualStr,
} from '../_wgui-ext/admin-access.ts';

const ENV: Record<string, string> = {
  SUPABASE_URL: 'http://stub',
  SUPABASE_ANON_KEY: 'anon',
  SUPABASE_SERVICE_ROLE_KEY: 'service',
  JWT_SECRET: 'test-jwt-secret',
  ADMIN_PANEL_PASSWORD: 'pw-for-tests',
};
for (const [k, v] of Object.entries(ENV)) Deno.env.set(k, v);

const FNS = [
  'admin-unlock',
  'admin-list-players',
  'wgui-ext-admin-list-characters',
  'admin-get-player-characters',
  'admin-get-player-campaigns',
  'admin-get-character',
  'admin-reveal-email',
  'wgui-ext-admin-list-player-shops',
  'wgui-ext-admin-reassign-ownership',
];
const handlers: Record<string, (req: Request) => Promise<Response>> = {};
for (const fn of FNS) {
  await import('../' + fn + '/index.ts');
  handlers[fn] = (globalThis as any).__wguiTestHandler;
}

const ADMIN = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const OTHER = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const PLAYER = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';

function jwt(claims: Record<string, unknown>): string {
  const b64 = (o: unknown) => btoa(JSON.stringify(o)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  return b64({ alg: 'HS256' }) + '.' + b64(claims) + '.sig';
}
const adminSession = jwt({ sub: ADMIN, session_id: 'sess-admin' });
const otherSession = jwt({ sub: OTHER, session_id: 'sess-other' });
const apiKeyMinted = jwt({ sub: ADMIN }); // no session_id: what an API key becomes

function seed() {
  resetState();
  Deno.env.set('ADMIN_PANEL_PASSWORD', ENV.ADMIN_PANEL_PASSWORD);
  state.users[adminSession] = { id: ADMIN };
  state.users[otherSession] = { id: OTHER };
  state.users[apiKeyMinted] = { id: ADMIN };
  state.tables.public_user = [
    { id: 1, user_id: ADMIN, display_name: 'Admin', deactivated: false },
    { id: 2, user_id: OTHER, display_name: 'Other', deactivated: false },
    { id: 3, user_id: PLAYER, display_name: 'Player', deactivated: false },
  ];
  state.authUsers[PLAYER] = { id: PLAYER, email: 'player@example.com' };
  state.tables.admin_audit_log = [];
  state.tables.character = [
    { id: 10, user_id: PLAYER, name: 'Hero', level: 3, campaign_id: 5, updated_at: 'u', details: { class: { name: 'Fighter' } } },
  ];
  state.tables.campaign = [
    { id: 5, user_id: PLAYER, name: 'Camp', description: null, created_at: 'c', join_key: 'jk', meta_data: {} },
  ];
  state.tables.syndicated_nodes = [];
}

async function call(fn: string, body: unknown, token: string | null = adminSession) {
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (token) headers.authorization = 'Bearer ' + token;
  const res = await handlers[fn](
    new Request('http://stub/functions/v1/' + fn, { method: 'POST', headers, body: JSON.stringify(body) }),
  );
  const json = await res.json().catch(() => null);
  return { status: res.status, json, code: json?.data?.code ?? json?.code };
}

async function unlock(token = adminSession): Promise<string> {
  const r = await call('admin-unlock', { password: ENV.ADMIN_PANEL_PASSWORD }, token);
  assertEquals(r.status, 200, JSON.stringify(r.json));
  return r.json.data.token;
}

async function lockedCode(userId: string, token: unknown): Promise<string> {
  try {
    await requireAdminUnlock(userId, token);
    return '';
  } catch (e) {
    return (e as any).code;
  }
}

Deno.test('timingSafeEqualStr compares full strings', async () => {
  assert(await timingSafeEqualStr('abc', 'abc'));
  assert(!(await timingSafeEqualStr('abc', 'abd')));
  assert(!(await timingSafeEqualStr('abc', 'abcd')));
});

Deno.test('unlock tokens verify for the bound user only, and reject tampering', async () => {
  seed();
  const { token, expires_at } = await issueAdminUnlockToken(ADMIN);
  assert(expires_at > Date.now() / 1000);
  await requireAdminUnlock(ADMIN, token);
  assertEquals(await lockedCode(OTHER, token), 'ADMIN_LOCKED');
  assertEquals(await lockedCode(ADMIN, token.slice(0, -2) + 'xx'), 'ADMIN_LOCKED');
  assertEquals(await lockedCode(ADMIN, 'garbage'), 'ADMIN_LOCKED');
  assertEquals(await lockedCode(ADMIN, undefined), 'ADMIN_LOCKED');
});

Deno.test('changing the admin password invalidates outstanding unlock tokens', async () => {
  seed();
  const { token } = await issueAdminUnlockToken(ADMIN);
  Deno.env.set('ADMIN_PANEL_PASSWORD', 'rotated');
  assertEquals(await lockedCode(ADMIN, token), 'ADMIN_LOCKED');
});

Deno.test('admin-unlock: wrong password is audited and rejected, right password returns a token', async () => {
  seed();
  const bad = await call('admin-unlock', { password: 'nope' });
  assertEquals(bad.status, 401);
  assertEquals(bad.code, 'BAD_ADMIN_PASSWORD');
  assertEquals(state.tables.admin_audit_log.map((r: any) => r.action), ['admin_unlock_failed']);

  const ok = await call('admin-unlock', { password: ENV.ADMIN_PANEL_PASSWORD });
  assertEquals(ok.status, 200);
  assertEquals(typeof ok.json.data.token, 'string');
  assertEquals(typeof ok.json.data.expires_at, 'number');
  assertEquals(state.tables.admin_audit_log.map((r: any) => r.action), ['admin_unlock_failed', 'admin_unlock']);
});

Deno.test('admin-unlock: five recent failures rate-limit the caller', async () => {
  seed();
  for (let i = 0; i < 5; i++) await call('admin-unlock', { password: 'nope' });
  const r = await call('admin-unlock', { password: ENV.ADMIN_PANEL_PASSWORD });
  assertEquals(r.status, 429);
  assertEquals(r.code, 'RATE_LIMITED');
});

Deno.test('admin-unlock: unset ADMIN_PANEL_PASSWORD returns 503 ADMIN_NOT_CONFIGURED', async () => {
  seed();
  Deno.env.set('ADMIN_PANEL_PASSWORD', '');
  const r = await call('admin-unlock', { password: 'x' });
  assertEquals(r.status, 503);
  assertEquals(r.code, 'ADMIN_NOT_CONFIGURED');
});

Deno.test('admin-unlock: signed-out caller is rejected', async () => {
  seed();
  const r = await call('admin-unlock', { password: ENV.ADMIN_PANEL_PASSWORD }, null);
  assertEquals(r.status, 401);
});

const lockedCalls: Array<[string, Record<string, unknown>]> = [
  ['admin-list-players', {}],
  ['wgui-ext-admin-list-characters', {}],
  ['admin-get-player-characters', { user_id: PLAYER }],
  ['admin-get-player-campaigns', { user_id: PLAYER }],
  ['admin-get-character', { character_id: 10 }],
  ['admin-reveal-email', { user_id: PLAYER }],
  ['wgui-ext-admin-list-player-shops', { user_id: PLAYER }],
  ['wgui-ext-admin-reassign-ownership', { kind: 'character', id: 10, to_user_id: OTHER }],
];

Deno.test('every admin endpoint is locked without an unlock token (no 503 ADMIN_UNLOCK_UNAVAILABLE)', async () => {
  for (const [fn, body] of lockedCalls) {
    seed();
    const r = await call(fn, body);
    assertEquals(r.status, 401, fn + ': ' + JSON.stringify(r.json));
    assertEquals(r.code, 'ADMIN_LOCKED', fn);
  }
});

Deno.test('an unlock token issued to one user does not unlock another user', async () => {
  seed();
  const token = await unlock(adminSession);
  for (const [fn, body] of lockedCalls) {
    const r = await call(fn, { ...body, admin_unlock: token }, otherSession);
    assertEquals(r.code, 'ADMIN_LOCKED', fn + ': ' + JSON.stringify(r.json));
  }
});

Deno.test('unlocked admin can list players, characters, campaigns, a character, and reveal an email', async () => {
  seed();
  const admin_unlock = await unlock();
  state.rpc.admin_player_overview = () => [
    { user_id: PLAYER, display_name: 'Player', masked_email: 'pl***@example.com', campaign_count: 1, total_count: 1 },
  ];

  const players = await call('admin-list-players', { admin_unlock, sort: 'name', direction: 'asc' });
  assertEquals(players.status, 200, JSON.stringify(players.json));
  assertEquals(players.json.data.total, 1);
  assertEquals(players.json.data.players[0].user_id, PLAYER);
  assertEquals(players.json.data.players[0].total_count, undefined);
  const rpcCall = state.calls.find((c: any) => c.rpc === 'admin_player_overview');
  assertEquals(rpcCall.args.p_sort, 'name');

  const chars = await call('admin-get-player-characters', { admin_unlock, user_id: PLAYER });
  assertEquals(chars.status, 200, JSON.stringify(chars.json));
  assertEquals(chars.json.data[0].class, 'Fighter');

  const roster = await call('wgui-ext-admin-list-characters', { admin_unlock });
  assertEquals(roster.status, 200, JSON.stringify(roster.json));
  assertEquals(roster.json.data[0].id, 10);
  assertEquals(roster.json.data[0].class_label, 'Fighter');
  assertEquals(roster.json.data[0].level, 3);
  assertEquals(roster.json.data[0].campaign_name, 'Camp');
  assertEquals(roster.json.data[0].owner_display_name, 'Player');
  assertEquals(roster.json.data[0].masked_email, 'p***@example.com');

  state.rpc.admin_character_list = () => [{
    id: 10,
    name: 'Hero',
    ancestry: null,
    class_label: 'Fighter',
    level: 3,
    campaign_id: 5,
    campaign_name: 'Camp',
    image_url: null,
    user_id: PLAYER,
    owner_display_name: 'Player',
    masked_email: 'p***@example.com',
  }];
  const rpcRoster = await call('wgui-ext-admin-list-characters', { admin_unlock });
  assertEquals(rpcRoster.status, 200, JSON.stringify(rpcRoster.json));
  assert(state.calls.some((c: any) => c.rpc === 'admin_character_list'));

  const camps = await call('admin-get-player-campaigns', { admin_unlock, user_id: PLAYER });
  assertEquals(camps.status, 200, JSON.stringify(camps.json));
  assertEquals(camps.json.data[0].join_key, 'jk');
  assertEquals(camps.json.data[0].characters[0].name, 'Hero');

  const one = await call('admin-get-character', { admin_unlock, character_id: 10 });
  assertEquals(one.status, 200, JSON.stringify(one.json));
  assertEquals(one.json.data.owner_display_name, 'Player');
  assertEquals(one.json.data.campaign_name, 'Camp');

  const email = await call('admin-reveal-email', { admin_unlock, user_id: PLAYER });
  assertEquals(email.status, 200, JSON.stringify(email.json));
  assertEquals(email.json.data.email, 'player@example.com');
  assert(state.tables.admin_audit_log.some((r: any) => r.action === 'reveal_email' && r.target_user_id === PLAYER));
});

Deno.test('WGUI shop list and ownership reassign accept the unlock token', async () => {
  seed();
  const admin_unlock = await unlock();
  const shops = await call('wgui-ext-admin-list-player-shops', { admin_unlock, user_id: PLAYER });
  assertEquals(shops.status, 200, JSON.stringify(shops.json));

  const moved = await call('wgui-ext-admin-reassign-ownership', { admin_unlock, kind: 'character', id: 10, to_user_id: OTHER });
  assertEquals(moved.status, 200, JSON.stringify(moved.json));
  assertEquals(moved.json.data.previous_user_id, PLAYER);
  assertEquals(state.tables.character[0].user_id, OTHER);
});

Deno.test('WGUI admin endpoints still reject API-key tokens even with a valid unlock token', async () => {
  seed();
  const { token } = await issueAdminUnlockToken(ADMIN);
  for (const fn of ['admin-get-player-campaigns', 'wgui-ext-admin-list-player-shops', 'wgui-ext-admin-reassign-ownership']) {
    const body = lockedCalls.find(([f]) => f === fn)![1];
    const r = await call(fn, { ...body, admin_unlock: token }, apiKeyMinted);
    assertEquals(r.status, 401, fn + ': ' + JSON.stringify(r.json));
  }
});

Deno.test('requireAdminUnlockForCaller returns the caller id once unlocked', async () => {
  seed();
  const { token } = await issueAdminUnlockToken(ADMIN);
  const c = createClient('http://stub', 'anon', { global: { headers: { Authorization: 'Bearer ' + adminSession } } });
  assertEquals(await requireAdminUnlockForCaller(c, adminSession, { admin_unlock: token }), ADMIN);
});

const overlay = new URL('..', import.meta.url);
// Works both in the repo (supabase/wgui-ext/_tests) and in a copied functions tree.
async function findRepo(): Promise<URL> {
  let dir = new URL('./', import.meta.url);
  for (let i = 0; i < 6; i++) {
    try {
      await Deno.stat(new URL('docker/wgui-functions.compose.yml', dir));
      return dir;
    } catch { /* keep walking up */ }
    dir = new URL('../', dir);
  }
  throw new Error('repo root not found');
}
const repo = await findRepo();

Deno.test('no overlay admin file imports the missing wanderers-guide _shared/admin-panel.ts or admin-access.ts', async () => {
  for (const dir of FNS) {
    const src = await Deno.readTextFile(new URL(dir + '/index.ts', overlay));
    const imports = [...src.matchAll(/^import[^;]*from '([^']+)'/gm)].map((m) => m[1]);
    assert(!imports.some((i) => /admin-panel\.ts$/.test(i)), dir + ' imports admin-panel.ts');
    assert(!imports.some((i) => /_shared\/admin-access\.ts$/.test(i)), dir + ' imports _shared/admin-access.ts');
    assertMatch(src, /_wgui-ext\/admin-access\.ts/);
  }
  // Every relative import in the shared overlay helpers resolves to a file that ships in the
  // overlay or exists in upstream main's _shared.
  const upstreamShared = new Set(['helpers.ts', 'http-errors.ts', 'content', 'content.d.ts', 'cors.ts']);
  for (const rel of ['_wgui-ext/admin-access.ts', '_wgui-ext/shared.ts']) {
    const src = await Deno.readTextFile(new URL(rel, overlay));
    for (const m of src.matchAll(/from '(\.[^']+)'/g)) {
      const target = new URL(m[1], new URL(rel, overlay));
      if (target.pathname.includes('/_shared/')) {
        assert(upstreamShared.has(target.pathname.split('/').pop()!), rel + ' imports ' + m[1]);
      } else {
        assert((await Deno.stat(target)).isFile, rel + ' imports missing ' + m[1]);
      }
    }
  }
});

Deno.test('compose copies every admin-* overlay directory and _wgui-ext into the functions container', async () => {
  const compose = await Deno.readTextFile(new URL('docker/wgui-functions.compose.yml', repo));
  assertMatch(compose, /for dir in \/wgui-fn\/ext\/admin-\*; do\s+cp -a "\$\$dir" \/home\/deno\/functions\//);
  assertMatch(compose, /\/wgui-fn\/ext\/_wgui-ext/);
  assertMatch(compose, /ADMIN_PANEL_PASSWORD: \$\{ADMIN_PANEL_PASSWORD:-\}/);
  const dirs: string[] = [];
  for await (const e of Deno.readDir(overlay)) if (e.isDirectory && e.name.startsWith('admin-')) dirs.push(e.name);
  assertEquals(dirs.sort(), ['admin-get-character', 'admin-get-player-campaigns', 'admin-get-player-characters', 'admin-list-players', 'admin-reveal-email', 'admin-unlock']);
  assert((await Deno.stat(new URL('wgui-ext-admin-list-characters/index.ts', overlay))).isFile);
  assert((await Deno.stat(new URL('supabase/wgui-admin-players.sql', repo))).isFile);
});

Deno.test('admin UI endpoint names all have an overlay directory', async () => {
  const api = await Deno.readTextFile(new URL('src/pages/admin_panel/players/admin-api.ts', repo));
  const names = new Set([...api.matchAll(/(?:adminRequest<.+?>|functions\.invoke)\(\s*'([a-z-]+)'/gs)].map((m) => m[1]));
  assert(names.size >= 7, [...names].join(','));
  names.add('admin-unlock');
  for (const n of names) assert((await Deno.stat(new URL(n + '/index.ts', overlay))).isFile, 'missing overlay function ' + n);
});
