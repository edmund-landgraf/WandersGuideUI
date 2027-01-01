import type { IncomingMessage, ServerResponse } from "node:http";
import {
  chooseShopFormat,
  invalidFormatBody,
  renderShopFormat,
  SHOP_CONTENT_TYPES,
  type ShopFormat,
} from "./shop-formats.js";
import { searchFoundryShopItems, foundryShopLookupStatus } from "./foundry-shop-lookup.js";

import {
  addShopItem,
  createShop,
  createShopFolder,
  deleteShop,
  getPublishedShop,
  getShop,
  listShops,
  publishShop,
  removeShopItem,
  searchShopCatalog,
  setShopStock,
  unpublishShop,
  updateShop,
  updateShopItem,
  type ShopResult,
  type ShopSource,
} from "./shops.js";

type ReplyFormat = { format: ShopFormat };

function send(res: ServerResponse, status: number, body: unknown, choice: ReplyFormat = { format: "json" }) {
  const payload = choice.format === "json" ? JSON.stringify(body) : renderShopFormat(choice.format, body);
  res.writeHead(status, {
    "Content-Type": SHOP_CONTENT_TYPES[choice.format],
    "Content-Length": Buffer.byteLength(payload),
    "Vary": "Accept",
    "X-Content-Type-Options": "nosniff",
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Headers": "authorization, content-type, mcp-session-id, mcp-protocol-version",
    "Access-Control-Allow-Methods": "GET, POST, PATCH, DELETE, OPTIONS",
  });
  res.end(payload);
}

function statusOf(code: string) {
  if (code === "AUTH_REQUIRED") return 401;
  if (code === "NOT_FOUND") return 404;
  if (code === "VALIDATION_ERROR") return 400;
  return 500;
}

function reply(res: ServerResponse, result: ShopResult<unknown>, success = 200, choice: ReplyFormat = { format: "json" }) {
  if (!result.ok) {
    // Errors stay JSON in every format so existing error handling keeps working.
    send(res, statusOf(result.code), { error: result.message, code: result.code });
    return;
  }
  send(res, success, result.data, choice);
}

function need(scopes: string[], scope: "read" | "write", res: ServerResponse) {
  if (scopes.includes(scope)) return true;
  send(res, 401, { error: `MCP token missing scope ${scope}.`, code: "AUTH_REQUIRED" });
  return false;
}

export function isShopApiPath(path: string) {
  return path === "/api/shops" || path.startsWith("/api/shops/");
}

export async function handleShopApi(
  req: IncomingMessage,
  res: ServerResponse,
  path: string,
  userId: string,
  scopes: string[],
  body: Record<string, unknown> | undefined,
) {
  const parts = path.split("/").filter(Boolean);
  const method = req.method ?? "GET";
  const query = new URL(req.url ?? "/", "http://127.0.0.1").searchParams;
  const chosen = chooseShopFormat({
    queryFormat: query.get("format"),
    bodyFormat: body && typeof body === "object" ? body.format : undefined,
    accept: req.headers.accept,
  });
  if (!chosen.ok) {
    send(res, 400, invalidFormatBody(chosen.value));
    return;
  }
  const fmt: ReplyFormat = { format: chosen.format };
  const answer = (result: ShopResult<unknown>, success = 200) => reply(res, result, success, fmt);

  if (method === "GET" && path === "/api/shops") {
    if (!need(scopes, "read", res)) return;
    answer(await listShops(userId));
    return;
  }
  if (method === "GET" && path === "/api/shops/catalog") {
    if (!need(scopes, "read", res)) return;
    const source = query.get("source");
    const catalogSource = source === "wanderers-guide" || source === "pf2e" || source === "foundry" ? source : "both";
    answer(await searchShopCatalog(userId, query.get("q") ?? "", catalogSource));
    return;
  }
  if (method === "GET" && path === "/api/shops/foundry-lookup") {
    if (!need(scopes, "read", res)) return;
    const formulas = query.get("formulas") === "true";
    answer({ ok: true, data: { ...foundryShopLookupStatus(), ...searchFoundryShopItems(query.get("q") ?? "", Number(query.get("limit") ?? 50), formulas) } });
    return;
  }
  if (method === "GET" && parts[0] === "api" && parts[1] === "shops" && parts[2] === "public" && parts[3]) {
    if (!need(scopes, "read", res)) return;
    answer(await getPublishedShop(userId, parts[3]));
    return;
  }
  if (method === "POST" && path === "/api/shops") {
    if (!need(scopes, "write", res)) return;
    const name = typeof body?.name === "string" ? body.name : "";
    // body.markup is percent points (25 = +25%), not a fraction.
    answer(await createShop(userId, { ...body, name } as Parameters<typeof createShop>[1]), 201);
    return;
  }
  if (method === "POST" && path === "/api/shops/folders") {
    if (!need(scopes, "write", res)) return;
    answer(await createShopFolder(userId, typeof body?.name === "string" ? body.name : ""), 201);
    return;
  }
  if (parts[0] !== "api" || parts[1] !== "shops" || !parts[2]) {
    send(res, 404, { error: "Not found" });
    return;
  }
  const shopId = parts[2];
  if (method === "GET" && parts.length === 3) {
    if (!need(scopes, "read", res)) return;
    answer(await getShop(userId, shopId));
    return;
  }
  if (method === "PATCH" && parts.length === 3) {
    if (!need(scopes, "write", res)) return;
    const parentId = body && Object.prototype.hasOwnProperty.call(body, "parentId")
      ? (body.parentId as string | null)
      : body && Object.prototype.hasOwnProperty.call(body, "parent")
        ? (body.parent as string | null)
        : undefined;
    // body.markup is percent points (25 = +25%). Changing it reprices catalog-priced stock.
    answer(await updateShop(userId, shopId, { ...(body ?? {}), parentId }));
    return;
  }
  if (method === "DELETE" && parts.length === 3) {
    if (!need(scopes, "write", res)) return;
    answer(await deleteShop(userId, shopId));
    return;
  }
  if (method === "POST" && parts[3] === "stock") {
    if (!need(scopes, "write", res)) return;
    answer(await setShopStock(userId, shopId, body ?? {}));
    return;
  }
  if (method === "POST" && parts[3] === "items") {
    if (!need(scopes, "write", res)) return;
    answer(await addShopItem(userId, shopId, {
      source: body?.source as ShopSource,
      itemId: Number(body?.itemId ?? body?.id),
      quantity: body?.quantity as number | undefined,
      price: body?.price as string | undefined,
      formula: body?.formula as boolean | undefined,
      items: Array.isArray(body?.items) ? body.items as Parameters<typeof addShopItem>[2]["items"] : undefined,
    }), 201);
    return;
  }
  if (parts[3] === "items" && parts[4]) {
    const key = decodeURIComponent(parts.slice(4).join("/"));
    if (method === "PATCH") {
      if (!need(scopes, "write", res)) return;
      answer(await updateShopItem(userId, shopId, key, { quantity: body?.quantity as number | undefined, price: body?.price as string | undefined }));
      return;
    }
    if (method === "DELETE") {
      if (!need(scopes, "write", res)) return;
      answer(await removeShopItem(userId, shopId, key));
      return;
    }
  }
  if (parts[3] === "publish" && method === "POST") {
    if (!need(scopes, "write", res)) return;
    answer(await publishShop(userId, shopId));
    return;
  }
  if (parts[3] === "publish" && method === "DELETE") {
    if (!need(scopes, "write", res)) return;
    answer(await unpublishShop(userId, shopId));
    return;
  }
  send(res, 404, { error: "Not found" });
}
