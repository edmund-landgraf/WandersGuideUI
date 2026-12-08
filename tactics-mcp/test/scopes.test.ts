import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { before, describe, test } from "node:test";
import type { AddressInfo } from "node:net";

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

import { startTacticsHttp } from "../src/http.js";
import { consumeCode, issueCode, rememberLogin, resetCodes, takeLogin } from "../src/oauth.js";
import { getEncounterReader, setEncounterReader, type EncounterReader } from "../src/reader.js";
import { createTacticsMcpServer, scopeForTool, TACTICS_MCP_DESCRIPTION, TACTICS_MCP_INSTRUCTIONS, TACTICS_MCP_NAME } from "../src/server.js";
import { mintToken, normalizeScopes, resetTokens, resolveBearer } from "../src/tokens.js";

const WRITE_TOOLS = ["ensure_public_user", "join_campaign", "patch_encounter_dice", "add_encounter_combatant", "remove_encounter_combatant", "patch_encounter_combatant", "roll_initiative", "set_campaign_art"];
const CAMPAIGN_READS = ["list_campaigns", "get_campaign", "get_campaign_notes"];
const CAMPAIGN_WRITES = ["add_campaign_note", "create_campaign", "update_campaign", "create_encounter", "update_encounter", "set_encounter_campaign", "patch_campaign_notes"];
const CHARACTER_READS = ["convert_coins", "export_character", "get_character_info", "get_character_notes", "get_character_row", "list_companions", "list_open_choices", "list_options", "list_spell_options"];
const CHARACTER_WRITES = ["add_character_note", "add_companion", "add_inventory_item", "add_spell", "choose", "choose_many", "create_character", "delete_character", "delete_character_note", "edit_character_note", "give_money", "initialize_character", "remove_companion", "remove_inventory_item", "remove_spell", "rename_character_note", "set_books", "set_character_art", "set_character_info", "set_character_notes", "set_character_visibility", "set_identity", "set_inventory_item", "set_spells", "set_variant", "take_money", "update_companion", "upload_image"];
const SHOP_READS = ["get_published_shop", "get_shop", "list_shops", "search_shop_catalog"];
const SHOP_WRITES = [
  "add_shop_item",
  "create_foundry_shop",
  "create_shop",
  "create_shop_folder",
  "delete_shop",
  "move_shop",
  "publish_shop",
  "remove_shop_item",
  "resize_shop",
  "set_shop_stock",
  "unpublish_shop",
  "update_shop",
  "update_shop_item",
];
const HOMEBREW_WRITES = [
  "wgui_ext_hb_create_content_source",
  "wgui_ext_hb_create_trait",
  "wgui_ext_hb_create_ability_block",
  "wgui_ext_hb_create_ancestry",
  "wgui_ext_hb_create_background",
  "wgui_ext_hb_create_class",
  "wgui_ext_hb_create_archetype",
  "wgui_ext_hb_create_versatile_heritage",
  "wgui_ext_hb_create_class_archetype",
  "wgui_ext_hb_create_item",
  "wgui_ext_hb_create_language",
  "wgui_ext_hb_create_creature",
  "wgui_ext_hb_create_spell",
  "wgui_ext_hb_create_content_update",
  "wgui_ext_hb_delete_content",
];

function writeArguments(name: string) {
  if (name === "join_campaign") return { characterId: 7, joinKey: "secret" };
  if (name === "patch_encounter_dice") return { campaignId: 1, encounterId: 2, diceRollState: { title: "t" } };
  if (name === "add_encounter_combatant") return { view: "gm", campaignId: 1, encounterId: 2, characterId: 7 };
  if (name === "remove_encounter_combatant") return { view: "gm", campaignId: 1, encounterId: 2, combatantId: "c1" };
  if (name === "patch_encounter_combatant") return { view: "gm", campaignId: 1, encounterId: 2, combatantId: "c1", hpCurrent: 5 };
  if (name === "roll_initiative") return { view: "gm", campaignId: 1, encounterId: 2, rolls: [{ combatantId: "c1", bonus: 4 }] };
  if (name === "set_campaign_art") return { campaignId: 1, imageUrl: "https://example.com/a.png" };
  return {};
}

