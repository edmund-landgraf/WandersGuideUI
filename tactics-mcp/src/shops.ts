import { randomBytes } from "node:crypto";
import { allFoundryShopEquipment, foundryLevelDisagrees, searchFoundryShopItems } from "./foundry-shop-lookup.js";

import { characterFetch, characterToken, functionsBaseUrl, invokeFunction } from "./character-client.js";
import { publicAssetOrigin } from "./public-art-url.js";
import {
  asShopLine,
  catalogIdOf,
  catalogSourceOf,
  formatShopOffer,
  formatShopPrice,
  isShopFormula,
  lineKey,
  PF2E_SHOP_SOURCE,
  shopCeiling,
  shopLineQuantity,
  SETTLEMENT_LEVELS,
  SHOP_PRESETS,
  stockShop,
  STOCK_COUNT,
  traitLabels,
  type CatalogItem,
  type CatalogTrait,
  type SettlementId,
  type ShopPresetId,
  type ShopRarity,
  type ShopStockItem,
} from "./shops-generate.js";

export const SHOP_CONTENT_KIND = "shop";
export type ShopSource = "wanderers-guide" | "pf2e" | "foundry";
export type ShopPageStyle = "default" | "homebrew-v3" | "wgu";
export type SyndicatedKind = "folder" | "entry";

export type ShopStockRow = {
  id: number;
  name: string;
  level: number;
  rarity: string;
  group: string;
  price: string;
  quantity?: number;
  bulk: string;
  traits: string[];
  description: string;
  source?: ShopSource | null;
  aon?: string;
  /** Original WGUI content source, retained so importers can enforce their ruleset. */
  contentSourceId?: number;
};

export type ShopDraft = {
  preset: ShopPresetId;
  settlement: SettlementId;
  markup: number;
  style?: ShopPageStyle;
  description?: string;
  stock: ShopStockRow[];
  sources?: ShopSource[];
  books?: number[];
  rarities?: ShopRarity[];
  size?: number;
  campaignId?: number | null;
};

export type ShopNode = {
  id: string;
  user_id: string;
  content_kind: string;
  kind: SyndicatedKind;
  name: string;
  parent_id: string | null;
  draft: ShopDraft | null;
  published: boolean;
  public_token: string | null;
  snapshot: ShopDraft | null;
  published_at: string | null;
};

export type ShopOk<T> = { ok: true; data: T };
export type ShopErr = { ok: false; code: string; message: string; retryable?: boolean };
export type ShopResult<T> = ShopOk<T> | ShopErr;

type Pf2eEquipmentRow = {
  EquipmentId: number;
  AonUrl?: string | null;
  Name: string;
  Level: number;
  Rarity: string | null;
  Traits: string | null;
  ItemCategory: string | null;
  ItemSubcategory: string | null;
  SourceBook: string | null;
  Summary: string | null;
  PriceCp: number | null;
  BulkText: string | null;
  WeaponGroup: string | null;
  WeaponCategory: string | null;
  WeaponType: string | null;
  ArmorCategory: string | null;
  ArmorGroupText: string | null;
  Hands: string | null;
  AmmunitionText: string | null;
};

function env(name: string) {
  return process.env[name]?.trim() ?? "";
}

function restBase() {
  return functionsBaseUrl();
}

function err(code: string, message: string, retryable = false): ShopErr {
  return { ok: false, code, message, ...(retryable ? { retryable: true } : {}) };
}

function ok<T>(data: T): ShopOk<T> {
  return { ok: true, data };
}

function mintPublicToken() {
  return randomBytes(16).toString("base64url");
}

function isPreset(value: unknown): value is ShopPresetId {
  return typeof value === "string" && SHOP_PRESETS.some((row) => row.id === value);
}

function isSettlement(value: unknown): value is SettlementId {
  return typeof value === "string" && SETTLEMENT_LEVELS.some((row) => row.id === value);
}

function asSources(value: unknown): ShopSource[] {
  if (!Array.isArray(value) || value.length === 0) return ["wanderers-guide", "pf2e"];
  const next = value.filter((row): row is ShopSource => row === "wanderers-guide" || row === "pf2e" || row === "foundry");
  return next.length ? [...new Set(next)] : ["wanderers-guide", "pf2e"];
}

function asRarities(value: unknown): ShopRarity[] | undefined {
  if (!Array.isArray(value) || value.length === 0) return undefined;
  const next = value.filter((row): row is ShopRarity => row === "COMMON" || row === "UNCOMMON" || row === "RARE" || row === "UNIQUE");
  return next.length ? next : undefined;
}

function asSize(value: unknown, fallback = STOCK_COUNT) {
  const n = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(1, Math.min(500, Math.round(n)));
}

function pf2eApi() {
  // PM2 does not set NODE_ENV=production. Without PF2E_SHOP_API the old default
  // was 127.0.0.1:3333, so every catalog fetch threw "fetch failed".
  return (env("PF2E_SHOP_API") || "https://pf2.unwhelm.online").replace(/\/$/, "");
}

function hashId(value: string, offset: number) {
  let hash = 0;
  for (const char of value) hash = (hash * 31 + char.charCodeAt(0)) | 0;
  return offset - Math.max(1, Math.abs(hash));
}

function normalize(value: string | null | undefined) {
  return (value ?? "").trim().toLowerCase();
}

function priceFromCp(priceCp: number | null) {
  if (priceCp == null) return null;
  let remaining = Math.max(0, Math.round(priceCp));
  const pp = Math.floor(remaining / 1000);
  remaining %= 1000;
  const gp = Math.floor(remaining / 100);
  remaining %= 100;
  const sp = Math.floor(remaining / 10);
  const cp = remaining % 10;
  return { pp, gp, sp, cp };
}

function pf2eGroup(row: Pf2eEquipmentRow) {
  const category = normalize(row.ItemCategory);
  const type = normalize(row.WeaponType);
  if (category.includes("rune")) return "RUNE";
  if (category.includes("armor") || row.ArmorCategory) return "ARMOR";
  if (category.includes("shield")) return "SHIELD";
  if (category.includes("weapon") || row.WeaponCategory || type.includes("weapon")) return "WEAPON";
  if (category.includes("material")) return "MATERIAL";
  return "GENERAL";
}

function parseTraitNames(value: string | null | undefined) {
  return (value ?? "").split(",").map((name) => name.trim()).filter(Boolean);
}

function summaryIsCutOff(text: string) {
  return /(?:\u2026|\.{3})\s*$/.test((text ?? "").trim());
}

const pf2eEquipmentText = new Map<number, Promise<string>>();

