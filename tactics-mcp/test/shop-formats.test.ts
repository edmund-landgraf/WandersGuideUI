import assert from "node:assert/strict";
import { before, after, test } from "node:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AddressInfo } from "node:net";

import { setCharacterFetch } from "../src/character-client.js";
import { startTacticsHttp } from "../src/http.js";
import { resetShopCatalogCache } from "../src/shops.js";
import { chooseShopFormat, renderShopHtml, renderShopMarkdown } from "../src/shop-formats.js";
import { mintToken, resetTokens } from "../src/tokens.js";

process.env.WG_ACCESS_TOKEN = "test-token";
process.env.SUPABASE_URL = "http://127.0.0.1:8000";
process.env.SUPABASE_ANON_KEY = "anon";
process.env.PF2E_SHOP_API = "http://127.0.0.1:3333";

type Node = Record<string, unknown>;
const nodes: Node[] = [];
const XSS = '<script>alert("x")</script>';

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

function parseQuery(url: string) {
  const query = url.split("?")[1] ?? "";
  return Object.fromEntries(new URLSearchParams(query));
}

before(() => {
  resetShopCatalogCache();
  setCharacterFetch(async (input, init) => {
    const url = String(input);
    const method = (init?.method ?? "GET").toUpperCase();
    const body = init?.body ? JSON.parse(String(init.body)) as Record<string, unknown> : {};
    if (/\/api\/equipment\/\d+(?:\?|$)/.test(url)) {
      return jsonResponse({ RawText: "", Summary: "" });
    }
    if (url.includes("/api/equipment")) {
      return jsonResponse({ rows: [], total: 0, limit: 500, offset: 0 });
    }
    if (url.endsWith("/find-content-source")) {
      return jsonResponse({ status: "success", data: [{ id: 1, name: "Core" }] });
    }
    if (url.endsWith("/find-trait")) {
      return jsonResponse({ status: "success", data: [{ id: 1, name: "Magical" }] });
    }
    if (url.endsWith("/find-item")) {
      return jsonResponse({ status: "success", data: [
        { id: 1, name: "WG Rope", level: 0, rarity: "COMMON", group: "GENERAL", price: { gp: 1 }, bulk: "L", traits: [1], description: "wg rope", content_source_id: 1, meta_data: {} },
      ] });
    }
    if (url.includes("/rest/v1/syndicated_public_folder_entries")) return jsonResponse([]);
    if (url.includes("/rest/v1/syndicated_public")) {
      const token = decodeURIComponent(url.split("public_token=eq.")[1]?.split("&")[0] ?? "");
      const published = nodes.find((row) => row.public_token === token && row.published);
      return jsonResponse(published ? [{ name: published.name, snapshot: published.snapshot, published_at: published.published_at, content_kind: "shop" }] : []);
    }
    if (url.includes("/rest/v1/syndicated_nodes")) {
      const params = parseQuery(url);
      if (method === "GET") {
        let rows = [...nodes];
        if (params.id) rows = rows.filter((row) => row.id === params.id.replace("eq.", ""));
        return jsonResponse(rows);
      }
      if (method === "POST") {
        const row = { id: `shop-${nodes.length + 1}`, published: false, public_token: null, snapshot: null, published_at: null, parent_id: null, ...body };
        nodes.push(row);
        return jsonResponse([row], 201);
      }
      if (method === "PATCH") {
        const id = (params.id ?? "").replace("eq.", "");
        const index = nodes.findIndex((row) => row.id === id);
        if (index < 0) return jsonResponse([], 404);
        nodes[index] = { ...nodes[index], ...body };
        return jsonResponse([nodes[index]]);
      }
      if (method === "DELETE") {
        const id = (params.id ?? "").replace("eq.", "");
        const index = nodes.findIndex((row) => row.id === id);
        if (index >= 0) nodes.splice(index, 1);
        return jsonResponse([]);
      }
    }
    return jsonResponse({ status: "error", message: url }, 404);
  });
});

after(() => {
  setCharacterFetch(null);
});

async function withServer(run: (base: string, token: string) => Promise<void>) {
  process.env.TACTICS_MCP_TOKEN_FILE = join(mkdtempSync(join(tmpdir(), "shop-formats-")), "tokens.json");
  resetTokens();
  const minted = mintToken({ userId: "user-1", scopes: ["read", "write"] });
  const previousPort = process.env.TACTICS_MCP_PORT;
  process.env.TACTICS_MCP_PORT = "0";
  const httpServer = startTacticsHttp();
  await new Promise<void>((resolve) => httpServer.once("listening", () => resolve()));
  try {
    const { port } = httpServer.address() as AddressInfo;
    await run(`http://127.0.0.1:${port}`, minted.token);
  } finally {
    httpServer.close();
    if (previousPort === undefined) delete process.env.TACTICS_MCP_PORT;
    else process.env.TACTICS_MCP_PORT = previousPort;
  }
}

