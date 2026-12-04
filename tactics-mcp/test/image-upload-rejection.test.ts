import assert from "node:assert/strict";
import { test } from "node:test";

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";

import { setCharacterFetch } from "../src/character-client.js";
import { registerCatalog } from "../src/catalog.js";

process.env.WG_ACCESS_TOKEN = "test-token";
process.env.SUPABASE_URL = "http://127.0.0.1:8000";
process.env.SUPABASE_ANON_KEY = "anon";

const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");

async function connect() {
  const server = new McpServer({ name: "test", version: "0.0.0" });
  registerCatalog(server, () => "user-1", false);
  const [serverTransport, clientTransport] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "test", version: "0.0.0" });
  await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
  return client;
}

// Issue #109: when upload-public-file refuses a file, the tool result carries the
// function's own message. Nothing is reduced to "no URL", and nothing is saved.
for (const [label, status, payload] of [
  ["a 403 HTTP response", 403, { status: "error", message: "User does not have access to this feature" }],
  ["a 200 error envelope", 200, { status: "error", message: "User does not have access to this feature" }],
] as const) {
  test(`upload-public-file refusal as ${label} reaches the MCP caller`, async () => {
    const character = { id: 95, name: "Pip", user_id: "user-1", updated_at: "t0", details: {} };
    let saved = false;
    setCharacterFetch(async (input) => {
      const url = String(input);
      if (url.endsWith("/upload-public-file")) {
        return new Response(JSON.stringify(payload), { status, headers: { "content-type": "application/json" } });
      }
      if (url.endsWith("/find-character")) return new Response(JSON.stringify({ status: "success", data: character }));
      if (url.endsWith("/update-character")) saved = true;
      return new Response(JSON.stringify({ status: "error", message: `unexpected ${url}` }), { status: 404 });
    });
    const client = await connect();
    const upload = await client.callTool({ name: "upload_image", arguments: { category: "portraits", data: PNG.toString("base64") } });
    assert.equal(upload.isError, true);
    assert.match(JSON.stringify(upload.content), /User does not have access to this feature/);
    assert.doesNotMatch(JSON.stringify(upload.content), /did not return a url/i);

    const art = await client.callTool({ name: "set_character_art", arguments: { characterId: 95, portraitData: PNG.toString("base64") } });
    assert.equal(art.isError, true);
    assert.match(JSON.stringify(art.content), /User does not have access to this feature/);
    assert.equal(saved, false);
    await client.close();
    setCharacterFetch(null);
  });
}
