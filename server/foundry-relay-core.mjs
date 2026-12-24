// In-memory read relay. Browser reads are proxied to the connected Foundry
// module; static portrait assets may be fetched from the registered world
// origin only (/foundry-relay/v1/asset). Connection codes and session tokens
// are compared in memory and are not written to the response or logs.
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { scrubActorFlags } from './foundry-actor-scrub.mjs';

const MAX_BROWSER_BODY = 4_096;
const MAX_APPLY_BODY = 32_768;
const APPLY_MS = 20_000;
const MAX_MODULE_BODY = 1_500_000;
const WAIT_MS = 20_000;
const READ_MS = 8_000;
const PUSH_MS = 45_000;
const SESSION_MS = 60_000;
const MAX_SESSIONS = 256;
const MIN_CODE = 16;
const MAX_DEPTH = 32;
const MAX_ASSET_BYTES = 2 * 1024 * 1024;
const ASSET_PATH = /^\/[A-Za-z0-9/_.\- %()+]+$/;

const ID_TEXT = /^[A-Za-z0-9]{1,32}$/;
// World IDs are package slugs, not actor/folder document IDs.
// Keep in sync with foundry-wanderersguide-import/scripts/foundry-read-relay.js.
const WORLD_ID_TEXT = /^[A-Za-z0-9](?:[A-Za-z0-9_-]{0,62}[A-Za-z0-9])?$/;

