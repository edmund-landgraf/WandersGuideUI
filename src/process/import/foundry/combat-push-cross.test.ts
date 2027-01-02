import { createServer } from 'node:http';
import { once } from 'node:events';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Character, Encounter } from '@schemas/content';
import { phase1Request, savePhase1Encounter } from '@pages/phase1/phase1-api';
import { uniqueMonsterCatalogMatch } from '@pages/phase1/phase1-monster-image';
import { foundryCombatPushBody, pushFoundryCombat } from '../../../../../foundry-wanderersguide-import/scripts/foundry-read-relay.js';
import { createFoundryRelay } from '../../../../server/foundry-relay-core.mjs';
import { applyFoundryCombatPush } from './combat-push-apply';

vi.mock('@pages/phase1/phase1-api', () => ({
  ensurePhase1PublicUser: vi.fn(async () => undefined),
  phase1Request: vi.fn(),
  savePhase1Encounter: vi.fn(),
}));

vi.mock('@pages/phase1/phase1-monster-image', () => ({
  uniqueMonsterCatalogMatch: vi.fn(async (name: string) => name === 'Goblin Warrior'),
}));

const request = vi.mocked(phase1Request);
const save = vi.mocked(savePhase1Encounter);

const ORIGIN = 'http://localhost:30000';
const CODE = 'test-code-value-ok';
const WORLD = 'price-of-prophecy-test';