function characterArguments(name: string) {
  if (name === "set_identity") return { characterId: 1, slot: "class", optionId: 1 };
  if (name === "set_variant") return { characterId: 1, key: "dual_class", enabled: true };
  if (name === "choose") return { characterId: 1, choiceId: "lang-1", optionId: "thalassic" };
  if (name === "choose_many") return { characterId: 1, picks: [{ choiceId: "lang-1", optionId: "thalassic" }] };
  if (name === "list_options") return { kind: "class" };
  if (name === "export_character" || name === "list_open_choices" || name === "set_books" || name === "delete_character" || name === "list_companions" || name === "initialize_character") return { characterId: 1 };
  if (name === "add_companion") return { characterId: 1, creatureId: 1 };
  if (name === "update_companion") return { characterId: 1, index: 0, name: "Scout" };
  if (name === "remove_companion") return { characterId: 1, index: 0 };
  if (name === "get_character_row") return { id: 1 };
  if (name === "list_spell_options") return { characterId: 1 };
  if (name === "add_spell" || name === "remove_spell") return { characterId: 1, spellId: 1, rank: 0 };
  if (name === "set_spells") return { characterId: 1, list: [] };
  if (name === "add_inventory_item") return { characterId: 1, itemId: 1 };
  if (name === "remove_inventory_item") return { characterId: 1, inventoryItemId: "x" };
  if (name === "set_inventory_item") return { characterId: 1, inventoryItemId: "x", equipped: true };
  if (name === "set_character_art") return { characterId: 1, portraitUrl: "https://example.com/a.png" };
  if (name === "get_character_notes" || name === "get_character_info") return { characterId: 1 };
  if (name === "set_character_info") return { characterId: 1, alignment: "Neutral Good" };
  if (name === "set_character_notes") return { characterId: 1, mode: "append", text: "note" };
  if (name === "set_character_visibility") return { characterId: 1, visibility: "public" };
  if (name === "add_character_note") return { characterId: 1, title: "Notes", contents: "note" };
  if (name === "edit_character_note") return { characterId: 1, pageIndex: 0, contents: "note" };
  if (name === "rename_character_note") return { characterId: 1, pageIndex: 0, title: "Notes" };
  if (name === "delete_character_note") return { characterId: 1, pageIndex: 0 };
  if (name === "upload_image") return { category: "portraits", data: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==" };
  if (name === "get_campaign" || name === "update_campaign" || name === "get_campaign_notes") return { campaignId: 1 };
  if (name === "patch_campaign_notes") return { campaignId: 1, pageIndex: 0, pageName: "Overview", contents: "x" };
  if (name === "add_campaign_note") return { campaignId: 1, name: "Overview", contents: "x" };
  if (name === "update_encounter" || name === "set_encounter_campaign") return { encounterId: 1, campaignId: 1 };
  if (name === "give_money" || name === "take_money") return { characterId: 1, amount: { gp: 1 } };
  if (name === "convert_coins") return { amount: { cp: 1 } };
  if (name === "create_shop" || name === "create_shop_folder") return { name: "Market" };
  if (name === "create_foundry_shop") return { name: "Market", items: [{ wgId: 1 }] };
  if (name === "search_shop_catalog") return { q: "rope" };
  if (name === "get_published_shop") return { token: "tok" };
  if (name === "resize_shop") return { shopId: "s", size: 10 };
  if (name === "add_shop_item") return { shopId: "s", source: "wanderers-guide", itemId: 1 };
  if (name === "update_shop_item" || name === "remove_shop_item") return { shopId: "s", key: "wanderers-guide:1" };
  if (name === "move_shop") return { shopId: "s", parentId: null };
  if (
    name === "get_shop" ||
    name === "update_shop" ||
    name === "set_shop_stock" ||
    name === "delete_shop" ||
    name === "publish_shop" ||
    name === "unpublish_shop"
  ) return { shopId: "s" };
  return {};
}

function textOf(response: { content?: unknown[] }) {
  return String((response.content?.[0] as { text?: string } | undefined)?.text ?? "");
}

describe("tactics scopes", { concurrency: 1 }, () => {
  before(() => {
    process.env.TACTICS_MCP_TOKEN_FILE = join(mkdtempSync(join(tmpdir(), "tactics-scopes-")), "tokens.json");
    resetTokens();
    resetCodes();
  });

  test("omitted scopes stay read-only and unknown scopes are rejected", () => {
    assert.deepEqual(normalizeScopes(undefined), ["read"]);
    assert.deepEqual(normalizeScopes(null), ["read"]);
    assert.deepEqual(normalizeScopes(["write", "read", "read"]), ["read", "write"]);
    assert.deepEqual(normalizeScopes("  write   read  "), ["read", "write"]);
    assert.throws(() => normalizeScopes(""), { message: "EMPTY_SCOPES" });
    assert.throws(() => normalizeScopes([]), { message: "EMPTY_SCOPES" });
    assert.throws(() => normalizeScopes(["read", "admin"]), { message: "UNKNOWN_SCOPE" });

    resetTokens();
    const existing = mintToken({ userId: "user-1" });
    assert.deepEqual(existing.row.scopes, ["read"]);
    assert.deepEqual(resolveBearer(existing.token)?.scopes, ["read"]);
    assert.deepEqual(mintToken({ userId: "user-1", scopes: "read write" }).row.scopes, ["read", "write"]);
    assert.throws(() => mintToken({ userId: "user-1", scopes: ["write", "owner"] }), { message: "UNKNOWN_SCOPE" });
  });

  test("authorization codes carry the requested scopes", () => {
    resetCodes();
    const verifier = randomBytes(32).toString("base64url");
    const challenge = createHash("sha256").update(verifier).digest("base64url");
    const redirectUri = "https://chatgpt.com/connector/oauth/abc";
    const code = issueCode({ userId: "user", clientId: "chatgpt", codeChallenge: challenge, redirectUri, scopes: "write read" });
    assert.deepEqual(consumeCode({ code, verifier, redirectUri, clientId: "chatgpt" }), {
      userId: "user",
      scopes: ["read", "write"],
    });

    const login = rememberLogin({
      state: "state-1",
      clientId: "chatgpt",
      challenge,
      redirectUri,
      scopes: ["write"],
    });
    assert.deepEqual(takeLogin(login.id)?.scopes, ["write"]);
  });

  test("read tokens call lookup tools and write tokens call the three writes", async () => {
    const original = getEncounterReader();
    let writes = 0;
    setEncounterReader({
      ...original,
      async profile(userId) {
        return { id: userId, email: "gm@example.com", name: "GM" };
      },
      async ensurePublicUser(userId) {
        writes += 1;
        return { ok: true, data: { userId, displayName: "GM", created: false } };
      },
      async joinCampaign(_userId, characterId) {
        writes += 1;
        return { ok: true, data: { characterId, campaignId: 44, campaignName: "s2", already: false } };
      },
      async patchEncounterDice() {
        writes += 1;
        return { ok: true, data: { diceRollState: { title: "t" }, diceRollLog: [] } };
      },
    } as EncounterReader);

    const granted = { scopes: ["read"] };
    const server = createTacticsMcpServer(() => "user-1", () => granted.scopes, "http://127.0.0.1");
    const client = new Client({ name: "scope-test", version: "1" });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    try {
      await server.connect(serverTransport);
      await client.connect(clientTransport);
      const info = client.getServerVersion();
      assert.equal(info?.name, TACTICS_MCP_NAME);
      assert.equal(info?.description, TACTICS_MCP_DESCRIPTION);
      const instructions = client.getInstructions();
      assert.equal(instructions, TACTICS_MCP_INSTRUCTIONS);
      assert.match(instructions ?? "", /choose_many/);
      assert.match(instructions ?? "", /openChoices/);
      assert.match(instructions ?? "", /5-7 batches/);

      const names = (await client.listTools()).tools.map((tool) => tool.name).sort();
      assert.equal(names.length, 122);
      for (const name of [...CHARACTER_READS, ...CHARACTER_WRITES, ...CAMPAIGN_READS, ...CAMPAIGN_WRITES, ...SHOP_READS, ...SHOP_WRITES]) assert.ok(names.includes(name), name);
      assert.deepEqual(CHARACTER_READS.map(scopeForTool), CHARACTER_READS.map(() => "read"));
      assert.deepEqual(CHARACTER_WRITES.map(scopeForTool), CHARACTER_WRITES.map(() => "write"));
      assert.deepEqual(CAMPAIGN_READS.map(scopeForTool), CAMPAIGN_READS.map(() => "read"));
      assert.deepEqual(CAMPAIGN_WRITES.map(scopeForTool), CAMPAIGN_WRITES.map(() => "write"));
      assert.deepEqual(SHOP_READS.map(scopeForTool), SHOP_READS.map(() => "read"));
      assert.deepEqual(SHOP_WRITES.map(scopeForTool), SHOP_WRITES.map(() => "write"));
      assert.deepEqual(names.filter((name) => scopeForTool(name) === "write"), [...WRITE_TOOLS, ...CAMPAIGN_WRITES, ...CHARACTER_WRITES, ...HOMEBREW_WRITES, ...SHOP_WRITES].sort());
      assert.equal(names.filter((name) => scopeForTool(name) === "read").length, 51);
      assert.equal(scopeForTool("not_a_tool"), null);

      const profile = await client.callTool({ name: "get_profile", arguments: {} });
      assert.match(textOf(profile), /gm@example.com/);
      const encounters = await client.callTool({ name: "list_encounters", arguments: { view: "gm", campaignId: 1 } });
      assert.match(textOf(encounters), /No encounters/);

      for (const name of WRITE_TOOLS) {
        const denied = await client.callTool({
          name,
          arguments: writeArguments(name),
        });
        assert.equal(denied.isError, true);
        assert.equal(textOf(denied), `MCP token missing scope write for ${name}.`);
      }
      for (const name of CHARACTER_WRITES) {
        const denied = await client.callTool({ name, arguments: characterArguments(name) });
        assert.equal(denied.isError, true);
        assert.equal(textOf(denied), `MCP token missing scope write for ${name}.`);
      }
      for (const name of CAMPAIGN_WRITES) {
        const denied = await client.callTool({ name, arguments: characterArguments(name) });
        assert.equal(denied.isError, true);
        assert.equal(textOf(denied), `MCP token missing scope write for ${name}.`);
      }
      for (const name of SHOP_WRITES) {
        const denied = await client.callTool({ name, arguments: characterArguments(name) });
        assert.equal(denied.isError, true);
        assert.equal(textOf(denied), `MCP token missing scope write for ${name}.`);
      }
      assert.equal(writes, 0);

      granted.scopes = ["write"];
      const readDenied = await client.callTool({ name: "get_profile", arguments: {} });
      assert.equal(textOf(readDenied), "MCP token missing scope read for get_profile.");
      for (const name of CHARACTER_READS) {
        const denied = await client.callTool({ name, arguments: characterArguments(name) });
        assert.equal(textOf(denied), `MCP token missing scope read for ${name}.`);
      }
      for (const name of CAMPAIGN_READS) {
        const denied = await client.callTool({ name, arguments: characterArguments(name) });
        assert.equal(textOf(denied), `MCP token missing scope read for ${name}.`);
      }
      for (const name of SHOP_READS) {
        const denied = await client.callTool({ name, arguments: characterArguments(name) });
        assert.equal(textOf(denied), `MCP token missing scope read for ${name}.`);
      }
      const ensured = await client.callTool({ name: "ensure_public_user", arguments: {} });
      assert.match(textOf(ensured), /Profile already exists/);
      const joined = await client.callTool({ name: "join_campaign", arguments: { characterId: 7, joinKey: "secret" } });
      assert.match(textOf(joined), /Joined the campaign/);
      const patched = await client.callTool({
        name: "patch_encounter_dice",
        arguments: { campaignId: 1, encounterId: 2, diceRollState: { title: "t" } },
      });
      assert.match(textOf(patched), /Dice updated/);
      assert.equal(writes, 3);

      granted.scopes = ["read", "write"];
      const again = await client.callTool({ name: "get_profile", arguments: {} });
      assert.match(textOf(again), /gm@example.com/);
    } finally {
      await client.close();
      await server.close();
      setEncounterReader(original);
    }
  });

  test("discovery and the token endpoint grant write only when the client asks", async () => {
    const saved = {
      port: process.env.TACTICS_MCP_PORT,
      dev: process.env.TACTICS_MCP_DEV_MINT,
      host: process.env.TACTICS_MCP_HOST,
      supabaseUrl: process.env.SUPABASE_URL,
      supabaseAnon: process.env.SUPABASE_ANON_KEY,
      serviceRole: process.env.SUPABASE_SERVICE_ROLE_KEY,
      chatgpt: process.env.CHATGPT_MCP_CLIENT_ID,
    };
    delete process.env.SUPABASE_URL;
    delete process.env.SUPABASE_ANON_KEY;
    delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    delete process.env.CHATGPT_MCP_CLIENT_ID;
    process.env.TACTICS_MCP_DEV_MINT = "1";
    process.env.TACTICS_MCP_HOST = "127.0.0.1";
    process.env.TACTICS_MCP_PORT = "0";
    resetTokens();
    resetCodes();

    const original = getEncounterReader();
    const httpServer = startTacticsHttp();
    setEncounterReader({
      ...original,
      async profile(userId) {
        return { id: userId, email: "gm@example.com", name: "GM" };
      },
      async ensurePublicUser(userId) {
        return { ok: true, data: { userId, displayName: "GM", created: true } };
      },
    } as EncounterReader);
    await new Promise<void>((resolve) => httpServer.once("listening", resolve));
    const address = httpServer.address() as AddressInfo;
    const base = `http://127.0.0.1:${address.port}`;

    function authorizeQuery(scope?: string) {
      const params = new URLSearchParams({
        response_type: "code",
        code_challenge_method: "S256",
        state: "state-1",
        code_challenge: "challenge-1",
        redirect_uri: "https://chatgpt.com/connector/oauth/abc",
        client_id: "chatgpt",
      });
      if (scope !== undefined) params.set("scope", scope);
      return `${base}/oauth/mcp/authorize?${params}`;
    }

    const clients: Client[] = [];
    try {
      const health = await fetch(`${base}/health`).then((response) => response.json()) as { surface?: string };
      assert.equal(health.surface, "wgui-tactics");

      const resource = await fetch(`${base}/.well-known/oauth-protected-resource`).then((response) => response.json()) as { scopes_supported?: string[] };
      const authorization = await fetch(`${base}/.well-known/oauth-authorization-server`).then((response) => response.json()) as { scopes_supported?: string[] };
      assert.deepEqual(resource.scopes_supported, ["read", "write"]);
      assert.deepEqual(authorization.scopes_supported, ["read", "write"]);

      const missing = await fetch(`${base}/mcp`);
      assert.equal(missing.status, 401);
      assert.match(missing.headers.get("www-authenticate") ?? "", /scope="read write"/);

      const unknownScope = await fetch(authorizeQuery("read admin"));
      assert.equal(unknownScope.status, 400);
      assert.equal((await unknownScope.json() as { error?: string }).error, "invalid_scope");
      const writeOnly = await fetch(authorizeQuery("write"));
      assert.equal(writeOnly.status, 500);

      process.env.SUPABASE_URL = "https://example.supabase.co";
      process.env.SUPABASE_ANON_KEY = "anon";
      const loginPage = await fetch(authorizeQuery("read write"));
      assert.equal(loginPage.status, 200);
      const cookie = /wgui_mcp_login=([^;]+)/.exec(loginPage.headers.get("set-cookie") ?? "");
      assert.ok(cookie);
      assert.deepEqual(takeLogin(decodeURIComponent(cookie[1]))?.scopes, ["read", "write"]);

      const minted = await fetch(`${base}/api/mcp-tokens`, {
        method: "POST",
        headers: { "content-type": "application/json", "x-wgui-user": "user-1" },
        body: JSON.stringify({ label: "existing" }),
      });
      assert.equal(minted.status, 201);
      const readToken = await minted.json() as { token: string; row: { scopes: string[] } };
      assert.deepEqual(readToken.row.scopes, ["read"]);

      const rejected = await fetch(`${base}/api/mcp-tokens`, {
        method: "POST",
        headers: { "content-type": "application/json", "x-wgui-user": "user-1" },
        body: JSON.stringify({ scopes: ["read", "admin"] }),
      });
      assert.equal(rejected.status, 400);

      async function exchange(scope?: string) {
        const verifier = randomBytes(32).toString("base64url");
        const challenge = createHash("sha256").update(verifier).digest("base64url");
        const authorized = await fetch(`${base}/oauth/mcp/authorize`, {
          method: "POST",
          headers: { "content-type": "application/json", authorization: `Bearer ${readToken.token}` },
          body: JSON.stringify({
            code_challenge: challenge,
            redirect_uri: "http://localhost/cb",
            ...(scope === undefined ? {} : { scope }),
          }),
        });
        assert.equal(authorized.status, 200);
        const code = (await authorized.json() as { code: string }).code;
        const traded = await fetch(`${base}/oauth/mcp/token`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ code, code_verifier: verifier, redirect_uri: "http://localhost/cb" }),
        });
        assert.equal(traded.status, 200);
        return traded.json() as Promise<{ access_token: string; scope: string }>;
      }

      const implicit = await exchange();
      assert.equal(implicit.scope, "read write");
      const asked = await exchange("write read");
      assert.equal(asked.scope, "read write");
      const bad = await fetch(`${base}/oauth/mcp/authorize`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${readToken.token}` },
        body: JSON.stringify({ code_challenge: "x", redirect_uri: "http://localhost/cb", scope: "read owner" }),
      });
      assert.equal(bad.status, 400);
      assert.equal((await bad.json() as { error?: string }).error, "invalid_scope");

      async function call(token: string, name: string) {
        const transport = new StreamableHTTPClientTransport(new URL(`${base}/mcp`), {
          requestInit: { headers: { authorization: `Bearer ${token}` } },
        });
        const mcp = new Client({ name: "scope-http", version: "1" });
        clients.push(mcp);
        await mcp.connect(transport);
        return mcp.callTool({ name, arguments: {} });
      }

      const denied = await call(readToken.token, "ensure_public_user");
      assert.equal(textOf(denied), "MCP token missing scope write for ensure_public_user.");
      const stillReads = await call(implicit.access_token, "get_profile");
      assert.match(textOf(stillReads), /gm@example.com/);
      const written = await call(asked.access_token, "ensure_public_user");
      assert.match(textOf(written), /Profile created/);
    } finally {
      await Promise.all(clients.map((client) => client.close().catch(() => undefined)));
      httpServer.closeAllConnections();
      await new Promise<void>((resolve) => httpServer.close(() => resolve()));
      setEncounterReader(original);
      if (saved.port === undefined) delete process.env.TACTICS_MCP_PORT;
      else process.env.TACTICS_MCP_PORT = saved.port;
      if (saved.dev === undefined) delete process.env.TACTICS_MCP_DEV_MINT;
      else process.env.TACTICS_MCP_DEV_MINT = saved.dev;
      if (saved.host === undefined) delete process.env.TACTICS_MCP_HOST;
      else process.env.TACTICS_MCP_HOST = saved.host;
      if (saved.supabaseUrl === undefined) delete process.env.SUPABASE_URL;
      else process.env.SUPABASE_URL = saved.supabaseUrl;
      if (saved.supabaseAnon === undefined) delete process.env.SUPABASE_ANON_KEY;
      else process.env.SUPABASE_ANON_KEY = saved.supabaseAnon;
      if (saved.serviceRole === undefined) delete process.env.SUPABASE_SERVICE_ROLE_KEY;
      else process.env.SUPABASE_SERVICE_ROLE_KEY = saved.serviceRole;
      if (saved.chatgpt === undefined) delete process.env.CHATGPT_MCP_CLIENT_ID;
      else process.env.CHATGPT_MCP_CLIENT_ID = saved.chatgpt;
    }
  });
});