async function seed(base: string, token: string) {
  nodes.length = 0;
  const headers = { authorization: `Bearer ${token}`, "content-type": "application/json" };
  const folder = await fetch(`${base}/api/shops/folders`, { method: "POST", headers, body: JSON.stringify({ name: "Town | Square" }) });
  assert.equal(folder.status, 201);
  const folderId = ((await folder.json()) as { shop: { id: string } }).shop.id;
  const created = await fetch(`${base}/api/shops`, {
    method: "POST",
    headers,
    body: JSON.stringify({
      name: `Kerse ${XSS}`,
      parentId: folderId,
      generate: false,
      description: `Notes ${XSS} & <b>bold</b>`,
      stock: [],
    }),
  });
  assert.equal(created.status, 201);
  const shopId = ((await created.json()) as { shop: { id: string } }).shop.id;
  const added = await fetch(`${base}/api/shops/${shopId}/items`, {
    method: "POST",
    headers,
    body: JSON.stringify({ source: "wanderers-guide", itemId: 1, quantity: 3 }),
  });
  assert.equal(added.status, 201);
  const published = await fetch(`${base}/api/shops/${shopId}/publish`, { method: "POST", headers });
  assert.equal(published.status, 200);
  const publicToken = ((await published.json()) as { shop: { public_token: string } }).shop.public_token;
  return { headers, shopId, publicToken };
}