async function listen() {
  const relay = createFoundryRelay();
  const server = createServer((req, res) => {
    relay.handle(req, res).catch(() => {
      if (!res.headersSent) res.writeHead(500).end();
    });
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address() as { port: number };
  return { server, base: `http://127.0.0.1:${port}` };
}

async function post(base: string, pathName: string, body: unknown, headers: Record<string, string> = {}) {
  const response = await fetch(`${base}${pathName}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: JSON.stringify(body),
  });
  return { status: response.status, json: await response.json() as Record<string, unknown> };
}

function combatGame() {
  const pc = {
    id: 'ACTOR123',
    type: 'character',
    name: 'Kota',
    system: {
      attributes: { hp: { value: 20, max: 30 } },
      details: { level: { value: 3 }, biography: { value: 'secret' } },
      skills: { stealth: { rank: 1 } },
    },
    toObject() {
      return {
        _id: 'ACTOR123',
        name: 'Kota',
        type: 'character',
        items: [{ name: 'Longsword', type: 'weapon' }],
        system: { details: { biography: { value: 'secret' }, level: { value: 3 } }, skills: { stealth: { rank: 1 } } },
        flags: { pf2e: { rulesSelections: { a: 1 } }, other: { note: 'nope' } },
      };
    },
  };
  const goblin = {
    id: 'GOBLIN1',
    type: 'npc',
    name: 'Goblin Warrior',
    system: { slug: 'goblin-warrior', attributes: { hp: { value: 6, max: 6 } }, items: [{ name: 'Dogslicer' }] },
  };
  const pit = {
    id: 'PIT1',
    type: 'hazard',
    name: 'Hidden Pit',
    system: { details: { disable: 'secret lever' } },
  };
  return {
    user: { isGM: true },
    world: { id: WORLD },
    actors: { get: (id: string) => (id === 'ACTOR123' ? pc : null) },
    combat: {
      id: 'combat1',
      name: 'Ambush',
      combatants: {
        contents: [
          { actor: pc, initiative: 14, token: { disposition: 1 } },
          { actor: goblin, initiative: 8, token: { disposition: -1 } },
          { actor: pit, token: { disposition: -1 } },
        ],
      },
    },
  };
}

beforeEach(() => {
  request.mockReset();
  save.mockReset();
  request.mockImplementation(async (name, body) => {
    if (name === 'find-creature') {
      const row = body as { name?: string; type?: string };
      if (row.name === 'Goblin Warrior' && !row.type) return [{ name: 'Goblin Warrior', id: 3 }] as never;
      if (row.name === 'Hidden Pit' && row.type === 'hazard') {
        return [{
          id: 7,
          uuid: 7,
          created_at: '2020-01-01',
          type: 'hazard',
          name: 'Hidden Pit',
          level: 0,
          rarity: 'COMMON',
          details: {
            complexity: 'SIMPLE',
            trait_labels: [],
            stealth: '',
            description: '',
            disable: '',
            activation: { name: 'Trigger', trigger: '', effect: '' },
          },
          content_source_id: 1,
          deprecated: false,
          version: '1',
          meta_data: {},
        }] as never;
      }
      return [] as never;
    }
    if (name === 'create-encounter') return { ...(body as object), id: 11, campaign_id: null } as Encounter;
    throw new Error(`unexpected ${name}`);
  });
});

describe('Foundry combat push cross-check', () => {
  it('builds in Foundry, scrubs on the relay, and writes a standalone encounter', async () => {
    const gameRef = combatGame();
    const body = foundryCombatPushBody(gameRef, gameRef.combat);
    expect(body).toMatchObject({ worldId: WORLD, combatId: 'combat1', name: 'Ambush' });
    expect(body?.combatants).toHaveLength(3);
    expect((body?.combatants as { kind: string }[])[1]).toMatchObject({ kind: 'creature', name: 'Goblin Warrior' });
    expect((body?.combatants as { items?: unknown }[])[1].items).toBeUndefined();
    expect((body?.combatants as { kind: string }[])[2].kind).toBe('hazard');

    const { server, base } = await listen();
    try {
      const joined = await post(base, '/foundry-relay/v1/connect', { code: CODE, worldId: WORLD, origin: ORIGIN });
      const token = String(joined.json.session);
      const waiting = post(base, '/foundry-relay/v1/inbox', { code: CODE, origin: ORIGIN });
      await new Promise((resolve) => setTimeout(resolve, 30));
      const pushed = pushFoundryCombat({ relayUrl: base, session: token, body });
      const inbox = await waiting;
      const combat = inbox.json.combat as {
        name: string;
        combatants: Array<Record<string, unknown>>;
      };
      expect(inbox.json.type).toBe('combat');
      expect(combat.name).toBe('Ambush');
      expect((combat.combatants[0].actor as { system?: { details?: { biography?: unknown } }; flags?: { pf2e?: { rulesSelections?: { a?: number } }; other?: unknown } }).system?.details?.biography).toBeUndefined();
      expect((combat.combatants[0].actor as { flags?: { pf2e?: { rulesSelections?: { a?: number } }; other?: unknown } }).flags?.pf2e?.rulesSelections?.a).toBe(1);
      expect((combat.combatants[0].actor as { flags?: { other?: unknown } }).flags?.other).toBeUndefined();
      expect(combat.combatants[1].items).toBeUndefined();
      expect(combat.combatants[1].system).toBeUndefined();
      expect(combat.combatants[2].system).toBeUndefined();

      const result = await applyFoundryCombatPush({
        combat: combat as never,
        origin: ORIGIN,
        characters: [{
          id: 9,
          name: 'Kota',
          meta_data: { foundry: { worldId: WORLD, actorId: 'ACTOR123' } },
        } as Character],
        encounters: [],
      });
      expect(result.created).toBe(true);
      expect(result.encounter.campaign_id).toBeNull();
      expect(result.encounter.combatants.list).toHaveLength(3);
      expect(result.encounter.combatants.list[0]).toMatchObject({ type: 'CHARACTER', character: 9, initiative: 14 });
      expect(result.encounter.combatants.list[1]).toMatchObject({ type: 'CREATURE', ally: false, initiative: 8 });
      expect(result.encounter.combatants.list[2].type).toBe('HAZARD');
      expect(uniqueMonsterCatalogMatch).toHaveBeenCalledWith('Goblin Warrior');
      expect(request).toHaveBeenCalledWith('create-encounter', expect.objectContaining({ campaign_id: null }), undefined);
      expect(request.mock.calls.some((call) => String(call[0]).includes('add-encounter'))).toBe(false);
      expect(request).not.toHaveBeenCalledWith('update-character', expect.anything(), expect.anything());
      expect(save).not.toHaveBeenCalled();

      await post(base, '/foundry-relay/v1/inbox-result', {
        code: CODE,
        origin: ORIGIN,
        requestId: inbox.json.requestId,
        ok: true,
        encounterId: result.encounter.id,
        message: result.message,
        linkedActorIds: result.linkedActorIds,
      });
      const moduleResult = await pushed;
      expect(moduleResult.ok).toBe(true);
      expect(moduleResult.encounterId).toBe(11);
    } finally {
      server.close();
    }
  });
});