async function fetchPf2eEquipmentText(equipmentId: number) {
  const cached = pf2eEquipmentText.get(equipmentId);
  if (cached) return cached;
  const pending = characterFetch(`${pf2eApi()}/api/equipment/${equipmentId}`, { signal: AbortSignal.timeout(8000) }).then(async (response) => {
    if (!response.ok) return "";
    const row = (await response.json()) as { RawText?: string | null; RawMD?: string | null; Summary?: string | null };
    return (row.RawText || row.RawMD || row.Summary || "").trim();
  }).catch(() => "");
  pf2eEquipmentText.set(equipmentId, pending);
  return pending;
}

async function hydratePf2eStock(stock: ShopStockRow[]) {
  return Promise.all(stock.map(async (row) => {
    if (row.source !== "pf2e" || !summaryIsCutOff(row.description)) return row;
    const full = await fetchPf2eEquipmentText(row.id);
    return full ? { ...row, description: full } : row;
  }));
}

async function hydrateShopDraft(draft: ShopDraft): Promise<ShopDraft> {
  const stock = await hydratePf2eStock(draft.stock ?? []);
  return stock.every((row, index) => row === draft.stock[index]) ? draft : { ...draft, stock };
}

/** List rows ship a truncated `Summary`. Hydrate via `hydratePf2eCatalogItems` / `hydratePf2eStock` before display or publish. */
function mapPf2eRow(row: Pf2eEquipmentRow): CatalogItem {
  const names = parseTraitNames(row.Traits);
  return {
    id: row.EquipmentId,
    name: row.Name,
    price: priceFromCp(row.PriceCp),
    bulk: row.BulkText,
    level: row.Level,
    rarity: normalize(row.Rarity).toUpperCase(),
    traits: names.map((name) => hashId(name, -100000)),
    description: row.Summary ?? "",
    group: pf2eGroup(row),
    usage: [row.ItemSubcategory, row.AmmunitionText].filter(Boolean).join(" "),
    meta_data: {
      category: normalize(row.ItemCategory),
      group: normalize(row.WeaponGroup || row.ArmorGroupText),
      pf2e_traits: row.Traits ?? "",
      shop_source: PF2E_SHOP_SOURCE,
      aon_url: row.AonUrl?.trim() || undefined,
      unselectable: false,
    },
    content_source_id: hashId(row.SourceBook ?? "PF2E", 0),
  };
}

function pf2eTraits(items: CatalogItem[]): CatalogTrait[] {
  const names = new Map<number, string>();
  for (const item of items) {
    for (const id of item.traits ?? []) {
      const name = parseTraitNames(item.meta_data?.pf2e_traits).find((trait) => hashId(trait, -100000) === id);
      if (name) names.set(id, name);
    }
  }
  return [...names].map(([id, name]) => ({ id, name }));
}

