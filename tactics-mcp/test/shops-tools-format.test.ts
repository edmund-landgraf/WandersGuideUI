import assert from "node:assert/strict";
import { after, before, test } from "node:test";

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";

import { setCharacterFetch } from "../src/character-client.js";
import { createTacticsMcpServer } from "../src/server.js";
import { resetShopCatalogCache } from "../src/shops.js";
import { renderShopHtml, renderShopMarkdown } from "../src/shop-formats.js";

process.env.WG_ACCESS_TOKEN = "test-token";
process.env.SUPABASE_URL = "http://127.0.0.1:8000";
process.env.SUPABASE_ANON_KEY = "anon";
process.env.PF2E_SHOP_API = "http://127.0.0.1:3333";

type Node = Record<string, unknown>;
const nodes: Node[] = [];

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

function installFetch() {
  setCharacterFetch(async (input, init) => {
    const url = String(input);
    const method = (init?.method ?? "GET").toUpperCase();
    const body = init?.body ? JSON.parse(String(init.body)) as Record<string, unknown> : {};
    if (/\/api\/equipment\/\d+(?:\?|$)/.test(url)) {
      return jsonResponse({ RawText: "A sturdy coil of rope with full rules text.", Summary: "Aon rope" });
    }
    if (url.includes("/api/equipment")) {
      return jsonResponse({
        rows: [
          { EquipmentId: 1, AonUrl: "https://2e.aonprd.com/Equipment.aspx?ID=1234", Name: "AoN Rope", Level: 0, Rarity: "common", Traits: "", ItemCategory: "adventuring gear", ItemSubcategory: null, SourceBook: "Core", Summary: "Aon rope", PriceCp: 50, BulkText: "L", WeaponGroup: null, WeaponCategory: null, WeaponType: null, ArmorCategory: null, ArmorGroupText: null, Hands: null, AmmunitionText: null },
        ],
        total: 1,
        limit: 500,
        offset: 0,
      });
    }
    if (url.endsWith("/find-content-source")) return jsonResponse({ status: "success", data: [{ id: 1, name: "Core" }] });
    if (url.endsWith("/find-trait")) return jsonResponse({ status: "success", data: [{ id: 1, name: "Magical" }] });
    if (url.endsWith("/find-item")) {
      const itemId = typeof body.id === "number" ? body.id : null;
      const catalog = [
        { id: 1, name: "WG Rope", level: 0, rarity: "COMMON", group: "GENERAL", price: { gp: 1 }, bulk: "L", traits: [1], description: "wg rope", content_source_id: 1, meta_data: {} },
      ];
      return jsonResponse({ status: "success", data: itemId != null ? catalog.filter((row) => row.id === itemId) : catalog });
    }
    if (url.includes("/rest/v1/syndicated_public_folder_entries")) return jsonResponse([]);
    if (url.includes("/rest/v1/syndicated_public")) {
      const token = decodeURIComponent(url.split("public_token=eq.")[1]?.split("&")[0] ?? "");
      const published = nodes.find((row) => row.public_token === token && row.published);
      return jsonResponse(published ? [{ name: published.name, snapshot: published.snapshot, published_at: published.published_at, content_kind: "shop" }] : []);
    }
    if (url.includes("/rest/v1/syndicated_nodes")) {
      const params = Object.fromEntries(new URLSearchParams(url.split("?")[1] ?? ""));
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
}

before(() => {
  nodes.length = 0;
  resetShopCatalogCache();
  installFetch();
});

after(() => {
  setCharacterFetch(null);
});

async function clientFor(scopes: string[]) {
  const server = createTacticsMcpServer(() => "user-1", () => scopes, "http://127.0.0.1");
  const mcp = new Client({ name: "shop-format-test", version: "1" });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport);
  await mcp.connect(clientTransport);
  return { mcp, close: async () => { await mcp.close(); await server.close(); } };
}

type ToolReply = { isError?: boolean; content: { type: string; text: string }[]; structuredContent?: Record<string, unknown> };

const SHOP_TOOLS = [
  "search_foundry_shop_items", "list_shops", "get_shop", "get_published_shop", "search_shop_catalog",
  "create_shop", "create_foundry_shop", "create_shop_folder", "update_shop", "resize_shop",
  "add_shop_item", "update_shop_item", "remove_shop_item", "set_shop_stock", "move_shop",
  "delete_shop", "publish_shop", "unpublish_shop",
];

const NASTY_NAME = `Tom's <b>Shop</b> & "Sons"`;

function text(reply: ToolReply) {
  assert.equal(reply.content.length, 1);
  assert.equal(reply.content[0].type, "text");
  return reply.content[0].text;
}

test("every MCP shop tool advertises an optional format parameter", async () => {
  const { mcp, close } = await clientFor(["read", "write"]);
  try {
    const { tools } = await mcp.listTools();
    for (const name of SHOP_TOOLS) {
      const tool = tools.find((entry) => entry.name === name);
      assert.ok(tool, `${name} is registered`);
      const schema = tool.inputSchema as { properties?: Record<string, { enum?: string[] }>; required?: string[] };
      const format = schema.properties?.format;
      assert.ok(format, `${name} has format`);
      assert.deepEqual([...(format.enum ?? [])].sort(), ["html", "json", "markdown", "md"]);
      assert.equal((schema.required ?? []).includes("format"), false, `${name} format is optional`);
    }
  } finally {
    await close();
  }
});

test("shop tools keep the default text for omitted and json format, and render markdown or html on request", async () => {
  nodes.length = 0;
  resetShopCatalogCache();
  const { mcp, close } = await clientFor(["read", "write"]);
  try {
    const created = await mcp.callTool({
      name: "create_shop",
      arguments: { name: NASTY_NAME, generate: true, sources: ["wanderers-guide"], books: [1], size: 1 },
    }) as ToolReply;
    assert.equal(created.isError, undefined);
    const shopId = (created.structuredContent as { shop: { id: string } }).shop.id;
    const createdJson = await mcp.callTool({
      name: "update_shop",
      arguments: { shopId, format: "json" },
    }) as ToolReply;
    assert.equal(text(created), `Shop created\n${JSON.stringify(created.structuredContent)}`);
    assert.equal(text(createdJson), `Shop updated\n${JSON.stringify(createdJson.structuredContent)}`);

    const published = await mcp.callTool({ name: "publish_shop", arguments: { shopId } }) as ToolReply;
    const token = (published.structuredContent as { shop: { public_token: string } }).shop.public_token;

    const calls: { name: string; args: Record<string, unknown>; label: string }[] = [
      { name: "search_foundry_shop_items", args: { q: "rope" }, label: "Foundry shop items" },
      { name: "list_shops", args: {}, label: "Shops" },
      { name: "get_shop", args: { shopId }, label: "Shop" },
      { name: "get_published_shop", args: { token }, label: "Published shop" },
      { name: "search_shop_catalog", args: { q: "rope", source: "both" }, label: "Catalog" },
      { name: "update_shop", args: { shopId, markup: 5 }, label: "Shop updated" },
      { name: "resize_shop", args: { shopId, size: 1 }, label: "Shop resized" },
      { name: "add_shop_item", args: { shopId, source: "pf2e", itemId: 1 }, label: "Item added" },
      { name: "update_shop_item", args: { shopId, key: "pf2e:1", quantity: 2 }, label: "Item updated" },
      { name: "remove_shop_item", args: { shopId, key: "pf2e:1" }, label: "Item removed" },
      { name: "set_shop_stock", args: { shopId, items: [{ source: "wanderers-guide", id: 1 }] }, label: "Stock set" },
      { name: "create_shop_folder", args: { name: "Town" }, label: "Folder created" },
    ];

    for (const call of calls) {
      const prepare = async () => {
        if (call.name === "remove_shop_item") await mcp.callTool({ name: "add_shop_item", arguments: { shopId, source: "pf2e", itemId: 1 } });
      };
      await prepare();
      const omitted = await mcp.callTool({ name: call.name, arguments: call.args }) as ToolReply;
      const asJson = await (async () => { await prepare(); return mcp.callTool({ name: call.name, arguments: { ...call.args, format: "json" } }); })() as ToolReply;
      assert.equal(omitted.isError, undefined, `${call.name} omitted`);
      assert.equal(asJson.isError, undefined, `${call.name} json`);
      assert.equal(text(omitted), `${call.label}\n${JSON.stringify(omitted.structuredContent)}`, `${call.name} default text unchanged`);
      assert.equal(text(asJson), `${call.label}\n${JSON.stringify(asJson.structuredContent)}`, `${call.name} json text unchanged`);

      const md = await (async () => { await prepare(); return mcp.callTool({ name: call.name, arguments: { ...call.args, format: "markdown" } }); })() as ToolReply;
      const mdAlias = await (async () => { await prepare(); return mcp.callTool({ name: call.name, arguments: { ...call.args, format: "md" } }); })() as ToolReply;
      const html = await (async () => { await prepare(); return mcp.callTool({ name: call.name, arguments: { ...call.args, format: "html" } }); })() as ToolReply;
      for (const reply of [md, mdAlias, html]) {
        assert.equal(reply.isError, undefined, `${call.name} rendered`);
        assert.deepEqual(Object.keys(reply.structuredContent ?? {}).sort(), Object.keys(omitted.structuredContent ?? {}).sort(), `${call.name} structuredContent shape`);
      }
      assert.equal(text(md), renderShopMarkdown(md.structuredContent), `${call.name} markdown`);
      assert.equal(text(mdAlias), renderShopMarkdown(mdAlias.structuredContent), `${call.name} md alias`);
      assert.match(text(md), /^# /, `${call.name} markdown heading`);
      assert.equal(text(html), renderShopHtml(html.structuredContent), `${call.name} html`);
      assert.match(text(html), /^<!DOCTYPE html>/, `${call.name} html document`);
    }

    const shopMd = await mcp.callTool({ name: "get_shop", arguments: { shopId, format: "markdown" } }) as ToolReply;
    assert.match(text(shopMd), /\| Qty \| Item \|/);
    assert.ok(!text(shopMd).includes("<b>"), "markdown escapes raw HTML tags");

    const shopHtml = await mcp.callTool({ name: "get_shop", arguments: { shopId, format: "html" } }) as ToolReply;
    assert.ok(text(shopHtml).includes("Tom&#39;s &lt;b&gt;Shop&lt;\/b&gt; &amp; &quot;Sons&quot;") || text(shopHtml).includes("Tom&#39;s &lt;b&gt;Shop&lt;/b&gt; &amp; &quot;Sons&quot;"), "html escapes the shop name");
    assert.ok(!text(shopHtml).includes("<b>Shop</b>"), "html does not pass through user markup");
    assert.equal((shopHtml.structuredContent as { shop: { name: string } }).shop.name, NASTY_NAME, "structuredContent keeps the raw name");

    const folder = nodes.find((row) => row.kind === "folder");
    assert.ok(folder);
    const moved = await mcp.callTool({ name: "move_shop", arguments: { shopId, parentId: folder.id, format: "markdown" } }) as ToolReply;
    assert.equal(text(moved), renderShopMarkdown(moved.structuredContent));
    const unpublished = await mcp.callTool({ name: "unpublish_shop", arguments: { shopId, format: "html" } }) as ToolReply;
    assert.equal(text(unpublished), renderShopHtml(unpublished.structuredContent));
    const deleted = await mcp.callTool({ name: "delete_shop", arguments: { shopId, format: "markdown" } }) as ToolReply;
    assert.equal(text(deleted), renderShopMarkdown(deleted.structuredContent));
    assert.match(text(deleted), /^# Shop deleted/);
  } finally {
    await close();
  }
});

test("format does not change shop tool errors, and an unknown format is rejected", async () => {
  nodes.length = 0;
  resetShopCatalogCache();
  const { mcp, close } = await clientFor(["read", "write"]);
  try {
    const plain = await mcp.callTool({ name: "get_shop", arguments: { shopId: "missing" } }) as ToolReply;
    const html = await mcp.callTool({ name: "get_shop", arguments: { shopId: "missing", format: "html" } }) as ToolReply;
    assert.equal(plain.isError, true);
    assert.equal(html.isError, true);
    assert.deepEqual(html.content, plain.content);
    assert.deepEqual(html.structuredContent, plain.structuredContent);

    const bogus = await mcp.callTool({ name: "list_shops", arguments: { format: "bogus" } }) as ToolReply;
    assert.equal(bogus.isError, true);
  } finally {
    await close();
  }
});
