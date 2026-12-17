import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { describe, it } from 'node:test';
import { createFoundryRelay } from './foundry-relay-core.mjs';

const ORIGIN = 'http://localhost:30000';
const CODE = 'test-code-value-ok';
const WORLD = 'price-of-prophecy-test';

async function listen(relay) {
  const server = createServer((req, res) => {
    relay.handle(req, res).catch(() => {
      if (!res.headersSent) res.writeHead(500).end();
    });
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address();
  return { server, base: `http://127.0.0.1:${port}` };
}

async function post(base, path, body, headers = {}) {
  const response = await fetch(`${base}${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: JSON.stringify(body),
  });
  const text = await response.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    json = null;
  }
  return { status: response.status, json, text };
}

async function connect(base, extra = {}) {
  return post(base, '/foundry-relay/v1/connect', { code: CODE, worldId: WORLD, origin: ORIGIN, ...extra });
}

function serveOne(base, token, answer) {
  return (async () => {
    const wait = await fetch(`${base}/foundry-relay/v1/wait`, { method: 'POST', headers: { 'x-wgi-relay-session': token } });
    const job = await wait.json();
    if (job.type === 'idle' || job.type === 'bye') return job;
    await post(base, '/foundry-relay/v1/respond', answer(job), { 'x-wgi-relay-session': token });
    return job;
  })();
}

describe('foundry relay', () => {
  it('accepts bounded world slugs verbatim and rejects malformed world IDs', async () => {
    const { server, base } = await listen(createFoundryRelay());
    try {
      const valid = ['price-of-prophecy-test','the-price-of-prophecy','World_A-2','a','a'.repeat(64)];
      const invalid = ['../x','a/b','a\\b','','a b','a'.repeat(65),'-world','world-','_world','world_','a.b','a\n',null,123];
      for (const [index,worldId] of valid.entries()) {
        const result = await connect(base,{worldId,code:CODE+'-valid-'+index});
        assert.equal(result.status,200,String(worldId));
        assert.equal(result.json.worldId,worldId);
      }
      for (const worldId of invalid) {
        assert.equal((await connect(base,{worldId,code:CODE+'-invalid'})).status,400,String(worldId));
      }
    } finally { server.close(); }
  });
  it('still rejects a hyphenated actor row ID and ignores a malformed folder ID', async () => {
    const {server,base} = await listen(createFoundryRelay());
    try {
      const joined=await connect(base);
      const token=joined.json.session;
      const bad=serveOne(base,token,job=>({requestId:job.requestId,ok:true,worldId:WORLD,characters:[{id:'actor-1',worldId:WORLD}]}));
      assert.equal((await post(base,'/foundry-relay/v1/characters',{code:CODE,origin:ORIGIN})).status,502);
      await bad;
      const good=serveOne(base,token,job=>({requestId:job.requestId,ok:true,worldId:WORLD,characters:[{id:'actor1',folderId:'folder-1',worldId:WORLD}]}));
      const listed=await post(base,'/foundry-relay/v1/characters',{code:CODE,origin:ORIGIN});
      await good;
      assert.equal(listed.status,200);
      assert.equal(listed.json.characters[0].folderId,undefined);
    } finally { server.close(); }
  });
  it('lists and reads one actor for the connected world, and strips biography', async () => {
    const { server, base } = await listen(createFoundryRelay({ allowOrigins: ['http://localhost:5194'] }));
    try {
      const joined = await connect(base);
      assert.equal(joined.status, 200);
      const token = joined.json.session;
      const listWait = serveOne(base, token, (job) => ({
        requestId: job.requestId,
        ok: true,
        worldId: WORLD,
        characters: [{ id: 'actor1', name: 'Reed', level: 3, ancestry: 'Human', className: 'Wizard', worldId: WORLD, notes: 'secret' }],
      }));
      const listed = await post(base, '/foundry-relay/v1/characters', { code: CODE, origin: ORIGIN });
      await listWait;
      assert.equal(listed.status, 200);
      assert.equal(listed.json.worldId, WORLD);
      assert.deepEqual(listed.json.characters, [
        { id: 'actor1', name: 'Reed', level: 3, ancestry: 'Human', className: 'Wizard', worldId: WORLD },
      ]);

      const actorWait = serveOne(base, token, (job) => ({
        requestId: job.requestId,
        ok: true,
        worldId: WORLD,
        actor: {
          _id: job.actorId,
          name: 'Reed',
          system: { details: { level: { value: 3 }, biography: { value: 'secret' } } },
          items: [{ name: 'Longsword' }],
          flags: { pf2e: { rulesSelections: { a: 1 } }, other: { secret: true } },
        },
      }));
      const read = await post(base, '/foundry-relay/v1/actor', { code: CODE, origin: ORIGIN, actorId: 'actor1' });
      const job = await actorWait;
      assert.equal(job.actorId, 'actor1');
      assert.equal(read.status, 200);
      assert.equal(read.json.worldId, WORLD);
      assert.equal(read.json.actor.system.details.biography, undefined);
      assert.equal(read.json.actor.items[0].name, 'Longsword');
      assert.deepEqual(read.json.actor.flags, { pf2e: { rulesSelections: { a: 1 } } });
      assert.equal(JSON.stringify(read.json).includes('secret'), false);
    } finally {
      server.close();
    }
  });

  it('logs a missing session without the connection code', async () => {
    const lines = [];
    const { server, base } = await listen(createFoundryRelay({ log: (line) => lines.push(line) }));
    try {
      const missing = await post(base, '/foundry-relay/v1/characters', { code: CODE, origin: 'foundry.unwhelm.net' });
      assert.equal(missing.status, 401);
      assert.equal(missing.json.debug, 'no-session');
      assert.equal(lines.some((line) => line.includes('read-rejected') && line.includes('no-session') && line.includes('https://foundry.unwhelm.net')), true);
      assert.equal(lines.some((line) => line.includes(CODE)), false);
    } finally {
      server.close();
    }
  });

  it('treats a bare public host as its https origin', async () => {
    const { server, base } = await listen(createFoundryRelay());
    try {
      const loopback = await post(base, '/foundry-relay/v1/characters', { code: CODE, origin: 'localhost:30000' });
      assert.equal(loopback.status, 401);
      const missing = await post(base, '/foundry-relay/v1/characters', { code: CODE, origin: 'foundry.unwhelm.net' });
      assert.equal(missing.status, 401);
      assert.equal(missing.json.message, 'Connection code rejected.');
      const joined = await post(base, '/foundry-relay/v1/connect', {
        code: CODE, worldId: WORLD, origin: 'foundry.unwhelm.net',
      });
      assert.equal(joined.status, 200);
      const token = joined.json.session;
      const wait = serveOne(base, token, (job) => ({
        requestId: job.requestId, ok: true, worldId: WORLD, characters: [],
      }));
      const listed = await post(base, '/foundry-relay/v1/characters', {
        code: CODE, origin: 'https://foundry.unwhelm.net',
      });
      await wait;
      assert.equal(listed.status, 200);
      assert.equal(listed.json.worldId, WORLD);
    } finally {
      server.close();
    }
  });

  it('rejects an unknown code, a mismatched origin, and a different world answer', async () => {
    const { server, base } = await listen(createFoundryRelay());
    try {
      const missing = await post(base, '/foundry-relay/v1/characters', { code: CODE, origin: ORIGIN });
      assert.equal(missing.status, 401);
      assert.equal(missing.json.message, 'Connection code rejected.');

      const joined = await connect(base);
      const token = joined.json.session;
      const otherOrigin = await post(base, '/foundry-relay/v1/characters', { code: CODE, origin: 'http://127.0.0.1:9' });
      assert.equal(otherOrigin.status, 401);

      const wait = serveOne(base, token, (job) => ({ requestId: job.requestId, ok: true, worldId: 'otherWorld', characters: [] }));
      const read = await post(base, '/foundry-relay/v1/characters', { code: CODE, origin: ORIGIN });
      await wait;
      assert.equal(read.status, 502);
      assert.equal(read.json.message, 'The Foundry world did not answer.');
    } finally {
      server.close();
    }
  });

  it('does not fetch the world origin, and refuses actor ids and credential URLs', async () => {
    const { server, base } = await listen(createFoundryRelay());
    try {
      const started = Date.now();
      const linkLocal = await post(base, '/foundry-relay/v1/characters', {
        code: CODE,
        origin: 'http://169.254.169.254',
      });
      assert.equal(linkLocal.status, 401);
      assert.ok(Date.now() - started < 1000);
      const badId = await post(base, '/foundry-relay/v1/actor', { code: CODE, origin: ORIGIN, actorId: '../etc' });
      assert.equal(badId.status, 401);
      const joined = await connect(base);
      assert.equal(joined.status, 200);
      const weird = await post(base, '/foundry-relay/v1/actor', { code: CODE, origin: ORIGIN, actorId: '../etc' });
      assert.equal(weird.status, 400);
      assert.equal((await post(base, '/foundry-relay/v1/actor', { code: CODE, origin: ORIGIN, actorId: 'actor-1' })).status, 400);
      const creds = await post(base, '/foundry-relay/v1/connect', {
        code: CODE + '2',
        worldId: WORLD,
        origin: 'http://user:pass@localhost:30000',
      });
      assert.equal(creds.status, 400);
    } finally {
      server.close();
    }
  });

  it('answers module auth failures with the rejection sentence and times out a silent world', async () => {
    const { server, base } = await listen(createFoundryRelay());
    try {
      const joined = await connect(base);
      const token = joined.json.session;
      const wait = serveOne(base, token, (job) => ({ requestId: job.requestId, ok: false, status: 403, worldId: WORLD }));
      const rejected = await post(base, '/foundry-relay/v1/characters', { code: CODE, origin: ORIGIN });
      await wait;
      assert.equal(rejected.status, 403);
      assert.equal(rejected.json.message, 'Connection code rejected.');

      const silent = await post(base, '/foundry-relay/v1/actor', { code: CODE, origin: ORIGIN, actorId: 'actor1' });
      assert.equal(silent.status, 502);
      assert.equal(silent.json.message, 'The Foundry world did not answer.');
    } finally {
      server.close();
    }
  });

  it('keeps the first world when another connect reuses the code, and allows the same world to replace itself', async () => {
    const { server, base } = await listen(createFoundryRelay({ allowOrigins: ['http://localhost:30000', 'http://localhost:5194'] }));
    try {
      const first = await connect(base);
      const stolen = await connect(base, { worldId: 'the-price-of-prophecy' });
      assert.equal(stolen.status, 409);
      const again = await connect(base);
      assert.equal(again.status, 200);
      assert.notEqual(again.json.session, first.json.session);
      const listWait = serveOne(base, again.json.session, (job) => ({
        requestId: job.requestId,
        ok: true,
        worldId: WORLD,
        characters: [],
      }));
      const listed = await post(base, '/foundry-relay/v1/characters', { code: CODE, origin: ORIGIN });
      await listWait;
      assert.equal(listed.status, 200);
      assert.equal(listed.json.worldId, WORLD);
    } finally {
      server.close();
    }
  });

  it('answers preflight only for an allowlisted origin, including private-network', async () => {
    const { server, base } = await listen(createFoundryRelay({ allowOrigins: ['http://localhost:30000'] }));
    try {
      const ok = await fetch(`${base}/foundry-relay/v1/connect`, {
        method: 'OPTIONS',
        headers: {
          origin: 'http://localhost:30000',
          'access-control-request-method': 'POST',
          'access-control-request-private-network': 'true',
        },
      });
      assert.equal(ok.status, 204);
      assert.equal(ok.headers.get('access-control-allow-origin'), 'http://localhost:30000');
      assert.equal(ok.headers.get('access-control-allow-private-network'), 'true');
      const denied = await fetch(`${base}/foundry-relay/v1/connect`, {
        method: 'OPTIONS',
        headers: { origin: 'https://evil.example', 'access-control-request-method': 'POST' },
      });
      assert.equal(denied.status, 403);
      assert.equal(denied.headers.get('access-control-allow-origin'), null);
      const short = await connect(base, { code: 'short-code' });
      assert.equal(short.status, 400);
    } finally {
      server.close();
    }
  });

  it('fetches portrait bytes only from the registered world origin', async () => {
    const png = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 0]);
    const originalFetch = globalThis.fetch;
    globalThis.fetch = async (url, init) => {
      if (String(url) === `${ORIGIN}/assets/face.png`) {
        return new Response(png, { status: 200, headers: { 'content-type': 'image/png' } });
      }
      return originalFetch(url, init);
    };
    const { server, base } = await listen(createFoundryRelay());
    try {
      assert.equal((await connect(base)).status, 200);
      assert.equal(
        (await post(base, '/foundry-relay/v1/asset', { code: CODE, origin: ORIGIN, path: '../etc' })).status,
        400,
      );
      const asset = await post(base, '/foundry-relay/v1/asset', {
        code: CODE,
        origin: ORIGIN,
        path: '/assets/face.png',
      });
      assert.equal(asset.status, 200);
      assert.equal(asset.json.mime, 'image/png');
      assert.equal(Buffer.from(asset.json.data, 'base64').length, png.length);
    } finally {
      globalThis.fetch = originalFetch;
      server.close();
    }
  });

  it('delivers a Foundry combat push to the waiting Wanderer\'s Guide page and drops monster stat blocks', async () => {
    const { server, base } = await listen(createFoundryRelay());
    try {
      const joined = await connect(base);
      const token = joined.json.session;
      const waiting = post(base, '/foundry-relay/v1/inbox', { code: CODE, origin: ORIGIN });
      await new Promise((resolve) => setTimeout(resolve, 30));
      const pushed = post(base, '/foundry-relay/v1/push', {
        worldId: WORLD,
        combatId: 'combat1',
        name: 'Ambush',
        combatants: [
          {
            kind: 'character',
            actorId: 'pcactor1',
            name: 'Val',
            initiative: 12,
            actor: {
              _id: 'pcactor1',
              name: 'Val',
              type: 'character',
              items: [{ name: 'Longsword', type: 'weapon' }],
              system: { details: { biography: { value: 'secret' } } },
              flags: { pf2e: { rulesSelections: { a: 1 } }, other: { note: 'nope' } },
            },
          },
          {
            kind: 'creature',
            name: 'Goblin Warrior',
            slug: 'goblin-warrior',
            disposition: -1,
            items: [{ name: 'Dogslicer' }],
            system: { attributes: { ac: { value: 16 } } },
          },
        ],
      }, { 'x-wgi-relay-session': token });
      const inbox = await waiting;
      assert.equal(inbox.status, 200);
      assert.equal(inbox.json.type, 'combat');
      assert.equal(inbox.json.combat.name, 'Ambush');
      assert.equal(inbox.json.combat.combatants[0].actor.system.details.biography, undefined);
      assert.equal(inbox.json.combat.combatants[0].actor.flags.pf2e.rulesSelections.a, 1);
      assert.equal(inbox.json.combat.combatants[0].actor.flags.other, undefined);
      assert.equal(inbox.json.combat.combatants[1].items, undefined);
      assert.equal(inbox.json.combat.combatants[1].system, undefined);
      assert.equal(inbox.json.combat.combatants[1].name, 'Goblin Warrior');
      const done = await post(base, '/foundry-relay/v1/inbox-result', {
        code: CODE,
        origin: ORIGIN,
        requestId: inbox.json.requestId,
        ok: true,
        encounterId: 44,
        message: 'Created Ambush.',
      });
      assert.equal(done.status, 200);
      const result = await pushed;
      assert.equal(result.status, 200);
      assert.equal(result.json.ok, true);
      assert.equal(result.json.encounterId, 44);
    } finally {
      server.close();
    }
  });

  it('rejects a combat push with no session, a mismatched actor, or a failed write', async () => {
    const { server, base } = await listen(createFoundryRelay());
    try {
      assert.equal((await post(base, '/foundry-relay/v1/push', { combatId: 'combat1', worldId: WORLD, combatants: [] })).status, 401);
      const joined = await connect(base);
      const token = joined.json.session;
      const badActor = await post(base, '/foundry-relay/v1/push', {
        worldId: WORLD,
        combatId: 'combat1',
        combatants: [{ kind: 'character', actorId: 'pcactor1', name: 'Val', actor: { _id: 'someoneelse', name: 'Val' } }],
      }, { 'x-wgi-relay-session': token });
      assert.equal(badActor.status, 400);
      const waiting = post(base, '/foundry-relay/v1/inbox', { code: CODE, origin: ORIGIN });
      await new Promise((resolve) => setTimeout(resolve, 30));
      const pushed = post(base, '/foundry-relay/v1/push', {
        worldId: WORLD,
        combatId: 'combat2',
        name: 'Trap',
        combatants: [{ kind: 'hazard', name: 'Hidden Pit', disposition: -1, system: { details: { disable: 'secret' } } }],
      }, { 'x-wgi-relay-session': token });
      const inbox = await waiting;
      assert.equal(inbox.json.combat.combatants[0].kind, 'hazard');
      assert.equal(inbox.json.combat.combatants[0].system, undefined);
      await post(base, '/foundry-relay/v1/inbox-result', {
        code: CODE,
        origin: ORIGIN,
        requestId: inbox.json.requestId,
        ok: false,
        message: 'Could not create the encounter.',
      });
      const result = await pushed;
      assert.equal(result.status, 200);
      assert.equal(result.json.ok, false);
      assert.equal(result.json.message, 'Could not create the encounter.');
      assert.equal((await post(base, '/foundry-relay/v1/inbox-result', {
        code: CODE, origin: ORIGIN, requestId: inbox.json.requestId, ok: true,
      })).status, 409);
    } finally {
      server.close();
    }
  });
});