async function rest(userId: string, method: string, path: string, body?: unknown): Promise<ShopResult<unknown>> {
  const token = characterToken(userId);
  if (!token) return err("AUTH_REQUIRED", "Shop calls need WG_ACCESS_TOKEN or JWT_SECRET on the MCP server.");
  const anon = env("SUPABASE_ANON_KEY") || token;
  const headers: Record<string, string> = {
    apikey: anon,
    Authorization: `Bearer ${token}`,
    Accept: "application/json",
    Prefer: "return=representation",
  };
  if (body !== undefined) headers["content-type"] = "application/json";
  let response: Response;
  try {
    response = await characterFetch(`${restBase()}/rest/v1/${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch (error) {
    return err("INTERNAL_ERROR", error instanceof Error ? error.message : "Shop request failed.");
  }
  const text = await response.text();
  let payload: unknown = null;
  if (text) {
    try {
      payload = JSON.parse(text) as unknown;
    } catch {
      payload = text;
    }
  }
  if (!response.ok) {
    const message = typeof payload === "object" && payload && "message" in payload ? String((payload as { message: unknown }).message) : `Shop ${method} failed (${response.status}).`;
    return err(response.status === 404 ? "NOT_FOUND" : "FUNCTION_ERROR", message);
  }
  return ok(payload);
}

function asNodes(payload: unknown): ShopNode[] {
  if (!Array.isArray(payload)) return [];
  return payload as ShopNode[];
}

function asNode(payload: unknown): ShopNode | null {
  const rows = asNodes(payload);
  return rows[0] ?? (payload && typeof payload === "object" && !Array.isArray(payload) ? payload as ShopNode : null);
}

function assertParent(nodes: ShopNode[], next: { kind: SyndicatedKind; parent_id: string | null }) {
  if (next.kind === "folder") {
    if (next.parent_id) throw new Error("Folders stay at the root.");
    return;
  }
  if (!next.parent_id) return;
  const parent = nodes.find((row) => row.id === next.parent_id);
  if (!parent || parent.kind !== "folder" || parent.parent_id) throw new Error("An entry can only sit in a root folder.");
}

async function listNodes(userId: string): Promise<ShopResult<ShopNode[]>> {
  const found = await rest(userId, "GET", `syndicated_nodes?content_kind=eq.${SHOP_CONTENT_KIND}&user_id=eq.${userId}&order=name`);
  if (!found.ok) return found;
  return ok(asNodes(found.data));
}

async function getNode(userId: string, id: string): Promise<ShopResult<ShopNode>> {
  const found = await rest(userId, "GET", `syndicated_nodes?id=eq.${id}&content_kind=eq.${SHOP_CONTENT_KIND}&user_id=eq.${userId}`);
  if (!found.ok) return found;
  const node = asNode(found.data);
  if (!node) return err("NOT_FOUND", "Shop not found.");
  return ok(node);
}

function stripDescriptions(draft: ShopDraft | null) {
  if (!draft) return null;
  return {
    ...draft,
    stock: (draft.stock ?? []).map((row) => ({ ...row, description: "" })),
  };
}

/** Only a direct Archives item URL is valid for the shop's AoN link. */
function directShopAonUrl(item: CatalogItem): string | undefined {
  const meta = item.meta_data as { aon_url?: string; source?: { url?: string } } | null | undefined;
  for (const raw of [meta?.aon_url, meta?.source?.url]) {
    if (!raw) continue;
    try {
      const url = new URL(raw);
      if (url.protocol !== "https:" || url.username || url.password) continue;
      if (url.hostname === "2e.aonprd.com"
        && /^\/(?:Equipment|Weapons|Armor|Shields)\.aspx$/i.test(url.pathname)
        && /^\d+$/.test(url.searchParams.get("ID") ?? "")) return url.href;
      if (url.hostname === "2e.aonsrd.com"
        && /^\/(?:treasure|equipment\/[a-z-]+)\/\d+-[a-z0-9-]+\/?$/i.test(url.pathname)) return url.href;
    } catch {
      // No link is preferable to a fabricated search URL.
    }
  }
  return undefined;
}

function toStockRow(item: ShopStockItem, traits: CatalogTrait[], markup: number): ShopStockRow {
  return {
    id: catalogIdOf(item),
    name: item.name,
    level: item.level,
    rarity: item.rarity,
    group: isShopFormula(item) ? "FORMULA" : item.group,
    price: formatShopOffer(item, markup),
    quantity: shopLineQuantity(item),
    bulk: item.bulk ? String(item.bulk) : "",
    traits: traitLabels(item, traits),
    description: (item.description ?? "").trim(),
    source: catalogSourceOf(item),
    aon: directShopAonUrl(item),
    contentSourceId: item.content_source_id,
  };
}

const CATALOG_TTL_MS = 5 * 60 * 1000;
const REF_CONCURRENCY = 4;
const REF_LOOKUP_BATCH_SIZE = 20;
const catalogCache = new Map<string, { at: number; data: { items: CatalogItem[]; traits: CatalogTrait[] } }>();
const catalogInflight = new Map<string, Promise<ShopResult<{ items: CatalogItem[]; traits: CatalogTrait[] }>>>();

export function resetShopCatalogCache() {
  catalogCache.clear();
  catalogInflight.clear();
  pf2eEquipmentText.clear();
}

function asCatalogItems(data: unknown): CatalogItem[] {
  const rows = Array.isArray(data) ? data : data && typeof data === "object" ? [data] : [];
  return rows.filter((row): row is CatalogItem => !!row && typeof row === "object" && typeof (row as CatalogItem).id === "number");
}

function asCatalogTraits(data: unknown): CatalogTrait[] {
  const rows = Array.isArray(data) ? data : data && typeof data === "object" ? [data] : [];
  return rows.filter((row): row is CatalogTrait => !!row && typeof row === "object" && typeof (row as CatalogTrait).id === "number");
}

function isRetryableRead(result: { retryable?: boolean; message: string }) {
  return result.retryable === true || /fetch failed/i.test(result.message);
}

async function invokeBook(userId: string, name: string, bookId: number, id?: number | number[]) {
  const body = { content_sources: [bookId], ...(id === undefined ? {} : { id }) };
  let result = await invokeFunction(userId, name, body);
  if (!result.ok && isRetryableRead(result)) result = await invokeFunction(userId, name, body);
  if (!result.ok) return err(result.code, `${name} failed for book ${bookId}: ${result.message}`, isRetryableRead(result));
  return result;
}

export function defaultWguiShopContentSourceIds(rows: Array<{ id?: unknown; group?: unknown; name?: unknown }>): number[] {
  return rows
    .filter((row) => !/starfinder/i.test(`${String(row.group ?? "")} ${String(row.name ?? "")}`))
    .map((row) => Number(row.id))
    .filter((id) => Number.isFinite(id));
}

async function sourceIdsFor(userId: string, books?: number[]): Promise<ShopResult<number[]>> {
  if (books?.length) return ok(books);
  const sources = await invokeFunction(userId, "find-content-source", {});
  if (!sources.ok) return err(sources.code, sources.message);
  const rows = Array.isArray(sources.data) ? sources.data : [];
  return ok(defaultWguiShopContentSourceIds(rows as Array<{ id?: unknown; group?: unknown; name?: unknown }>));
}

async function fetchWgCatalog(userId: string, books?: number[]): Promise<ShopResult<{ items: CatalogItem[]; traits: CatalogTrait[] }>> {
  const sourceIds = await sourceIdsFor(userId, books);
  if (!sourceIds.ok) return sourceIds;
  const key = `${userId}:${[...sourceIds.data].sort((a, b) => a - b).join(",")}`;
  const cached = catalogCache.get(key);
  if (cached && Date.now() - cached.at < CATALOG_TTL_MS) return ok(cached.data);
  const inflight = catalogInflight.get(key);
  if (inflight) return inflight;
  const load = (async () => {
    const items: CatalogItem[] = [];
    const traits: CatalogTrait[] = [];
    for (const bookId of sourceIds.data) {
      const itemPage = await invokeBook(userId, "find-item", bookId);
      if (!itemPage.ok) return itemPage;
      const traitPage = await invokeBook(userId, "find-trait", bookId);
      if (!traitPage.ok) return traitPage;
      items.push(...asCatalogItems(itemPage.data));
      traits.push(...asCatalogTraits(traitPage.data));
    }
    const data = { items, traits };
    catalogCache.set(key, { at: Date.now(), data });
    return ok(data);
  })();
  catalogInflight.set(key, load);
  try {
    return await load;
  } finally {
    catalogInflight.delete(key);
  }
}

const PF2E_CATALOG_TIMEOUT_MS = 8000;

export async function fetchPf2eCatalog(): Promise<ShopResult<{ items: CatalogItem[]; traits: CatalogTrait[] }>> {
  const signal = AbortSignal.timeout(PF2E_CATALOG_TIMEOUT_MS);
  try {
    const first = await characterFetch(`${pf2eApi()}/api/equipment?limit=500&offset=0`, { signal });
    if (!first.ok) return err("UPSTREAM_UNAVAILABLE", `PF2E equipment API at ${pf2eApi()} returned ${first.status}`, first.status >= 500);
    const firstPage = (await first.json()) as { rows: Pf2eEquipmentRow[]; total: number; limit: number };
    const pageCount = Math.ceil(firstPage.total / firstPage.limit);
    const pages = await Promise.all(
      Array.from({ length: Math.max(0, pageCount - 1) }, (_, index) => {
        const offset = (index + 1) * firstPage.limit;
        return characterFetch(`${pf2eApi()}/api/equipment?limit=${firstPage.limit}&offset=${offset}`, { signal }).then(async (response) => {
          if (!response.ok) throw new Error(`PF2E equipment API returned ${response.status}`);
          return (await response.json()) as { rows: Pf2eEquipmentRow[] };
        });
      }),
    );
    const items = [...firstPage.rows, ...pages.flatMap((page) => page.rows)].map(mapPf2eRow);
    return ok({ items, traits: pf2eTraits(items) });
  } catch (error) {
    return upstreamFailure("PF2E equipment API", error);
  }
}

function upstreamFailure(label: string, error: unknown): ShopErr {
  const timedOut = error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError");
  const message = timedOut ? `timed out after ${PF2E_CATALOG_TIMEOUT_MS / 1000}s` : error instanceof Error ? error.message : "request failed";
  const cause = !timedOut && error instanceof Error && error.cause instanceof Error ? error.cause.message : "";
  const detail = cause && cause !== message ? `${message} (${cause})` : message;
  return err("UPSTREAM_UNAVAILABLE", `${label} at ${pf2eApi()}: ${detail}`, true);
}

const UNPRICED_CATALOG_NOTE =
  "No catalog price on this base row; pick a priced leveled variant (for example Healing Potion (Minor)) instead.";

function catalogHit(item: CatalogItem) {
  const price = formatShopPrice(item.price, 0);
  const priced = price !== "—";
  return {
    id: catalogIdOf(item),
    name: item.name,
    level: item.level,
    rarity: item.rarity,
    group: item.group,
    source: catalogSourceOf(item),
    price,
    priced,
    description: item.description ?? "",
    ...(priced ? {} : { note: UNPRICED_CATALOG_NOTE }),
  };
}

async function hydratePf2eCatalogItems(items: CatalogItem[]): Promise<CatalogItem[]> {
  return Promise.all(items.map(async (item) => {
    if (catalogSourceOf(item) !== "pf2e" || !summaryIsCutOff(item.description ?? "")) return item;
    const full = await fetchPf2eEquipmentText(catalogIdOf(item));
    return full ? { ...item, description: full } : item;
  }));
}

async function searchPf2e(query: string): Promise<ShopResult<ReturnType<typeof catalogHit>[]>> {
  const params = new URLSearchParams({ limit: "40", offset: "0" });
  if (query.trim()) params.set("name", query.trim());
  try {
    const response = await characterFetch(`${pf2eApi()}/api/equipment?${params}`, { signal: AbortSignal.timeout(8000) });
    if (!response.ok) return err("UPSTREAM_UNAVAILABLE", `PF2E equipment API returned ${response.status}`, response.status >= 500);
    const page = (await response.json()) as { rows?: Pf2eEquipmentRow[] };
    const items = await hydratePf2eCatalogItems((page.rows ?? []).map(mapPf2eRow));
    return ok(items.map(catalogHit));
  } catch (error) {
    return upstreamFailure("PF2E equipment search", error);
  }
}

async function searchWg(userId: string, query: string): Promise<ShopResult<ReturnType<typeof catalogHit>[]>> {
  const body: Record<string, unknown> = {};
  if (query.trim()) body.name = query.trim();
  const result = await invokeFunction(userId, "find-item", body);
  if (!result.ok && isRetryableRead(result)) {
    const again = await invokeFunction(userId, "find-item", body);
    if (!again.ok) return err(again.code, `find-item failed: ${again.message}`, isRetryableRead(again));
    return ok(asCatalogItems(again.data).map(catalogHit));
  }
  if (!result.ok) return err(result.code, `find-item failed: ${result.message}`, isRetryableRead(result));
  return ok(asCatalogItems(result.data).map(catalogHit));
}

async function loadCatalog(userId: string, sources: ShopSource[], books?: number[]) {
  const items: CatalogItem[] = [];
  const traits: CatalogTrait[] = [];
  if (sources.includes("wanderers-guide") || sources.includes("foundry")) {
    const wg = await fetchWgCatalog(userId, books);
    if (!wg.ok) return wg;
    if (sources.includes("foundry")) {
      const byId = new Map(allFoundryShopEquipment().filter((row) => row.wgId != null).map((row) => [row.wgId as number, row]));
      items.push(...wg.data.items.filter((item) => {
        const row = byId.get(item.id);
        return Boolean(row) && !foundryLevelDisagrees(item.level, row?.level);
      }));
    }
    if (sources.includes("wanderers-guide")) items.push(...wg.data.items);
    traits.push(...wg.data.traits);
  }
  let pf2eWarning: string | undefined;
  if (sources.includes("pf2e")) {
    const pf2e = await fetchPf2eCatalog();
    if (!pf2e.ok) {
      if (!items.length) return pf2e;
      pf2eWarning = pf2e.message;
    } else {
      items.push(...pf2e.data.items);
      traits.push(...pf2e.data.traits);
    }
  }
  return ok({ items, traits, ...(pf2eWarning ? { warning: pf2eWarning } : {}) });
}

function findCatalogItem(items: CatalogItem[], source: ShopSource, id: number) {
  return items.find((item) => catalogSourceOf(item) === source && catalogIdOf(item) === id);
}

/** Owner page (`/shops?id=`) and, when published, the share page (`/shops/s/{token}`). */
export function shopLinks(node: { id: string; published?: boolean; public_token?: string | null }) {
  const origin = publicAssetOrigin();
  const shopUrl = `${origin}/shops?id=${encodeURIComponent(node.id)}`;
  const publicUrl = node.published && node.public_token
    ? `${origin}/shops/s/${encodeURIComponent(node.public_token)}`
    : null;
  return { shopUrl, publicUrl };
}

export function summarizeNode(node: ShopNode) {
  const draft = node.draft;
  return {
    id: node.id,
    kind: node.kind,
    name: node.name,
    parentId: node.parent_id,
    published: node.published,
    publicToken: node.public_token,
    campaignId: draft?.campaignId ?? null,
    size: draft?.size ?? draft?.stock?.length ?? 0,
    settlement: draft?.settlement ?? null,
    preset: draft?.preset ?? null,
    stockCount: draft?.stock?.length ?? 0,
    draft: node.kind === "entry" ? stripDescriptions(draft) : null,
    ...shopLinks(node),
  };
}

export async function listShops(userId: string) {
  const listed = await listNodes(userId);
  if (!listed.ok) return listed;
  return ok({ shops: listed.data.map(summarizeNode) });
}

export async function getShop(userId: string, id: string) {
  const node = await getNode(userId, id);
  if (!node.ok) return node;
  return ok({
    shop: node.data,
    stockKeys: (node.data.draft?.stock ?? []).map((row) => lineKey(row.source, row.id, row.group === "FORMULA")),
    ...shopLinks(node.data),
  });
}

export async function getPublishedShop(userId: string, token: string) {
  const found = await rest(
    userId,
    "GET",
    `syndicated_public?content_kind=eq.${SHOP_CONTENT_KIND}&public_token=eq.${encodeURIComponent(token)}&select=name,snapshot,published_at,content_kind`,
  );
  if (!found.ok) return found;
  const row = asNode(found.data) as unknown as { name?: string; snapshot?: ShopDraft; published_at?: string | null } | null;
  const payload = Array.isArray(found.data) ? (found.data[0] as typeof row) : row;
  if (!payload?.snapshot) return err("NOT_FOUND", "Published shop not found.");
  const snapshot = await hydrateShopDraft(payload.snapshot);
  const folderLookup = await rest(
    userId,
    "GET",
    `syndicated_public_folder_entries?content_kind=eq.${SHOP_CONTENT_KIND}&public_token=eq.${encodeURIComponent(token)}&select=folder_name`,
  );
  const folderRow = folderLookup.ok && Array.isArray(folderLookup.data)
    ? folderLookup.data[0] as { folder_name?: string | null }
    : null;
  const folder = folderRow?.folder_name?.trim() || null;
  const origin = publicAssetOrigin();
  return ok({
    name: payload.name,
    snapshot,
    publishedAt: payload.published_at ?? null,
    publicUrl: `${origin}/shops/s/${encodeURIComponent(token)}`,
    folder,
  });
}

export async function searchShopCatalog(userId: string, query: string, source: "wanderers-guide" | "pf2e" | "foundry" | "both" = "both") {
  const sources: ShopSource[] = source === "both" ? ["wanderers-guide", "pf2e"] : [source];
  const needle = query.trim().toLowerCase();
  const hits: ReturnType<typeof catalogHit>[] = [];
  const failures: ShopErr[] = [];
  if (sources.includes("wanderers-guide")) {
    const wg = await searchWg(userId, query);
    if (wg.ok) hits.push(...wg.data.filter((item) => !needle || item.name.toLowerCase().includes(needle)));
    else failures.push(wg);
  }
  if (sources.includes("foundry")) {
    const foundry = searchFoundryShopItems(query, 200, false);
    const ids = foundry.items.map((row) => row.wgId).filter((id): id is number => Number.isFinite(id));
    const wg = await fetchWgCatalog(userId);
    if (!wg.ok) return wg;
    const byId = new Map(foundry.items.filter((row) => row.wgId != null).map((row) => [row.wgId as number, row]));
    return ok(wg.data.items.filter((item) => {
      const row = byId.get(item.id);
      return Boolean(row) && !foundryLevelDisagrees(item.level, row?.level);
    }).map(catalogHit));
  }
  if (sources.includes("pf2e")) {
    const pf2e = await searchPf2e(query);
    if (pf2e.ok) hits.push(...pf2e.data.filter((item) => !needle || item.name.toLowerCase().includes(needle)));
    else failures.push(pf2e);
  }
  if (!hits.length && failures.length) {
    return err(failures[0].code, failures.map((failure) => failure.message).join(" "), failures.some((failure) => failure.retryable));
  }
  const warnings = failures.map((failure) => failure.message);
  return ok({ items: hits.slice(0, 40), ...(warnings.length ? { warnings } : {}) });
}

function emptyDraft(input: Partial<ShopDraft> & { preset?: ShopPresetId; settlement?: SettlementId }): ShopDraft {
  return {
    preset: isPreset(input.preset) ? input.preset : "general",
    settlement: isSettlement(input.settlement) ? input.settlement : "village",
    markup: typeof input.markup === "number" ? input.markup : 0,
    style:
      input.style === "homebrew-v3" ? "homebrew-v3" : input.style === "wgu" ? "wgu" : "default",
    description: input.description?.trim() || undefined,
    stock: input.stock ?? [],
    sources: asSources(input.sources),
    books: input.books,
    rarities: asRarities(input.rarities),
    size: asSize(input.size, input.stock?.length || STOCK_COUNT),
    campaignId: input.campaignId ?? null,
  };
}

async function generateStock(userId: string, draft: ShopDraft, avoidIds?: Set<number>): Promise<ShopResult<{ draft: ShopDraft; warning?: string }>> {
  const sources = asSources(draft.sources);
  const catalog = await loadCatalog(userId, sources, draft.books);
  if (!catalog.ok) return catalog;
  const preset = draft.preset;
  const settlement = draft.settlement;
  const level = shopCeiling(settlement);
  const bookSet = draft.books ? new Set(draft.books) : undefined;
  const sourceIds = bookSet && sources.includes("wanderers-guide")
    ? new Set([
      ...catalog.data.items.filter((item) => catalogSourceOf(item) === "pf2e" || bookSet.has(item.content_source_id)).map((item) => item.content_source_id),
    ])
    : undefined;
  const lines = stockShop(
    catalog.data.items,
    catalog.data.traits,
    preset,
    level,
    Math.random,
    sourceIds,
    avoidIds,
    asSize(draft.size),
    draft.rarities ? new Set(draft.rarities) : undefined,
  );
  const stock = await hydratePf2eStock(lines.map((line) => toStockRow(line, catalog.data.traits, draft.markup)));
  return ok({
    draft: { ...draft, size: asSize(draft.size, stock.length), stock },
    ...(catalog.data.warning ? { warning: catalog.data.warning } : {}),
  });
}

export async function createShop(userId: string, input: {
  name: string;
  parentId?: string | null;
  generate?: boolean;
  preset?: ShopPresetId;
  settlement?: SettlementId;
  size?: number;
  sources?: ShopSource[];
  rarities?: ShopRarity[];
  books?: number[];
  markup?: number;
  style?: ShopPageStyle;
  description?: string;
  campaignId?: number | null;
  stock?: ShopStockRow[];
}) {
  const name = input.name.trim();
  if (!name) return err("VALIDATION_ERROR", "Shop name is required.");
  const listed = await listNodes(userId);
  if (!listed.ok) return listed;
  try {
    assertParent(listed.data, { kind: "entry", parent_id: input.parentId ?? null });
  } catch (error) {
    return err("VALIDATION_ERROR", error instanceof Error ? error.message : "Invalid folder.");
  }
  let draft = emptyDraft(input);
  let createWarning: string | undefined;
  if (input.generate !== false && (!input.stock || input.generate)) {
    const generated = await generateStock(userId, draft);
    if (!generated.ok) return generated;
    draft = generated.data.draft;
    createWarning = generated.data.warning;
  } else if (draft.stock.length) {
    draft = await hydrateShopDraft(draft);
  }
  const inserted = await rest(userId, "POST", "syndicated_nodes", {
    user_id: userId,
    content_kind: SHOP_CONTENT_KIND,
    kind: "entry",
    name,
    parent_id: input.parentId ?? null,
    draft,
    published: false,
  });
  if (!inserted.ok) return inserted;
  const node = asNode(inserted.data);
  if (!node) return err("INTERNAL_ERROR", "Shop was not created.");
  return ok({ shop: node, ...(createWarning ? { warnings: [createWarning] } : {}) });
}

/** Create a shop whose complete stock is restricted to active Foundry-linked rows. */
export async function createFoundryShop(userId: string, input: {
  name: string; items: Array<{ wgId: number; quantity?: number; price?: string }>;
  parentId?: string | null; preset?: ShopPresetId; settlement?: SettlementId; markup?: number;
  style?: ShopPageStyle; description?: string; campaignId?: number | null;
}) {
  if (!Array.isArray(input.items) || input.items.length === 0) return err("VALIDATION_ERROR", "At least one Foundry item is required.");
  const refs = new Map(input.items.map((row) => [row.wgId, row]));
  const foundryRows = allFoundryShopEquipment().filter((row) => row.wgId != null && refs.has(row.wgId));
  if (foundryRows.length !== refs.size) return err("VALIDATION_ERROR", "Every item must be an active Foundry-linked equipment item.");
  const catalog = await fetchWgCatalog(userId);
  if (!catalog.ok) return catalog;
  const stock = foundryRows.map((row) => {
    const item = catalog.data.items.find((candidate) => candidate.id === row.wgId);
    if (!item) return null;
    if (foundryLevelDisagrees(item.level, row.level)) return null;
    const ref = refs.get(row.wgId!);
    const line = toStockRow({ ...item, shopKey: `wanderers-guide:${item.id}`, shopQuantity: ref?.quantity ?? 1, packSize: 1 }, catalog.data.traits, input.markup ?? 0);
    return ref?.price ? { ...line, price: ref.price } : line;
  });
  if (stock.some((row) => row === null)) return err("VALIDATION_ERROR", "One or more Foundry items are missing from the catalog or disagree with it on item level.");
  return createShop(userId, { ...input, generate: false, stock: stock as ShopStockRow[] });
}

export async function createShopFolder(userId: string, name: string) {
  const trimmed = name.trim();
  if (!trimmed) return err("VALIDATION_ERROR", "Folder name is required.");
  const inserted = await rest(userId, "POST", "syndicated_nodes", {
    user_id: userId,
    content_kind: SHOP_CONTENT_KIND,
    kind: "folder",
    name: trimmed,
    parent_id: null,
    draft: null,
    published: false,
  });
  if (!inserted.ok) return inserted;
  const node = asNode(inserted.data);
  if (!node) return err("INTERNAL_ERROR", "Folder was not created.");
  return ok({ shop: node });
}

async function saveNode(userId: string, node: ShopNode, patch: Record<string, unknown>) {
  const updated = await rest(userId, "PATCH", `syndicated_nodes?id=eq.${node.id}&user_id=eq.${userId}`, patch);
  if (!updated.ok) return updated;
  const next = asNode(updated.data) ?? { ...node, ...patch } as ShopNode;
  return ok({ shop: next, ...shopLinks(next) });
}

export async function updateShop(userId: string, shopId: string, patch: {
  name?: string;
  description?: string;
  markup?: number;
  style?: ShopPageStyle;
  preset?: ShopPresetId;
  settlement?: SettlementId;
  parentId?: string | null;
  campaignId?: number | null;
  sources?: ShopSource[];
  books?: number[];
  rarities?: ShopRarity[];
  size?: number;
}) {
  const loaded = await getNode(userId, shopId);
  if (!loaded.ok) return loaded;
  const node = loaded.data;
  if (node.kind !== "entry" || !node.draft) return err("VALIDATION_ERROR", "Folders have no shop draft.");
  if (patch.parentId !== undefined) {
    const listed = await listNodes(userId);
    if (!listed.ok) return listed;
    try {
      assertParent(listed.data, { kind: "entry", parent_id: patch.parentId });
    } catch (error) {
      return err("VALIDATION_ERROR", error instanceof Error ? error.message : "Invalid folder.");
    }
  }
  const nextMarkup = patch.markup ?? node.draft.markup;
  const markupChanged = patch.markup !== undefined && patch.markup !== node.draft.markup;
  let stock = node.draft.stock ?? [];
  if (markupChanged && stock.length) {
    const repriced = await repriceStockRows(
      userId,
      stock,
      node.draft.markup,
      nextMarkup,
      patch.books ?? node.draft.books,
    );
    if (!repriced.ok) return repriced;
    stock = repriced.data;
  }
  const draft: ShopDraft = {
    ...node.draft,
    description: patch.description !== undefined ? (patch.description.trim() || undefined) : node.draft.description,
    markup: nextMarkup,
    style: patch.style ?? node.draft.style,
    preset: isPreset(patch.preset) ? patch.preset : node.draft.preset,
    settlement: isSettlement(patch.settlement) ? patch.settlement : node.draft.settlement,
    sources: patch.sources ? asSources(patch.sources) : node.draft.sources,
    books: patch.books ?? node.draft.books,
    rarities: patch.rarities ? asRarities(patch.rarities) : node.draft.rarities,
    size: patch.size !== undefined ? asSize(patch.size) : node.draft.size,
    campaignId: patch.campaignId !== undefined ? patch.campaignId : node.draft.campaignId,
    stock,
  };
  const body: Record<string, unknown> = { draft };
  if (patch.name !== undefined) {
    const name = patch.name.trim();
    if (!name) return err("VALIDATION_ERROR", "Shop name is required.");
    body.name = name;
  }
  if (patch.parentId !== undefined) body.parent_id = patch.parentId;
  return saveNode(userId, node, body);
}

export async function moveShop(userId: string, shopId: string, parentId: string | null) {
  return updateShop(userId, shopId, { parentId });
}

export async function resizeShop(userId: string, shopId: string, size: number) {
  const loaded = await getNode(userId, shopId);
  if (!loaded.ok) return loaded;
  const node = loaded.data;
  if (!node.draft) return err("VALIDATION_ERROR", "Nothing to resize.");
  const avoid = new Set((node.draft.stock ?? []).map((row) => row.id));
  const generated = await generateStock(userId, { ...node.draft, size: asSize(size) }, avoid);
  if (!generated.ok) return generated;
  const saved = await saveNode(userId, node, { draft: generated.data.draft });
  if (!saved.ok || !generated.data.warning) return saved;
  return ok({ ...saved.data, warnings: [generated.data.warning] });
}

async function mapPool<T, R>(rows: T[], size: number, fn: (row: T) => Promise<R>): Promise<R[]> {
  if (!rows.length) return [];
  const out: R[] = [];
  let index = 0;
  async function worker() {
    while (index < rows.length) {
      const current = index++;
      out[current] = await fn(rows[current]);
    }
  }
  await Promise.all(Array.from({ length: Math.min(size, rows.length) }, () => worker()));
  return out;
}

/**
 * Resolve only the requested catalog ids, never a whole multi-book catalog.
 * Each request is scoped to one book and capped at 20 ids. If a book doesn't
 * contain an id, try the next; stop as soon as all ids have been resolved.
 */
async function lookupWgRowsByBook<T extends { id: number }>(
  userId: string,
  functionName: "find-item" | "find-trait",
  ids: number[],
  books: number[] | undefined,
  parse: (data: unknown) => T[],
): Promise<ShopResult<T[]>> {
  if (!ids.length) return ok([]);
  const sourceIds = await sourceIdsFor(userId, books);
  if (!sourceIds.ok) return sourceIds;

  const requested = [...new Set(ids)];
  const missing = new Set(requested);
  const matches = new Map<number, T>();
  for (const bookId of new Set(sourceIds.data)) {
    const outstanding = [...missing];
    const chunks: number[][] = [];
    for (let offset = 0; offset < outstanding.length; offset += REF_LOOKUP_BATCH_SIZE) {
      chunks.push(outstanding.slice(offset, offset + REF_LOOKUP_BATCH_SIZE));
    }
    const pages = await mapPool(chunks, REF_CONCURRENCY, async (chunk) =>
      invokeBook(userId, functionName, bookId, chunk.length === 1 ? chunk[0] : chunk),
    );
    for (const page of pages) {
      if (!page.ok) return page;
      for (const row of parse(page.data)) {
        if (!missing.has(row.id)) continue;
        matches.set(row.id, row);
        missing.delete(row.id);
      }
    }
    if (!missing.size) break;
  }
  return ok(requested.flatMap((id) => matches.has(id) ? [matches.get(id)!] : []));
}

async function findWgItems(userId: string, ids: number[], books?: number[]) {
  return lookupWgRowsByBook(userId, "find-item", ids, books, asCatalogItems);
}

async function traitsByIds(userId: string, items: CatalogItem[], books?: number[]) {
  const ids = [...new Set(items.flatMap((item) => item.traits ?? []))];
  return lookupWgRowsByBook(userId, "find-trait", ids, books, asCatalogTraits);
}

async function resolveRefs(userId: string, refs: { source: ShopSource; id: number; quantity?: number; price?: string; description?: string; formula?: boolean }[], markup: number, books?: number[]) {
  const pf2eRefs = refs.filter((row) => row.source === "pf2e");
  let pf2eItems: CatalogItem[] = [];
  let pf2eTraitRows: CatalogTrait[] = [];
  if (pf2eRefs.length) {
    const pf2e = await fetchPf2eCatalog();
    if (!pf2e.ok) return pf2e;
    pf2eItems = pf2e.data.items;
    pf2eTraitRows = pf2e.data.traits;
  }
  const wgRefs = refs.filter((row) => row.source === "wanderers-guide" || row.source === "foundry");
  const foundryById = new Map(allFoundryShopEquipment().filter((row) => row.wgId != null).map((row) => [row.wgId as number, row]));
  const foundryIds = new Set(foundryById.keys());
  const foundWg = await findWgItems(userId, wgRefs.filter((ref) => ref.source === "wanderers-guide" || foundryIds.has(ref.id)).map((ref) => ref.id), books);
  if (!foundWg.ok) return foundWg;
  const wgItems = foundWg.data;
  const wgTraits = await traitsByIds(userId, wgItems, books);
  if (!wgTraits.ok) return wgTraits;
  const traits = [...wgTraits.data, ...pf2eTraitRows];
  const wgById = new Map(wgItems.map((item) => [item.id, item]));
  const wgByRef = new Map(wgRefs.map((ref) => {
    const item = wgById.get(ref.id) ?? null;
    if (ref.source !== "foundry") return [ref, item];
    const foundry = foundryById.get(ref.id);
    if (!foundry || !item || foundryLevelDisagrees(item.level, foundry.level)) return [ref, null];
    return [ref, item];
  }));
  const stock: ShopStockRow[] = [];
  for (const ref of refs) {
    const item = ref.source === "pf2e" ? findCatalogItem(pf2eItems, "pf2e", ref.id) : wgByRef.get(ref) ?? undefined;
    if (!item && ref.description) {
      stock.push({
        id: ref.id,
        name: `Custom ${ref.id}`,
        level: 0,
        rarity: "COMMON",
        group: "GENERAL",
        price: ref.price ?? "—",
        quantity: ref.quantity ?? 1,
        bulk: "",
        traits: [],
        description: ref.description,
        source: ref.source,
      });
      continue;
    }
    if (!item) return err("NOT_FOUND", `Item ${ref.source}:${ref.id} not found.`);
    const line = asShopLine(ref.formula ? { ...item, name: item.name.startsWith("Formula: ") ? item.name : `Formula: ${item.name}` } : item);
    if (ref.quantity) line.shopQuantity = ref.quantity;
    const row = toStockRow(line, traits, markup);
    if (ref.price) row.price = ref.price;
    if (ref.description) row.description = ref.description;
    stock.push(row);
  }
  return ok(await hydratePf2eStock(stock));
}

function stockRowRef(row: ShopStockRow) {
  return {
    source: (row.source ?? "wanderers-guide") as ShopSource,
    id: row.id,
    formula: row.group === "FORMULA",
  };
}

async function repriceStockRows(
  userId: string,
  stock: ShopStockRow[],
  oldMarkup: number,
  nextMarkup: number,
  books?: number[],
) {
  const refs = stock.map(stockRowRef);
  const atOld = await resolveRefs(userId, refs, oldMarkup, books);
  if (!atOld.ok) return atOld;
  const atNew = await resolveRefs(userId, refs, nextMarkup, books);
  if (!atNew.ok) return atNew;
  const oldByKey = new Map(atOld.data.map((row) => [lineKey(row.source, row.id, row.group === "FORMULA"), row]));
  const newByKey = new Map(atNew.data.map((row) => [lineKey(row.source, row.id, row.group === "FORMULA"), row]));
  return ok(stock.map((row) => {
    const key = lineKey(row.source, row.id, row.group === "FORMULA");
    const expectedOld = oldByKey.get(key);
    const fresh = newByKey.get(key);
    if (!fresh) return row;
    // Stock rows store a formatted price string, not an override flag. Treat a mismatch
    // against the catalog price at the previous markup as a manual override and keep it.
    if (expectedOld && row.price !== expectedOld.price) return row;
    return { ...fresh, quantity: row.quantity };
  }));
}

export async function setShopStock(userId: string, shopId: string, input: {
  generate?: boolean;
  size?: number;
  sources?: ShopSource[];
  rarities?: ShopRarity[];
  books?: number[];
  items?: { source: ShopSource; id: number; quantity?: number; price?: string; description?: string; formula?: boolean }[];
}) {
  const loaded = await getNode(userId, shopId);
  if (!loaded.ok) return loaded;
  const node = loaded.data;
  if (!node.draft) return err("VALIDATION_ERROR", "Nothing to stock.");
  let draft: ShopDraft = {
    ...node.draft,
    size: input.size !== undefined ? asSize(input.size) : node.draft.size,
    sources: input.sources ? asSources(input.sources) : node.draft.sources,
    rarities: input.rarities ? asRarities(input.rarities) : node.draft.rarities,
    books: input.books ?? node.draft.books,
  };
  let stockWarning: string | undefined;
  if (input.generate || !input.items) {
    const generated = await generateStock(userId, draft, new Set((node.draft.stock ?? []).map((row) => row.id)));
    if (!generated.ok) return generated;
    draft = generated.data.draft;
    stockWarning = generated.data.warning;
  } else {
    // Curated refs are not limited to the books used for generation. Katana (foundry:7059)
    // is in the Foundry lookup but missing when the shop's book list does not include its source.
    const stock = await resolveRefs(userId, input.items, draft.markup);
    if (!stock.ok) return stock;
    draft = { ...draft, stock: stock.data, size: stock.data.length };
  }
  const saved = await saveNode(userId, node, { draft });
  if (!saved.ok || !stockWarning) return saved;
  return ok({ ...saved.data, warnings: [stockWarning] });
}

export type ShopItemInput = {
  // Omitted for batch requests that supply source on each item in items[].
  source?: ShopSource;
  id?: number;
  itemId?: number;
  quantity?: number;
  price?: string;
  description?: string;
  formula?: boolean;
};

function refsFromAdd(input: ShopItemInput & { items?: ShopItemInput[] }) {
  const rows = input.items?.length ? input.items : [input];
  return rows.map((row) => ({
    source: row.source,
    id: Number(row.id ?? row.itemId),
    quantity: row.quantity,
    price: row.price,
    description: row.description,
    formula: row.formula,
  }));
}

export async function addShopItem(userId: string, shopId: string, input: ShopItemInput & { items?: ShopItemInput[] }) {
  const loaded = await getNode(userId, shopId);
  if (!loaded.ok) return loaded;
  const node = loaded.data;
  if (!node.draft) return err("VALIDATION_ERROR", "Nothing to stock.");
  const refs = refsFromAdd(input);
  if (!refs.length || refs.some((row) => !["wanderers-guide", "pf2e", "foundry"].includes(row.source as string) || !Number.isFinite(row.id))) {
    return err("VALIDATION_ERROR", "Each item needs source and id.");
  }
  // The check above guarantees source and id for every row, including items[].
  const added = await resolveRefs(userId, refs as Array<ShopItemInput & { source: ShopSource; id: number }>, node.draft.markup);
  if (!added.ok) return added;
  const pending = new Map(added.data.map((row) => [lineKey(row.source, row.id, row.group === "FORMULA"), row]));
  const stock = (node.draft.stock ?? []).map((line) => {
    const key = lineKey(line.source, line.id, line.group === "FORMULA");
    const add = pending.get(key);
    if (!add) return line;
    pending.delete(key);
    return { ...add, quantity: (line.quantity ?? 1) + (add.quantity ?? 1) };
  });
  for (const row of pending.values()) stock.push(row);
  const warnings = added.data
    .filter((row) => row.price === "—")
    .map((row) => `${row.source}:${row.id} (${row.name}) has no catalog price; use a leveled variant or set price with update_shop_item.`);
  const saved = await saveNode(userId, node, { draft: { ...node.draft, stock, size: stock.length } });
  if (!saved.ok || !warnings.length) return saved;
  return ok({ ...saved.data, warnings });
}

function matchKey(row: ShopStockRow, key: string) {
  return lineKey(row.source, row.id, row.group === "FORMULA") === key || String(row.id) === key;
}

export async function updateShopItem(userId: string, shopId: string, key: string, patch: { quantity?: number; price?: string }) {
  const loaded = await getNode(userId, shopId);
  if (!loaded.ok) return loaded;
  const node = loaded.data;
  if (!node.draft) return err("VALIDATION_ERROR", "Nothing to update.");
  let found = false;
  const stock = (node.draft.stock ?? []).map((row) => {
    if (!matchKey(row, key)) return row;
    found = true;
    return {
      ...row,
      quantity: patch.quantity ?? row.quantity,
      price: patch.price ?? row.price,
    };
  });
  if (!found) return err("NOT_FOUND", "Stock line not found.");
  return saveNode(userId, node, { draft: { ...node.draft, stock } });
}

export async function removeShopItem(userId: string, shopId: string, key: string) {
  const loaded = await getNode(userId, shopId);
  if (!loaded.ok) return loaded;
  const node = loaded.data;
  if (!node.draft) return err("VALIDATION_ERROR", "Nothing to update.");
  const stock = (node.draft.stock ?? []).filter((row) => !matchKey(row, key));
  if (stock.length === (node.draft.stock ?? []).length) return err("NOT_FOUND", "Stock line not found.");
  return saveNode(userId, node, { draft: { ...node.draft, stock, size: stock.length } });
}

export async function deleteShop(userId: string, shopId: string) {
  const loaded = await getNode(userId, shopId);
  if (!loaded.ok) return loaded;
  const removed = await rest(userId, "DELETE", `syndicated_nodes?id=eq.${shopId}&user_id=eq.${userId}`);
  if (!removed.ok) return removed;
  return ok({ id: shopId });
}

export async function publishShop(userId: string, shopId: string) {
  const loaded = await getNode(userId, shopId);
  if (!loaded.ok) return loaded;
  const node = loaded.data;
  if (node.kind !== "entry" || node.draft == null) return err("VALIDATION_ERROR", "Nothing to publish.");
  const draft = await hydrateShopDraft(node.draft);
  return saveNode(userId, node, {
    published: true,
    public_token: node.public_token ?? mintPublicToken(),
    draft,
    snapshot: draft,
    published_at: new Date().toISOString(),
  });
}

export async function unpublishShop(userId: string, shopId: string) {
  const loaded = await getNode(userId, shopId);
  if (!loaded.ok) return loaded;
  return saveNode(userId, loaded.data, { published: false });
}

export { lineKey };