test("format negotiation precedence", () => {
  assert.deepEqual(chooseShopFormat({}), { ok: true, format: "json" });
  assert.deepEqual(chooseShopFormat({ accept: "*/*" }), { ok: true, format: "json" });
  assert.deepEqual(chooseShopFormat({ accept: "application/json" }), { ok: true, format: "json" });
  assert.deepEqual(chooseShopFormat({ accept: "text/markdown" }), { ok: true, format: "markdown" });
  assert.deepEqual(chooseShopFormat({ accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8" }), { ok: true, format: "html" });
  assert.deepEqual(chooseShopFormat({ accept: "text/html, application/json" }), { ok: true, format: "json" });
  assert.deepEqual(chooseShopFormat({ accept: "text/markdown, text/html" }), { ok: true, format: "markdown" });
  assert.deepEqual(chooseShopFormat({ accept: "text/html, text/markdown" }), { ok: true, format: "html" });
  assert.deepEqual(chooseShopFormat({ accept: "text/plain" }), { ok: true, format: "json" });
  assert.deepEqual(chooseShopFormat({ queryFormat: "MD", accept: "text/html" }), { ok: true, format: "markdown" });
  assert.deepEqual(chooseShopFormat({ queryFormat: "json", accept: "text/html" }), { ok: true, format: "json" });
  assert.deepEqual(chooseShopFormat({ bodyFormat: "HTML", accept: "text/markdown" }), { ok: true, format: "html" });
  assert.deepEqual(chooseShopFormat({ queryFormat: "html", bodyFormat: "markdown" }), { ok: true, format: "html" });
  assert.equal(chooseShopFormat({ queryFormat: "xml" }).ok, false);
  assert.equal(chooseShopFormat({ queryFormat: "json", bodyFormat: "xml" }).ok, true);
});

test("shop endpoints default to JSON and render Markdown and HTML on request", async () => {
  await withServer(async (base, token) => {
    const { headers, shopId, publicToken } = await seed(base, token);
    const auth = { authorization: headers.authorization };

    const json = await fetch(`${base}/api/shops/${shopId}`, { headers: auth });
    assert.equal(json.status, 200);
    assert.equal(json.headers.get("content-type"), "application/json; charset=utf-8");
    assert.equal(json.headers.get("vary"), "Accept");
    const jsonBody = await json.json() as { shop: { name: string; draft: { stock: { name: string }[] } } };
    assert.equal(jsonBody.shop.name, `Kerse ${XSS}`);
    assert.equal(jsonBody.shop.draft.stock[0].name, "WG Rope");

    for (const format of ["markdown", "md", "MARKDOWN"]) {
      const md = await fetch(`${base}/api/shops/${shopId}?format=${format}`, { headers: auth });
      assert.equal(md.status, 200);
      assert.equal(md.headers.get("content-type"), "text/markdown; charset=utf-8");
      const text = await md.text();
      assert.match(text, /^# Kerse/);
      assert.match(text, /\| Qty \| Item \|/);
      assert.match(text, /WG Rope/);
      assert.match(text, /wanderers-guide:1/);
      assert.doesNotMatch(text, /<script>/);
      assert.match(text, /&lt;script&gt;/);
    }

    const html = await fetch(`${base}/api/shops/${shopId}?format=html`, { headers: auth });
    assert.equal(html.status, 200);
    assert.equal(html.headers.get("content-type"), "text/html; charset=utf-8");
    const page = await html.text();
    assert.match(page, /^<!DOCTYPE html>/);
    assert.match(page, /<table>/);
    assert.match(page, /<th scope="col">Price<\/th>/);
    assert.match(page, /WG Rope/);
    assert.doesNotMatch(page, /<script>/);
    assert.doesNotMatch(page, /<b>bold<\/b>/);
    assert.match(page, /&lt;script&gt;alert\(&quot;x&quot;\)&lt;\/script&gt;/);

    const list = await fetch(`${base}/api/shops?format=markdown`, { headers: auth });
    assert.equal(list.headers.get("content-type"), "text/markdown; charset=utf-8");
    const listText = await list.text();
    assert.match(listText, /## Folders \(1\)/);
    assert.match(listText, /Town \\\| Square/);
    assert.match(listText, /## Shops \(1\)/);

    const listHtml = await fetch(`${base}/api/shops`, { headers: { ...auth, accept: "text/html" } });
    assert.equal(listHtml.headers.get("content-type"), "text/html; charset=utf-8");
    assert.match(await listHtml.text(), /Town \| Square/);

    const pub = await fetch(`${base}/api/shops/public/${publicToken}`, { headers: { ...auth, accept: "text/markdown" } });
    assert.equal(pub.status, 200);
    assert.equal(pub.headers.get("content-type"), "text/markdown; charset=utf-8");
    assert.match(await pub.text(), /WG Rope/);

    const catalog = await fetch(`${base}/api/shops/catalog?q=rope&format=html`, { headers: auth });
    assert.equal(catalog.status, 200);
    assert.equal(catalog.headers.get("content-type"), "text/html; charset=utf-8");
    assert.match(await catalog.text(), /WG Rope/);

    const lookup = await fetch(`${base}/api/shops/foundry-lookup?format=markdown`, { headers: auth });
    assert.equal(lookup.status, 200);
    assert.equal(lookup.headers.get("content-type"), "text/markdown; charset=utf-8");
    assert.match(await lookup.text(), /Foundry shop lookup/);

    const viaBody = await fetch(`${base}/api/shops`, {
      method: "POST",
      headers: { ...headers, accept: "text/html" },
      body: JSON.stringify({ name: "Body format", generate: false, format: "markdown" }),
    });
    assert.equal(viaBody.status, 201);
    assert.equal(viaBody.headers.get("content-type"), "text/markdown; charset=utf-8");
    assert.match(await viaBody.text(), /^# Body format/);

    const queryWins = await fetch(`${base}/api/shops?format=json`, {
      method: "POST",
      headers,
      body: JSON.stringify({ name: "Query wins", generate: false, format: "html" }),
    });
    assert.equal(queryWins.headers.get("content-type"), "application/json; charset=utf-8");

    const bad = await fetch(`${base}/api/shops?format=xml`, { headers: auth });
    assert.equal(bad.status, 400);
    assert.equal(bad.headers.get("content-type"), "application/json; charset=utf-8");
    const badBody = await bad.json() as { error: string; supported: string[] };
    assert.match(badBody.error, /json, markdown \(md\), html/);
    assert.deepEqual(badBody.supported, ["json", "markdown", "html"]);

    const before = nodes.length;
    const badWrite = await fetch(`${base}/api/shops`, {
      method: "POST",
      headers,
      body: JSON.stringify({ name: "Should not exist", generate: false, format: "yaml" }),
    });
    assert.equal(badWrite.status, 400);
    assert.equal(nodes.length, before);

    const missing = await fetch(`${base}/api/shops/does-not-exist?format=html`, { headers: auth });
    assert.equal(missing.status, 404);
    assert.equal(missing.headers.get("content-type"), "application/json; charset=utf-8");
  });
});

test("renderers escape markup in every text field", () => {
  const payload = {
    shop: {
      id: "s1",
      kind: "entry",
      name: XSS,
      parent_id: null,
      published: false,
      public_token: null,
      published_at: null,
      draft: { description: "<img src=x onerror=alert(1)>", stock: [{ id: 9, name: "<b>Rope</b>", level: 0, rarity: "COMMON", group: "GENERAL", price: "1 gp", quantity: 1, bulk: "L", traits: [], description: "<iframe>", source: "pf2e" }] },
      snapshot: null,
    },
  };
  const html = renderShopHtml(payload);
  assert.doesNotMatch(html, /<script>|<b>Rope|<img|<iframe>/);
  assert.match(html, /&lt;b&gt;Rope&lt;\/b&gt;/);
  const md = renderShopMarkdown(payload);
  assert.doesNotMatch(md, /<script>|<b>Rope|<img|<iframe>/);
});
