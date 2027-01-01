import assert from "node:assert/strict";
import { after, before, test } from "node:test";

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";

import { setCharacterFetch } from "../src/character-client.js";
import { startTacticsHttp } from "../src/http.js";
import { createTacticsMcpServer } from "../src/server.js";
import { fetchPf2eCatalog, resetShopCatalogCache } from "../src/shops.js";
import { mintToken, resetTokens } from "../src/tokens.js";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AddressInfo } from "node:net";

process.env.WG_ACCESS_TOKEN = "test-token";
process.env.SUPABASE_URL = "http://127.0.0.1:8000";
process.env.SUPABASE_ANON_KEY = "anon";
process.env.PF2E_SHOP_API = "http://127.0.0.1:3333";

type Node = Record<string, unknown>;
const nodes: Node[] = [];

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

function parseQuery(url: string) {
  const query = url.split("?")[1] ?? "";
  return Object.fromEntries(new URLSearchParams(query.replaceAll("&", "&")));
}

let failEquipment = false;

function installFetch() {
  setCharacterFetch(async (input, init) => {
    const url = String(input);
    if (url.includes("/api/equipment") && failEquipment) {
      throw new TypeError("fetch failed", { cause: new Error("connect ECONNREFUSED 127.0.0.1:3333") });
    }
    const method = (init?.method ?? "GET").toUpperCase();
    const body = init?.body ? JSON.parse(String(init.body)) as Record<string, unknown> : {};
    const equipmentId = /\/api\/equipment\/(\d+)(?:\?|$)/.exec(url)?.[1];
    if (equipmentId) {
      return jsonResponse({
        EquipmentId: Number(equipmentId),
        RawText: equipmentId === "1" ? "A sturdy coil of rope with full rules text." : "Full PF2e item text.",
        Summary: "Truncated …",
      });
    }
    if (url.includes("/api/equipment")) {
      return jsonResponse({
        rows: [
          { EquipmentId: 1, AonUrl: "https://2e.aonprd.com/Equipment.aspx?ID=1234", Name: "AoN Rope", Level: 0, Rarity: "common", Traits: "", ItemCategory: "adventuring gear", ItemSubcategory: null, SourceBook: "Core", Summary: "A sturdy coil of rope …", PriceCp: 50, BulkText: "L", WeaponGroup: null, WeaponCategory: null, WeaponType: null, ArmorCategory: null, ArmorGroupText: null, Hands: null, AmmunitionText: null },
          { EquipmentId: 2, Name: "Healing Potion", Level: 1, Rarity: "common", Traits: "", ItemCategory: "potion", ItemSubcategory: null, SourceBook: "Core", Summary: "Base potion row", PriceCp: null, BulkText: "L", WeaponGroup: null, WeaponCategory: null, WeaponType: null, ArmorCategory: null, ArmorGroupText: null, Hands: null, AmmunitionText: null },
        ],
        total: 2,
        limit: 500,
        offset: 0,
      });
    }
    if (url.endsWith("/find-content-source")) {
      return jsonResponse({ status: "success", data: [{ id: 1, name: "Core" }, { id: 2, name: "Lost" }] });
    }
    if (url.endsWith("/find-trait")) {
      const traitId = typeof body.id === "number" ? body.id : null;
      const sources = body.content_sources as number[] | undefined;
      if (Array.isArray(sources) && sources.length > 1 && traitId == null) {
        return jsonResponse({ status: "error", message: "fetch failed" }, 500);
      }
      const traits = [{ id: 1, name: "Magical" }];
      return jsonResponse({ status: "success", data: traitId ? traits.filter((row) => row.id === traitId) : traits });
    }
    if (url.endsWith("/find-item")) {
      const itemId = typeof body.id === "number" ? body.id : null;
      const sources = body.content_sources as number[] | undefined;
      if (Array.isArray(sources) && sources.length > 1 && itemId == null) {
        return jsonResponse({ status: "error", message: "fetch failed" }, 500);
      }
      const catalog = [
        { id: 1, name: "WG Rope", level: 0, rarity: "COMMON", group: "GENERAL", price: { gp: 1 }, bulk: "L", traits: [1], description: "wg rope", content_source_id: 1, meta_data: { source: { url: "https://2e.aonprd.com/Equipment.aspx?ID=2345" } } },
        { id: 2, name: "Lost Lamp", level: 1, rarity: "COMMON", group: "GENERAL", price: { gp: 2 }, bulk: "1", traits: [], description: "lamp", content_source_id: 2, meta_data: {} },
      ];
      let rows = catalog;
      if (itemId != null) rows = rows.filter((row) => row.id === itemId);
      if (sources) rows = rows.filter((row) => sources.includes(row.content_source_id));
      return jsonResponse({ status: "success", data: rows });
    }
    if (url.includes("/rest/v1/syndicated_public_folder_entries")) {
      const token = decodeURIComponent(url.split("public_token=eq.")[1]?.split("&")[0] ?? "");
      const published = nodes.find((row) => row.public_token === token && row.published);
      const folder = published ? nodes.find((row) => row.id === published.parent_id && row.kind === "folder" && row.published) : null;
      return jsonResponse(published && folder ? [{ folder_name: folder.name }] : []);
    }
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
  const mcp = new Client({ name: "shop-test", version: "1" });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport);
  await mcp.connect(clientTransport);
  return { mcp, close: async () => { await mcp.close(); await server.close(); } };
}

test("create, rename, resize, add and remove shop lines from both catalogs", async () => {
  nodes.length = 0;
  resetShopCatalogCache();
  const { mcp, close } = await clientFor(["read", "write"]);
  try {
    const created = await mcp.callTool({
      name: "create_shop",
      arguments: { name: "General", generate: true, sources: ["wanderers-guide"], books: [1], size: 2, preset: "general", settlement: "village" },
    });
    assert.equal(created.isError, undefined);
    const shop = (created.structuredContent as { shop: { id: string; draft: { stock: { source: string; id: number }[] } } }).shop;
    assert.equal(shop.draft.stock.every((row) => row.source === "wanderers-guide"), true);
    assert.ok(shop.draft.stock.length >= 1);

    const renamed = await mcp.callTool({ name: "update_shop", arguments: { shopId: shop.id, name: "Renamed", campaignId: 57 } });
    assert.equal((renamed.structuredContent as { shop: { name: string; draft: { campaignId: number } } }).shop.name, "Renamed");
    assert.equal((renamed.structuredContent as { shop: { draft: { campaignId: number } } }).shop.draft.campaignId, 57);

    const listed = await mcp.callTool({ name: "list_shops", arguments: {} });
    assert.equal((listed.structuredContent as { shops: unknown[] }).shops.length, 1);

    await mcp.callTool({ name: "add_shop_item", arguments: { shopId: shop.id, source: "pf2e", itemId: 1 } });
    const withBoth = await mcp.callTool({ name: "get_shop", arguments: { shopId: shop.id } });
    const stock = (withBoth.structuredContent as { shop: { draft: { stock: { source: string; id: number }[] } }; stockKeys: string[] }).shop.draft.stock;
    assert.ok(stock.some((row) => row.source === "wanderers-guide" && row.id === 1));
    assert.ok(stock.some((row) => row.source === "pf2e" && row.id === 1));
    assert.equal((stock.find((row) => row.source === "pf2e") as { aon?: string }).aon, "https://2e.aonprd.com/Equipment.aspx?ID=1234");
    assert.equal((stock.find((row) => row.source === "pf2e") as { description?: string }).description, "A sturdy coil of rope with full rules text.");
    const publishedWithRope = await mcp.callTool({ name: "publish_shop", arguments: { shopId: shop.id } });
    const ropeToken = (publishedWithRope.structuredContent as { shop: { public_token: string } }).shop.public_token;
    const publishedRopeShop = await mcp.callTool({ name: "get_published_shop", arguments: { token: ropeToken } });
    const publishedRope = ((publishedRopeShop.structuredContent as { snapshot: { stock: { name: string; description: string }[] } }).snapshot.stock)
      .find((row) => row.name === "AoN Rope");
    assert.equal(publishedRope?.description, "A sturdy coil of rope with full rules text.");
    const keys = (withBoth.structuredContent as { stockKeys: string[] }).stockKeys;
    assert.ok(keys.some((key) => key === "wanderers-guide:1" || key === "wanderers-guide:1:formula"));
    assert.ok(keys.includes("pf2e:1"));

    await mcp.callTool({ name: "remove_shop_item", arguments: { shopId: shop.id, key: "pf2e:1" } });
    const afterRemove = await mcp.callTool({ name: "get_shop", arguments: { shopId: shop.id } });
    assert.equal((afterRemove.structuredContent as { shop: { draft: { stock: { source: string }[] } } }).shop.draft.stock.some((row) => row.source === "pf2e"), false);

    const resized = await mcp.callTool({ name: "resize_shop", arguments: { shopId: shop.id, size: 1 } });
    assert.ok(((resized.structuredContent as { shop: { draft: { stock: unknown[] } } }).shop.draft.stock.length) <= 1);

    const published = await mcp.callTool({ name: "publish_shop", arguments: { shopId: shop.id } });
    const publishedBody = published.structuredContent as { shop: { id: string; public_token: string }; shopUrl: string; publicUrl: string };
    const token = publishedBody.shop.public_token;
    assert.equal(publishedBody.shopUrl, `https://wgui.wandersguide.site/shops?id=${publishedBody.shop.id}`);
    assert.equal(publishedBody.publicUrl, `https://wgui.wandersguide.site/shops/s/${token}`);
    const publicShop = await mcp.callTool({ name: "get_published_shop", arguments: { token } });
    assert.equal(publicShop.isError, undefined);
    const publishedPayload = publicShop.structuredContent as {
      name: string;
      folder: string | null;
      snapshot: { stock: { name: string; quantity?: number; level: number; price: string; rarity: string; group: string; description: string }[] };
    };
    assert.equal(publishedPayload.folder, null);
    assert.ok(publishedPayload.snapshot.stock.length >= 1);
    assert.equal(typeof publishedPayload.snapshot.stock[0].name, "string");
    assert.equal(typeof publishedPayload.snapshot.stock[0].description, "string");

    const folder = await mcp.callTool({ name: "create_shop_folder", arguments: { name: "Town" } });
    const folderId = (folder.structuredContent as { shop: { id: string } }).shop.id;
    await mcp.callTool({ name: "move_shop", arguments: { shopId: shop.id, parentId: folderId } });
  } finally {
    await close();
  }
});

test("get_published_shop returns folder only when the parent folder is published", async () => {
  nodes.length = 0;
  resetShopCatalogCache();
  const { mcp, close } = await clientFor(["read", "write"]);
  try {
    const created = await mcp.callTool({
      name: "create_shop",
      arguments: { name: "Corner", generate: true, sources: ["wanderers-guide"], books: [1], size: 1 },
    });
    const shopId = (created.structuredContent as { shop: { id: string } }).shop.id;
    const published = await mcp.callTool({ name: "publish_shop", arguments: { shopId } });
    const token = (published.structuredContent as { shop: { public_token: string } }).shop.public_token;

    const root = await mcp.callTool({ name: "get_published_shop", arguments: { token } });
    assert.equal(root.isError, undefined);
    const rootBody = root.structuredContent as { folder: string | null; snapshot: { stock: unknown[] } };
    assert.equal(rootBody.folder, null);
    const stockCount = rootBody.snapshot.stock.length;
    assert.ok(stockCount >= 1);

    const folder = await mcp.callTool({ name: "create_shop_folder", arguments: { name: "Dockside" } });
    const folderId = (folder.structuredContent as { shop: { id: string } }).shop.id;
    await mcp.callTool({ name: "move_shop", arguments: { shopId, parentId: folderId } });

    const unpublishedFolder = await mcp.callTool({ name: "get_published_shop", arguments: { token } });
    assert.equal(unpublishedFolder.isError, undefined);
    const unpublishedBody = unpublishedFolder.structuredContent as { folder: string | null; snapshot: { stock: unknown[] } };
    assert.equal(unpublishedBody.folder, null, "unpublished folder name must not leak on anonymous read");
    assert.equal(unpublishedBody.snapshot.stock.length, stockCount);

    const folderNode = nodes.find((row) => row.id === folderId);
    assert.ok(folderNode);
    folderNode.published = true;

    const withFolder = await mcp.callTool({ name: "get_published_shop", arguments: { token } });
    assert.equal(withFolder.isError, undefined);
    const withFolderBody = withFolder.structuredContent as { folder: string | null; snapshot: { stock: unknown[] } };
    assert.equal(withFolderBody.folder, "Dockside");
    assert.equal(withFolderBody.snapshot.stock.length, stockCount);

    const missing = await mcp.callTool({ name: "get_published_shop", arguments: { token: "not-a-real-token" } });
    assert.equal(missing.isError, true);
    assert.equal((missing.structuredContent as { code: string }).code, "NOT_FOUND");

    await mcp.callTool({ name: "unpublish_shop", arguments: { shopId } });
    const unpublishedShop = await mcp.callTool({ name: "get_published_shop", arguments: { token } });
    assert.equal(unpublishedShop.isError, true);
    assert.equal((unpublishedShop.structuredContent as { code: string }).code, "NOT_FOUND");
  } finally {
    await close();
  }
});

test("add_shop_item appends many refs without replacing stock", async () => {
  nodes.length = 0;
  resetShopCatalogCache();
  const { mcp, close } = await clientFor(["read", "write"]);
  try {
    const created = await mcp.callTool({
      name: "create_shop",
      arguments: { name: "Mixed", generate: false, sources: ["wanderers-guide", "pf2e"], books: [1, 2] },
    });
    const shopId = (created.structuredContent as { shop: { id: string } }).shop.id;
    await mcp.callTool({ name: "add_shop_item", arguments: { shopId, source: "wanderers-guide", itemId: 1 } });
    const batched = await mcp.callTool({
      name: "add_shop_item",
      arguments: {
        shopId,
        items: [
          { source: "wanderers-guide", id: 2 },
          { source: "pf2e", id: 1 },
        ],
      },
    });
    assert.equal(batched.isError, undefined);
    const stock = (batched.structuredContent as { shop: { draft: { stock: { source: string; id: number }[] } } }).shop.draft.stock;
    assert.equal(stock.length, 3);
    assert.ok(stock.some((row) => row.source === "wanderers-guide" && row.id === 1));
    assert.ok(stock.some((row) => row.source === "wanderers-guide" && row.id === 2));
    assert.ok(stock.some((row) => row.source === "pf2e" && row.id === 1));
  } finally {
    await close();
  }
});

test("add_shop_item adds quantity on an existing stock line", async () => {
  nodes.length = 0;
  resetShopCatalogCache();
  const { mcp, close } = await clientFor(["read", "write"]);
  try {
    const created = await mcp.callTool({
      name: "create_shop",
      arguments: { name: "Stock", generate: false, sources: ["pf2e"], books: [1] },
    });
    const shopId = (created.structuredContent as { shop: { id: string } }).shop.id;
    await mcp.callTool({
      name: "add_shop_item",
      arguments: { shopId, items: [{ source: "pf2e", id: 1, quantity: 4 }] },
    });
    const merged = await mcp.callTool({
      name: "add_shop_item",
      arguments: { shopId, items: [{ source: "pf2e", id: 1, quantity: 2 }] },
    });
    assert.equal(merged.isError, undefined);
    const line = (merged.structuredContent as { shop: { draft: { stock: { quantity: number }[] } } }).shop.draft.stock[0];
    assert.equal(line.quantity, 6);
  } finally {
    await close();
  }
});

test("update_shop reprices existing stock when markup changes", async () => {
  nodes.length = 0;
  resetShopCatalogCache();
  const { mcp, close } = await clientFor(["read", "write"]);
  try {
    const created = await mcp.callTool({
      name: "create_shop",
      arguments: { name: "Marked", generate: false, sources: ["pf2e"], markup: 0, books: [1] },
    });
    const shopId = (created.structuredContent as { shop: { id: string } }).shop.id;
    await mcp.callTool({ name: "add_shop_item", arguments: { shopId, source: "pf2e", itemId: 1 } });
    const before = await mcp.callTool({ name: "get_shop", arguments: { shopId } });
    const priceBefore = (before.structuredContent as { shop: { draft: { stock: { price: string }[] } } }).shop.draft.stock[0].price;
    assert.equal(priceBefore, "5 sp");
    const updated = await mcp.callTool({ name: "update_shop", arguments: { shopId, markup: 25 } });
    assert.equal(updated.isError, undefined);
    const priceAfter = (updated.structuredContent as { shop: { draft: { stock: { price: string }[] } } }).shop.draft.stock[0].price;
    assert.equal(priceAfter, "6 sp 3 cp");
  } finally {
    await close();
  }
});

test("update_shop keeps a manually overridden price when markup changes", async () => {
  nodes.length = 0;
  resetShopCatalogCache();
  const { mcp, close } = await clientFor(["read", "write"]);
  try {
    const created = await mcp.callTool({
      name: "create_shop",
      arguments: { name: "Override", generate: false, sources: ["pf2e"], markup: 0, books: [1] },
    });
    const shopId = (created.structuredContent as { shop: { id: string } }).shop.id;
    await mcp.callTool({ name: "add_shop_item", arguments: { shopId, source: "pf2e", itemId: 1 } });
    await mcp.callTool({ name: "update_shop_item", arguments: { shopId, key: "pf2e:1", price: "12 gp" } });
    const updated = await mcp.callTool({ name: "update_shop", arguments: { shopId, markup: 25 } });
    const line = (updated.structuredContent as { shop: { draft: { stock: { price: string }[] } } }).shop.draft.stock[0];
    assert.equal(line.price, "12 gp");
  } finally {
    await close();
  }
});

test("search_shop_catalog marks parent potion rows as unpriced", async () => {
  const { mcp, close } = await clientFor(["read"]);
  try {
    const found = await mcp.callTool({ name: "search_shop_catalog", arguments: { q: "healing", source: "pf2e" } });
    assert.equal(found.isError, undefined);
    const items = (found.structuredContent as { items: { id: number; priced: boolean; price: string; note?: string }[] }).items;
    const parent = items.find((row) => row.id === 2);
    assert.ok(parent);
    assert.equal(parent.priced, false);
    assert.equal(parent.price, "—");
    assert.match(parent.note ?? "", /leveled variant/i);

    const ropes = await mcp.callTool({ name: "search_shop_catalog", arguments: { q: "rope", source: "pf2e" } });
    const priced = (ropes.structuredContent as { items: { id: number; priced: boolean; price: string; description?: string; note?: string }[] }).items.find((row) => row.id === 1);
    assert.ok(priced?.priced);
    assert.equal(priced.price, "5 sp");
    assert.equal(priced.note, undefined);
    assert.equal(priced.description, "A sturdy coil of rope with full rules text.");
  } finally {
    await close();
  }
});

test("add_shop_item warns when a catalog row has no price", async () => {
  nodes.length = 0;
  resetShopCatalogCache();
  const { mcp, close } = await clientFor(["read", "write"]);
  try {
    const created = await mcp.callTool({
      name: "create_shop",
      arguments: { name: "Warn", generate: false, sources: ["pf2e"], books: [1] },
    });
    const shopId = (created.structuredContent as { shop: { id: string } }).shop.id;
    const added = await mcp.callTool({ name: "add_shop_item", arguments: { shopId, source: "pf2e", itemId: 2 } });
    const warnings = (added.structuredContent as { warnings: string[] }).warnings;
    assert.match(warnings.join(" "), /no catalog price/);
    assert.match(warnings.join(" "), /pf2e:2/);
  } finally {
    await close();
  }
});

test("set_shop_stock looks up Wanderer's Guide items by id", async () => {
  nodes.length = 0;
  resetShopCatalogCache();
  const { mcp, close } = await clientFor(["read", "write"]);
  try {
    const created = await mcp.callTool({
      name: "create_shop",
      arguments: { name: "Empty", generate: false, sources: ["wanderers-guide"], books: [1, 2] },
    });
    const shopId = (created.structuredContent as { shop: { id: string } }).shop.id;
    const stocked = await mcp.callTool({
      name: "set_shop_stock",
      arguments: { shopId, items: [{ source: "wanderers-guide", id: 2 }, { source: "wanderers-guide", id: 1 }] },
    });
    assert.equal(stocked.isError, undefined);
    const stock = (stocked.structuredContent as { shop: { draft: { stock: { id: number; source: string; traits: string[] }[] } } }).shop.draft.stock;
    assert.equal(stock.length, 2);
    assert.equal(stock[0].id, 2);
    assert.equal(stock[1].id, 1);
    assert.ok(stock[1].traits.includes("Magical"));
    assert.equal((stock[1] as { aon?: string }).aon, "https://2e.aonprd.com/Equipment.aspx?ID=2345");
  } finally {
    await close();
  }
});

test("search_shop_catalog returns name matches and keeps the other source when PF2E is down", async () => {
  failEquipment = false;
  const { mcp, close } = await clientFor(["read"]);
  try {
    const found = await mcp.callTool({ name: "search_shop_catalog", arguments: { q: "rope", source: "both" } });
    assert.equal(found.isError, undefined);
    const items = (found.structuredContent as { items: { name: string; source: string; id: number }[] }).items;
    assert.ok(items.some((row) => row.source === "wanderers-guide" && row.name === "WG Rope" && row.id === 1));
    assert.ok(items.some((row) => row.source === "pf2e" && row.name === "AoN Rope" && row.id === 1));

    failEquipment = true;
    const degraded = await mcp.callTool({ name: "search_shop_catalog", arguments: { q: "rope", source: "both" } });
    assert.equal(degraded.isError, undefined);
    const left = (degraded.structuredContent as { items: { source: string }[]; warnings: string[] });
    assert.ok(left.items.every((row) => row.source === "wanderers-guide"));
    assert.match(left.warnings.join(" "), /ECONNREFUSED/);

    const pf2eOnly = await mcp.callTool({ name: "search_shop_catalog", arguments: { q: "rope", source: "pf2e" } });
    assert.equal(pf2eOnly.isError, true);
    assert.equal((pf2eOnly.structuredContent as { retryable: boolean; code: string }).retryable, true);
    assert.equal((pf2eOnly.structuredContent as { code: string }).code, "UPSTREAM_UNAVAILABLE");
    assert.match(String((pf2eOnly.content as { text: string }[])[0].text), /fetch failed/);
  } finally {
    failEquipment = false;
    await close();
  }
});

test("shop generation keeps Wanderer's Guide stock when the PF2E catalog is down", async () => {
  nodes.length = 0;
  resetShopCatalogCache();
  failEquipment = true;
  const { mcp, close } = await clientFor(["read", "write"]);
  try {
    const created = await mcp.callTool({
      name: "create_shop",
      arguments: { name: "Mixed", generate: true, sources: ["wanderers-guide", "pf2e"], books: [1], size: 1 },
    });
    assert.equal(created.isError, undefined);
    const body = created.structuredContent as { shop: { draft: { stock: { source: string }[] } }; warnings: string[] };
    assert.equal(body.shop.draft.stock[0].source, "wanderers-guide");
    assert.match(body.warnings.join(" "), /127\.0\.0\.1:3333/);

    const pf2eOnly = await mcp.callTool({
      name: "create_shop",
      arguments: { name: "AoN", generate: true, sources: ["pf2e"], size: 1 },
    });
    assert.equal(pf2eOnly.isError, true);
    assert.match(String((pf2eOnly.content as { text: string }[])[0].text), /PF2E equipment API at http:\/\/127\.0\.0\.1:3333/);
  } finally {
    failEquipment = false;
    await close();
  }
});

test("read-only tokens cannot create shops", async () => {
  const { mcp, close } = await clientFor(["read"]);
  try {
    const denied = await mcp.callTool({ name: "create_shop", arguments: { name: "Nope" } });
    assert.equal(denied.isError, true);
    assert.match(String((denied.content as { text: string }[])[0].text), /missing scope write/);
  } finally {
    await close();
  }
});

test("HTTP POST /api/shops matches create_shop draft shape", async () => {
  nodes.length = 0;
  resetShopCatalogCache();
  process.env.TACTICS_MCP_TOKEN_FILE = join(mkdtempSync(join(tmpdir(), "shop-http-")), "tokens.json");
  resetTokens();
  const minted = mintToken({ userId: "user-1", scopes: ["read", "write"] });
  const previousPort = process.env.TACTICS_MCP_PORT;
  process.env.TACTICS_MCP_PORT = "0";
  const httpServer = startTacticsHttp();
  await new Promise<void>((resolve) => httpServer.once("listening", () => resolve()));
  try {
    const { port } = httpServer.address() as AddressInfo;
    const response = await fetch(`http://127.0.0.1:${port}/api/shops`, {
      method: "POST",
      headers: { authorization: `Bearer ${minted.token}`, "content-type": "application/json" },
      body: JSON.stringify({ name: "HTTP Shop", generate: true, sources: ["wanderers-guide"], books: [1], size: 1 }),
    });
    assert.equal(response.status, 201);
    const body = await response.json() as { shop: { draft: { stock: { source: string }[] } } };
    assert.equal(body.shop.draft.stock[0].source, "wanderers-guide");
  } finally {
    httpServer.close();
    if (previousPort === undefined) delete process.env.TACTICS_MCP_PORT;
    else process.env.TACTICS_MCP_PORT = previousPort;
  }
});


test("PF2E full-catalog deadline also aborts stalled subsequent pages", async (t) => {
  const originalTimeout = AbortSignal.timeout.bind(AbortSignal);
  t.mock.method(AbortSignal, "timeout", (ms: number) => {
    assert.equal(ms, 8000);
    return originalTimeout(25);
  });
  const signals: AbortSignal[] = [];
  setCharacterFetch(async (input, init) => {
    const signal = init?.signal;
    assert.ok(signal);
    signals.push(signal);
    const offset = new URL(String(input)).searchParams.get("offset");
    if (offset === "0") return jsonResponse({ rows: [{}], total: 2, limit: 1, offset: 0 });
    return new Promise<Response>((_resolve, reject) => {
      if (signal.aborted) reject(signal.reason);
      else signal.addEventListener("abort", () => reject(signal.reason), { once: true });
    });
  });
  // AbortSignal.timeout uses an unref'ed timer. Keep this short fixture alive.
  const keepAlive = setTimeout(() => {}, 1000);
  try {
    const result = await fetchPf2eCatalog();
    assert.equal(result.ok, false);
    if (!result.ok) {
      assert.equal(result.code, "UPSTREAM_UNAVAILABLE");
      assert.equal(result.retryable, true);
      assert.match(result.message, /timed out after 8s/);
    }
    assert.equal(signals.length, 2);
    assert.equal(signals[0], signals[1], "the entire catalog shares a single deadline");
  } finally { clearTimeout(keepAlive); installFetch(); }
});