export function createFoundryRelay({ allowOrigins = [], log = () => {} } = {}) {
  const sessions = new Map();
  const byCode = new Map();

  function sameSecret(left, right) {
    const a = Buffer.from(String(left));
    const b = Buffer.from(String(right));
    if (a.length === 0 || a.length !== b.length) return false;
    return timingSafeEqual(a, b);
  }

  function worldOrigin(value) {
    if (typeof value !== 'string' || value.length > 200) return null;
    const text = value.trim();
    const hasScheme = /^https?:\/\//i.test(text);
    const candidate = hasScheme
      ? text
      : `${/^(localhost|127\.0\.0\.1)(:|\/|$)/i.test(text) ? 'http' : 'https'}://${text}`;
    let url;
    try {
      url = new URL(candidate);
    } catch {
      return null;
    }
    if (url.username || url.password || url.search || url.hash) return null;
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    if (url.pathname !== '/' && url.pathname !== '') return null;
    return url.origin;
  }

  function trace(event, fields = {}) {
    const parts = Object.entries(fields)
      .filter(([, value]) => value !== undefined && value !== '')
      .map(([key, value]) => `${key}=${String(value).replace(/\s+/g, ' ')}`);
    log(`foundry-relay: ${event}${parts.length ? ' ' + parts.join(' ') : ''}`);
  }

  function allowed(requestOrigin) {
    return typeof requestOrigin === 'string' && allowOrigins.includes(requestOrigin);
  }

  function send(res, status, body, req) {
    const requestOrigin = typeof req.headers.origin === 'string' ? req.headers.origin : '';
    const privateNetwork = req.headers['access-control-request-private-network'] === 'true';
    const headers = {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
    };
    if (allowed(requestOrigin)) {
      headers['access-control-allow-origin'] = requestOrigin;
      headers.vary = 'Origin';
      if (privateNetwork) headers['access-control-allow-private-network'] = 'true';
    }
    res.writeHead(status, headers);
    res.end(JSON.stringify(body));
  }

  function readBody(req, limit) {
    return new Promise((resolve, reject) => {
      const chunks = [];
      let size = 0;
      req.on('data', (chunk) => {
        size += chunk.length;
        if (size > limit) {
          reject(Object.assign(new Error('too large'), { status: 413 }));
          req.destroy();
          return;
        }
        chunks.push(chunk);
      });
      req.on('end', () => {
        if (!chunks.length) {
          resolve({});
          return;
        }
        try {
          resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
        } catch {
          reject(Object.assign(new Error('invalid json'), { status: 400 }));
        }
      });
      req.on('error', () => reject(Object.assign(new Error('unreadable'), { status: 400 })));
    });
  }

  function dropSession(session) {
    if (byCode.get(session.code) === session.token) byCode.delete(session.code);
    sessions.delete(session.token);
    if (session.waiter) {
      clearTimeout(session.waiter.timer);
      session.waiter.resolve({ type: 'bye' });
      session.waiter = null;
    }
    if (session.pending) {
      clearTimeout(session.pending.timer);
      session.pending.reject(Object.assign(new Error('gone'), { status: 503 }));
      session.pending = null;
    }
    if (session.push) {
      clearTimeout(session.push.timer);
      session.push.reject(Object.assign(new Error('gone'), { status: 503 }));
      session.push = null;
    }
    if (session.inbox) {
      clearTimeout(session.inbox.timer);
      session.inbox.resolve({ type: 'bye' });
      session.inbox = null;
    }
  }

  function touch(session) {
    session.expires = Date.now() + SESSION_MS;
  }

  function pruneExpiredSessions(now = Date.now()) {
    for (const session of sessions.values()) {
      if (session.expires < now) dropSession(session);
    }
  }

  function sessionFromToken(token) {
    if (typeof token !== 'string' || token.length < 16) return null;
    const session = sessions.get(token);
    if (!session) return null;
    if (session.expires < Date.now()) {
      dropSession(session);
      return null;
    }
    return session;
  }

  function sessionFromCode(code, origin) {
    const token = byCode.get(code);
    if (!token) return null;
    const session = sessionFromToken(token);
    if (!session || !sameSecret(session.code, code) || session.origin !== origin) return null;
    return session;
  }

  function deliver(session, job) {
    if (session.waiter) {
      const waiter = session.waiter;
      session.waiter = null;
      clearTimeout(waiter.timer);
      waiter.resolve(job);
      return;
    }
    session.queued = job;
  }

  function ask(session, kind, actorId, extra = {}) {
    if (session.pending) {
      return Promise.reject(Object.assign(new Error('busy'), { status: 429 }));
    }
    const requestId = randomBytes(8).toString('hex');
    const job = { type: kind, requestId, ...(actorId ? { actorId } : {}), ...extra };
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        if (session.pending && session.pending.requestId === requestId) session.pending = null;
        if (session.queued && session.queued.requestId === requestId) session.queued = null;
        reject(Object.assign(new Error('timeout'), { status: 504 }));
      }, kind === 'apply' ? APPLY_MS : READ_MS);
      session.pending = { requestId, kind, actorId, resolve, reject, timer };
      deliver(session, job);
      touch(session);
    });
  }

  const APPLY_KINDS = new Set(['name', 'hp_current', 'hp_temp', 'hero_points', 'coins', 'item', 'spell', 'feat', 'identity']);
  const APPLY_SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

  function cleanApplyChanges(changes) {
    if (!Array.isArray(changes) || !changes.length || changes.length > 40) return null;
    const clean = [];
    for (const change of changes) {
      if (!change || typeof change !== 'object' || !APPLY_KINDS.has(change.kind)) return null;
      if (change.kind === 'name') {
        if (typeof change.value !== 'string' || !change.value.trim() || change.value.length > 200) return null;
        clean.push({ kind: 'name', value: change.value.trim() });
        continue;
      }
      if (change.kind === 'hp_current' || change.kind === 'hp_temp' || change.kind === 'hero_points') {
        if (typeof change.value !== 'number' || !Number.isFinite(change.value)) return null;
        clean.push({ kind: change.kind, value: change.value });
        continue;
      }
      if (change.kind === 'coins') {
        const coins = change.coins;
        if (!coins || typeof coins !== 'object') return null;
        const next = {};
        for (const key of ['cp', 'sp', 'gp', 'pp']) {
          const value = Number(coins[key]);
          if (!Number.isFinite(value) || value < 0) return null;
          next[key] = value;
        }
        clean.push({ kind: 'coins', coins: next });
        continue;
      }
      if (typeof change.slug !== 'string' || !APPLY_SLUG.test(change.slug)) return null;
      if (change.kind === 'identity') {
        if (!['ancestry', 'background', 'class', 'heritage'].includes(change.slot)) return null;
        clean.push({ kind: 'identity', slot: change.slot, slug: change.slug });
        continue;
      }
      clean.push({
        kind: change.kind,
        slug: change.slug,
        name: typeof change.name === 'string' ? change.name.slice(0, 200) : change.slug,
      });
    }
    return clean;
  }

  function listRows(characters, worldId) {
    if (!Array.isArray(characters)) return null;
    const rows = [];
    for (const row of characters) {
      if (!row || typeof row !== 'object') return null;
      if (typeof row.id !== 'string' || !ID_TEXT.test(row.id)) return null;
      if (row.worldId !== undefined && row.worldId !== worldId) return null;
      const level = row.level == null ? null : row.level;
      if (level !== null && (typeof level !== 'number' || !Number.isFinite(level))) return null;
      const next = {
        id: row.id,
        name: typeof row.name === 'string' ? row.name.slice(0, 200) : '',
        level,
        ancestry: typeof row.ancestry === 'string' ? row.ancestry.slice(0, 200) : null,
        className: typeof row.className === 'string' ? row.className.slice(0, 200) : null,
        worldId,
      };
      if (typeof row.folderId === 'string' && ID_TEXT.test(row.folderId)) {
        next.folderId = row.folderId;
        next.folderName = typeof row.folderName === 'string' ? row.folderName.slice(0, 200) : '';
      }
      rows.push(next);
    }
    return rows;
  }

  function scrubActor(actor, actorId) {
    if (!actor || typeof actor !== 'object' || Array.isArray(actor)) return null;
    const id = typeof actor._id === 'string' ? actor._id : typeof actor.id === 'string' ? actor.id : '';
    if (id !== actorId) return null;
    let depth = 0;
    const walk = (value) => {
      if (value === null || typeof value !== 'object') return;
      depth += 1;
      if (depth > MAX_DEPTH) throw Object.assign(new Error('deep'), { status: 413 });
      for (const child of Object.values(value)) walk(child);
      depth -= 1;
    };
    walk(actor);
    const copy = JSON.parse(JSON.stringify(actor));
    const details = copy.system && copy.system.details;
    if (details && typeof details === 'object') delete details.biography;
    scrubActorFlags(copy);
    return copy;
  }

  async function connect(req, res) {
    pruneExpiredSessions();
    const body = await readBody(req, 4_096);
    const origin = worldOrigin(body.origin);
    const worldId = typeof body.worldId === 'string' && WORLD_ID_TEXT.test(body.worldId) ? body.worldId : null;
    const code = typeof body.code === 'string' ? body.code.trim() : '';
    if (!origin || !worldId || code.length < MIN_CODE || code.length > 128) {
      trace('connect-rejected', { origin: origin || 'invalid', worldId: worldId || 'invalid', codeLength: code.length });
      send(res, 400, { message: 'The Foundry world did not answer.', debug: 'connect-rejected' }, req);
      return;
    }
    const previous = byCode.get(code);
    if (previous) {
      const old = sessions.get(previous);
      if (old && old.expires >= Date.now() && (old.worldId !== worldId || old.origin !== origin)) {
        trace('connect-conflict', { origin, worldId, heldOrigin: old.origin, heldWorldId: old.worldId });
        send(res, 409, { message: 'Connection code rejected.', debug: 'connect-conflict' }, req);
        return;
      }
      if (old) dropSession(old);
    }
    if (sessions.size >= MAX_SESSIONS) {
      trace('connect-rejected', { reason: 'session-capacity', sessions: sessions.size });
      send(res, 503, { message: 'The Foundry relay is busy. Try again shortly.', debug: 'session-capacity' }, req);
      return;
    }
    const token = randomBytes(32).toString('hex');
    const session = {
      token,
      code,
      worldId,
      origin,
      waiter: null,
      queued: null,
      pending: null,
      push: null,
      inbox: null,
      expires: Date.now() + SESSION_MS,
    };
    sessions.set(token, session);
    byCode.set(code, token);
    trace('connect', { origin, worldId, sessions: sessions.size });
    send(res, 200, { session: token, worldId }, req);
  }

  async function wait(req, res) {
    const session = sessionFromToken(req.headers['x-wgi-relay-session']);
    if (!session) {
      trace('wait-rejected', { reason: 'no-session' });
      send(res, 401, { message: 'Connection code rejected.', debug: 'wait-no-session' }, req);
      return;
    }
    touch(session);
    if (session.queued) {
      const job = session.queued;
      session.queued = null;
      trace('wait-job', { worldId: session.worldId, type: job.type });
      send(res, 200, job, req);
      return;
    }
    if (session.waiter) {
      trace('wait-rejected', { worldId: session.worldId, reason: 'already-waiting' });
      send(res, 429, { message: 'The Foundry world did not answer.', debug: 'already-waiting' }, req);
      return;
    }
    let settled = false;
    const job = await new Promise((resolve) => {
      const finish = (value) => {
        if (settled) return;
        settled = true;
        if (session.waiter) session.waiter = null;
        clearTimeout(timer);
        req.off('close', onClose);
        resolve(value);
      };
      const timer = setTimeout(() => finish({ type: 'idle' }), WAIT_MS);
      const onClose = () => finish({ type: 'bye' });
      req.on('close', onClose);
      session.waiter = { resolve: (value) => finish(value), timer };
    });
    if (res.writableEnded) return;
    if (!sessions.has(session.token)) {
      trace('wait-rejected', { worldId: session.worldId, reason: 'session-ended' });
      send(res, 401, { message: 'Connection code rejected.', debug: 'wait-session-ended' }, req);
      return;
    }
    if (job.type !== 'idle') trace('wait-job', { worldId: session.worldId, type: job.type });
    send(res, 200, job, req);
  }

  async function respond(req, res) {
    const session = sessionFromToken(req.headers['x-wgi-relay-session']);
    if (!session) {
      send(res, 401, { message: 'Connection code rejected.' }, req);
      return;
    }
    const body = await readBody(req, MAX_MODULE_BODY);
    const pending = session.pending;
    if (!pending || body.requestId !== pending.requestId) {
      trace('respond-rejected', { worldId: session.worldId, reason: pending ? 'request-mismatch' : 'no-pending' });
      send(res, 409, { message: 'The Foundry world did not answer.', debug: 'respond-mismatch' }, req);
      return;
    }
    session.pending = null;
    clearTimeout(pending.timer);
    touch(session);
    if (body.worldId !== session.worldId) {
      trace('respond-rejected', { worldId: session.worldId, bodyWorldId: body.worldId || 'missing', reason: 'world' });
      pending.reject(Object.assign(new Error('world'), { status: 502 }));
      send(res, 200, { ok: false }, req);
      return;
    }
    if (body.ok === false) {
      const status = body.status === 401 || body.status === 403 ? body.status : 502;
      pending.reject(Object.assign(new Error('module'), { status }));
      send(res, 200, { ok: true }, req);
      return;
    }
    try {
      if (pending.kind === 'list') {
        const characters = listRows(body.characters, session.worldId);
        if (!characters) {
          trace('respond-rejected', { worldId: session.worldId, kind: 'list', reason: 'shape' });
          pending.reject(Object.assign(new Error('shape'), { status: 502 }));
        } else {
          trace('respond', { worldId: session.worldId, kind: 'list', characters: characters.length });
          pending.resolve({ worldId: session.worldId, characters });
        }
      } else if (pending.kind === 'apply') {
        const applied = Number(body.applied);
        if (!Number.isFinite(applied) || applied < 0) {
          trace('respond-rejected', { worldId: session.worldId, kind: 'apply', reason: 'shape' });
          pending.reject(Object.assign(new Error('shape'), { status: 502 }));
        } else {
          trace('respond', { worldId: session.worldId, kind: 'apply', applied });
          pending.resolve({ worldId: session.worldId, applied });
        }
      } else {
        const actor = scrubActor(body.actor, pending.actorId);
        if (!actor) {
          trace('respond-rejected', { worldId: session.worldId, kind: 'actor', reason: 'shape' });
          pending.reject(Object.assign(new Error('shape'), { status: 502 }));
        } else {
          trace('respond', { worldId: session.worldId, kind: 'actor' });
          pending.resolve({ worldId: session.worldId, actor });
        }
      }
    } catch (error) {
      pending.reject(Object.assign(new Error('shape'), { status: error.status || 502 }));
    }
    send(res, 200, { ok: true }, req);
  }

  function finiteNumber(value) {
    return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
  }

  function normalizeCombatState(value) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
    const conditions = [];
    if (Array.isArray(value.conditions)) {
      for (const row of value.conditions.slice(0, 40)) {
        const name = typeof row?.name === 'string' ? row.name.trim().slice(0, 80) : '';
        if (!name) continue;
        const badge = finiteNumber(row.value);
        conditions.push({ name, ...(badge !== undefined ? { value: badge } : {}) });
      }
    }
    const spellSlots = [];
    if (Array.isArray(value.spellSlots)) {
      for (const row of value.spellSlots.slice(0, 40)) {
        const source = typeof row?.source === 'string' ? row.source.trim().slice(0, 80) : '';
        const rank = finiteNumber(row?.rank);
        const max = finiteNumber(row?.max);
        const remaining = finiteNumber(row?.value);
        if (!source || rank === undefined || max === undefined || remaining === undefined) continue;
        spellSlots.push({ source, rank, max, value: remaining });
      }
    }
    const hp = finiteNumber(value.hp);
    const hpTemp = finiteNumber(value.hpTemp);
    const heroPoints = finiteNumber(value.heroPoints);
    const focus = finiteNumber(value.focus);
    return {
      ...(hp !== undefined ? { hp } : {}),
      ...(hpTemp !== undefined ? { hpTemp } : {}),
      ...(heroPoints !== undefined ? { heroPoints } : {}),
      ...(focus !== undefined ? { focus } : {}),
      conditions,
      spellSlots,
    };
  }

  function normalizePush(body, worldId) {
    if (!body || typeof body !== 'object') return null;
    const combatId = typeof body.combatId === 'string' && ID_TEXT.test(body.combatId) ? body.combatId : '';
    if (!combatId) return null;
    if (body.worldId !== worldId) return null;
    if (!Array.isArray(body.combatants) || body.combatants.length > 40) return null;
    const combatants = [];
    for (const row of body.combatants) {
      if (!row || typeof row !== 'object') return null;
      const initiative = finiteNumber(row.initiative);
      const hp = finiteNumber(row.hp);
      const hpMax = finiteNumber(row.hpMax);
      if (row.kind === 'character') {
        const actorId = typeof row.actorId === 'string' && ID_TEXT.test(row.actorId) ? row.actorId : '';
        const actor = row.actor ? scrubActor(row.actor, actorId) : null;
        const combat = normalizeCombatState(row.combat);
        if (!actorId || (!actor && !combat)) return null;
        combatants.push({
          kind: 'character',
          actorId,
          name: typeof row.name === 'string' ? row.name.slice(0, 200) : '',
          ...(initiative !== undefined ? { initiative } : {}),
          ...(hp !== undefined ? { hp } : {}),
          ...(combat ? { combat } : {}),
          ...(actor ? { actor } : {}),
        });
        continue;
      }
      if (row.kind !== 'creature' && row.kind !== 'hazard') return null;
      const name = typeof row.name === 'string' ? row.name.trim().slice(0, 200) : '';
      if (!name) return null;
      combatants.push({
        kind: row.kind,
        name,
        ...(typeof row.slug === 'string' && row.slug ? { slug: row.slug.slice(0, 120) } : {}),
        ...(finiteNumber(row.level) !== undefined ? { level: finiteNumber(row.level) } : {}),
        ...(finiteNumber(row.disposition) !== undefined ? { disposition: finiteNumber(row.disposition) } : {}),
        ...(initiative !== undefined ? { initiative } : {}),
        ...(hp !== undefined ? { hp } : {}),
        ...(hpMax !== undefined ? { hpMax } : {}),
      });
    }
    return {
      combatId,
      worldId,
      name: typeof body.name === 'string' && body.name.trim() ? body.name.trim().slice(0, 200) : 'Encounter',
      combatants,
    };
  }

  function deliverPush(session) {
    if (!session.push || !session.inbox || session.push.delivered) return;
    session.push.delivered = true;
    const inbox = session.inbox;
    session.inbox = null;
    clearTimeout(inbox.timer);
    inbox.resolve({ type: 'combat', requestId: session.push.requestId, combat: session.push.combat });
  }

  async function pushCombat(req, res) {
    const session = sessionFromToken(req.headers['x-wgi-relay-session']);
    if (!session) {
      send(res, 401, { message: 'Connection code rejected.' }, req);
      return;
    }
    const body = await readBody(req, MAX_MODULE_BODY);
    const combat = normalizePush(body, session.worldId);
    if (!combat) {
      trace('push-rejected', { worldId: session.worldId, reason: 'shape' });
      send(res, 400, { message: 'The Foundry world did not answer.' }, req);
      return;
    }
    if (session.push) {
      send(res, 429, { message: 'Wanderer\'s Guide did not answer.' }, req);
      return;
    }
    const requestId = randomBytes(8).toString('hex');
    let settled = false;
    const result = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        if (session.push && session.push.requestId === requestId) session.push = null;
        reject(Object.assign(new Error('timeout'), { status: 502 }));
      }, PUSH_MS);
      session.push = {
        requestId,
        combat,
        delivered: false,
        timer,
        resolve: (value) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          resolve(value);
        },
        reject: (error) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          reject(error);
        },
      };
      touch(session);
      deliverPush(session);
    }).catch((error) => error);
    if (session.push && session.push.requestId === requestId) session.push = null;
    if (result instanceof Error) {
      trace('push-rejected', { worldId: session.worldId, reason: result.message || 'timeout' });
      send(res, 502, { message: 'Wanderer\'s Guide did not answer.' }, req);
      return;
    }
    trace('push', { worldId: session.worldId, combatants: combat.combatants.length, ok: result.ok === true });
    send(res, 200, {
      ok: result.ok === true,
      ...(typeof result.encounterId === 'number' ? { encounterId: result.encounterId } : {}),
      ...(typeof result.message === 'string' ? { message: result.message.slice(0, 400) } : {}),
      ...(Array.isArray(result.linkedActorIds) ? { linkedActorIds: result.linkedActorIds.filter((id) => typeof id === 'string' && ID_TEXT.test(id)).slice(0, 40) } : {}),
    }, req);
  }

  async function inbox(req, res) {
    const body = await readBody(req, MAX_BROWSER_BODY);
    const origin = worldOrigin(body.origin);
    const code = typeof body.code === 'string' ? body.code.trim() : '';
    if (!origin || !code) {
      send(res, 400, { message: 'The Foundry world did not answer.' }, req);
      return;
    }
    const session = sessionFromCode(code, origin);
    if (!session) {
      send(res, 401, { message: 'Connection code rejected.' }, req);
      return;
    }
    touch(session);
    if (session.inbox) {
      send(res, 429, { message: 'Wanderer\'s Guide did not answer.' }, req);
      return;
    }
    if (session.push && !session.push.delivered) {
      const requestId = session.push.requestId;
      const combat = session.push.combat;
      session.push.delivered = true;
      send(res, 200, { type: 'combat', requestId, combat }, req);
      return;
    }
    let settled = false;
    const job = await new Promise((resolve) => {
      const finish = (value) => {
        if (settled) return;
        settled = true;
        if (session.inbox) session.inbox = null;
        clearTimeout(timer);
        resolve(value);
      };
      const timer = setTimeout(() => finish({ type: 'idle' }), WAIT_MS);
      session.inbox = { resolve: finish, timer };
      deliverPush(session);
    });
    if (res.writableEnded) return;
    if (!sessions.has(session.token)) {
      send(res, 401, { message: 'Connection code rejected.' }, req);
      return;
    }
    send(res, 200, job, req);
  }

  async function inboxResult(req, res) {
    const body = await readBody(req, MAX_BROWSER_BODY);
    const origin = worldOrigin(body.origin);
    const code = typeof body.code === 'string' ? body.code.trim() : '';
    const session = origin && code ? sessionFromCode(code, origin) : null;
    if (!session || !session.push || body.requestId !== session.push.requestId) {
      send(res, session ? 409 : 401, { message: session ? 'Wanderer\'s Guide did not answer.' : 'Connection code rejected.' }, req);
      return;
    }
    const push = session.push;
    session.push = null;
    push.resolve({
      ok: body.ok === true,
      encounterId: typeof body.encounterId === 'number' ? body.encounterId : undefined,
      message: typeof body.message === 'string' ? body.message : '',
      linkedActorIds: Array.isArray(body.linkedActorIds) ? body.linkedActorIds.filter((id) => typeof id === 'string' && ID_TEXT.test(id)).slice(0, 40) : [],
    });
    touch(session);
    send(res, 200, { ok: true }, req);
  }

  function assetRequestPath(value) {
    if (typeof value !== 'string') return null;
    const trimmed = value.trim();
    if (!trimmed || trimmed.length > 500) return null;
    let path = trimmed;
    if (!path.startsWith('/')) path = `/${path}`;
    if (path.includes('..') || path.includes('\\') || !ASSET_PATH.test(path)) return null;
    return path;
  }

  async function browserAsset(req, res) {
    const body = await readBody(req, MAX_BROWSER_BODY);
    const origin = worldOrigin(body.origin);
    const code = typeof body.code === 'string' ? body.code.trim() : '';
    const path = assetRequestPath(body.path);
    if (!origin || !code || !path) {
      trace('asset-rejected', { reason: 'bad-address' });
      send(res, 400, { message: 'The Foundry world did not answer.' }, req);
      return;
    }
    const session = sessionFromCode(code, origin);
    if (!session) {
      trace('asset-rejected', { reason: 'no-session', origin });
      send(res, 401, { message: 'Connection code rejected.' }, req);
      return;
    }
    let target;
    try {
      target = new URL(path, `${session.origin}/`);
    } catch {
      send(res, 400, { message: 'The Foundry world did not answer.' }, req);
      return;
    }
    if (target.origin !== session.origin) {
      send(res, 400, { message: 'The Foundry world did not answer.' }, req);
      return;
    }
    let response;
    try {
      response = await fetch(target, { redirect: 'error', signal: AbortSignal.timeout(8_000) });
    } catch (error) {
      trace('asset-rejected', { reason: 'fetch', origin: session.origin });
      send(res, 502, { message: 'The Foundry world did not answer.' }, req);
      return;
    }
    if (!response.ok) {
      trace('asset-rejected', { reason: 'status', status: response.status });
      send(res, 502, { message: 'The Foundry world did not answer.' }, req);
      return;
    }
    const mime = (response.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase();
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(mime)) {
      send(res, 502, { message: 'The Foundry world did not answer.' }, req);
      return;
    }
    const contentLength = Number(response.headers.get('content-length'));
    if (Number.isFinite(contentLength) && contentLength > MAX_ASSET_BYTES) {
      send(res, 413, { message: 'The Foundry world did not answer.' }, req);
      return;
    }
    const reader = response.body?.getReader();
    if (!reader) {
      send(res, 502, { message: 'The Foundry world did not answer.' }, req);
      return;
    }
    const chunks = [];
    let total = 0;
    try {
      while (true) {
        const next = await reader.read();
        if (next.done) break;
        total += next.value.byteLength;
        if (total > MAX_ASSET_BYTES) {
          await reader.cancel();
          send(res, 413, { message: 'The Foundry world did not answer.' }, req);
          return;
        }
        chunks.push(next.value);
      }
    } finally {
      reader.releaseLock();
    }
    trace('asset', { origin: session.origin, bytes: total });
    send(res, 200, { mime, data: Buffer.concat(chunks).toString('base64') }, req);
  }

  async function browserApply(req, res) {
    const body = await readBody(req, MAX_APPLY_BODY);
    const origin = worldOrigin(body.origin);
    const code = typeof body.code === 'string' ? body.code.trim() : '';
    const actorId = typeof body.actorId === 'string' ? body.actorId : '';
    const changes = cleanApplyChanges(body.changes);
    if (!origin || !code || !ID_TEXT.test(actorId) || !changes) {
      send(res, 400, { message: 'The Foundry world did not answer.' }, req);
      return;
    }
    const session = sessionFromCode(code, origin);
    if (!session) {
      send(res, 401, { message: 'Connection code rejected.' }, req);
      return;
    }
    try {
      trace('apply', { origin, worldId: session.worldId, changes: changes.length });
      const result = await ask(session, 'apply', actorId, { changes });
      send(res, 200, result, req);
    } catch (error) {
      const status = error.status === 401 || error.status === 403 ? error.status : 502;
      send(res, status, { message: status === 401 || status === 403 ? 'Connection code rejected.' : 'The Foundry world did not answer.' }, req);
    }
  }

  async function browserRead(req, res, kind) {
    const body = await readBody(req, MAX_BROWSER_BODY);
    const origin = worldOrigin(body.origin);
    const code = typeof body.code === 'string' ? body.code.trim() : '';
    if (!origin || !code) {
      trace('read-rejected', { kind, reason: 'bad-address', origin: origin || 'invalid', codeLength: code.length });
      send(res, 400, { message: 'The Foundry world did not answer.', debug: 'bad-address' }, req);
      return;
    }
    const session = sessionFromCode(code, origin);
    if (!session) {
      trace('read-rejected', { kind, reason: 'no-session', origin, codeLength: code.length, sessions: sessions.size });
      send(res, 401, { message: 'Connection code rejected.', debug: 'no-session' }, req);
      return;
    }
    let actorId;
    if (kind === 'actor') {
      actorId = typeof body.actorId === 'string' ? body.actorId : '';
      if (!ID_TEXT.test(actorId)) {
        send(res, 400, { message: 'The Foundry world did not answer.' }, req);
        return;
      }
    }
    try {
      trace('read', { kind, origin, worldId: session.worldId });
      const result = await ask(session, kind, actorId);
      trace('read-ok', { kind, worldId: session.worldId });
      send(res, 200, result, req);
    } catch (error) {
      trace('read-rejected', { kind, worldId: session.worldId, reason: error.message || 'timeout', status: error.status || 502 });
      const status = error.status === 401 || error.status === 403 ? error.status : 502;
      const message = status === 401 || status === 403 ? 'Connection code rejected.' : 'The Foundry world did not answer.';
      send(res, status, { message, debug: error.message || 'timeout' }, req);
    }
  }

  return {
    async handle(req, res) {
      const requestOrigin = typeof req.headers.origin === 'string' ? req.headers.origin : '';
      const privateNetwork = req.headers['access-control-request-private-network'] === 'true';
      if (req.method === 'OPTIONS') {
        if (allowed(requestOrigin)) {
          const headers = {
            'access-control-allow-origin': requestOrigin,
            'access-control-allow-methods': 'POST, OPTIONS',
            'access-control-allow-headers': 'content-type, x-wgi-relay-session',
            'access-control-max-age': '600',
            vary: 'Origin',
          };
          if (privateNetwork) headers['access-control-allow-private-network'] = 'true';
          res.writeHead(204, headers);
          res.end();
          return;
        }
        res.writeHead(403);
        res.end();
        return;
      }
      if (req.method !== 'POST') {
        send(res, 405, { message: 'The Foundry world did not answer.' }, req);
        return;
      }
      const path = new URL(req.url || '/', 'http://relay.local').pathname;
      try {
        if (path === '/foundry-relay/v1/connect') return await connect(req, res);
        if (path === '/foundry-relay/v1/wait') return await wait(req, res);
        if (path === '/foundry-relay/v1/respond') return await respond(req, res);
        if (path === '/foundry-relay/v1/push') return await pushCombat(req, res);
        if (path === '/foundry-relay/v1/inbox') return await inbox(req, res);
        if (path === '/foundry-relay/v1/inbox-result') return await inboxResult(req, res);
        if (path === '/foundry-relay/v1/characters') return await browserRead(req, res, 'list');
        if (path === '/foundry-relay/v1/actor') return await browserRead(req, res, 'actor');
        if (path === '/foundry-relay/v1/apply') return await browserApply(req, res);
        if (path === '/foundry-relay/v1/asset') return await browserAsset(req, res);
        send(res, 404, { message: 'The Foundry world did not answer.' }, req);
      } catch (error) {
        send(res, error.status || 400, { message: 'The Foundry world did not answer.' }, req);
      }
    },
  };
}
