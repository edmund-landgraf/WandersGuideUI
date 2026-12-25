// Response formats for the shop HTTP API (/api/shops...).
// JSON stays the default; Markdown and HTML are opt-in via ?format= or the Accept header.

export type ShopFormat = "json" | "markdown" | "html";

export const SHOP_FORMATS = ["json", "markdown", "html"] as const;

export const SHOP_CONTENT_TYPES: Record<ShopFormat, string> = {
  json: "application/json; charset=utf-8",
  markdown: "text/markdown; charset=utf-8",
  html: "text/html; charset=utf-8",
};

export type FormatChoice =
  | { ok: true; format: ShopFormat }
  | { ok: false; value: string };

function explicitFormat(value: unknown): FormatChoice | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== "string") return { ok: false, value: JSON.stringify(value) };
  const normalized = value.trim().toLowerCase();
  if (!normalized) return null;
  if (normalized === "json") return { ok: true, format: "json" };
  if (normalized === "markdown" || normalized === "md") return { ok: true, format: "markdown" };
  if (normalized === "html") return { ok: true, format: "html" };
  return { ok: false, value };
}

type AcceptEntry = { type: string; q: number; order: number };

function parseAccept(header: string): AcceptEntry[] {
  return header
    .split(",")
    .map((part, order) => {
      const [rawType, ...params] = part.split(";");
      let q = 1;
      for (const param of params) {
        const [key, value] = param.split("=").map((piece) => piece.trim());
        if (key?.toLowerCase() === "q") {
          const parsed = Number(value);
          q = Number.isFinite(parsed) ? Math.max(0, Math.min(1, parsed)) : 0;
        }
      }
      return { type: (rawType ?? "").trim().toLowerCase(), q, order };
    })
    .filter((entry) => entry.type.length > 0);
}

function matches(entry: AcceptEntry, media: string) {
  if (entry.type === media) return true;
  const [major] = media.split("/");
  return entry.type === "*/*" || entry.type === `${major}/*`;
}

/**
 * Picks the response format.
 * Precedence: ?format=..., then body "format" (POST/PATCH), then the Accept header, then JSON.
 * Accept: the candidate (json, markdown, html) with the highest q wins; ties go to JSON,
 * then to whichever of markdown/html is listed first. A wildcard Accept and application/json count as JSON.
 */
export function chooseShopFormat(input: {
  queryFormat?: string | null;
  bodyFormat?: unknown;
  accept?: string | string[] | null;
}): FormatChoice {
  const fromQuery = explicitFormat(input.queryFormat);
  if (fromQuery) return fromQuery;
  const fromBody = explicitFormat(input.bodyFormat);
  if (fromBody) return fromBody;

  const header = Array.isArray(input.accept) ? input.accept.join(",") : input.accept ?? "";
  if (!header.trim()) return { ok: true, format: "json" };
  const entries = parseAccept(header);

  const score = (medias: string[]) => {
    // Most specific matching range wins for each candidate.
    let best: { q: number; order: number; specificity: number } | null = null;
    for (const entry of entries) {
      for (const media of medias) {
        if (!matches(entry, media)) continue;
        const specificity = entry.type === "*/*" ? 0 : entry.type.endsWith("/*") ? 1 : 2;
        if (!best || specificity > best.specificity) best = { q: entry.q, order: entry.order, specificity };
      }
    }
    return best;
  };

  const candidates: { format: ShopFormat; hit: ReturnType<typeof score> }[] = [
    { format: "json", hit: score(["application/json"]) },
    { format: "markdown", hit: score(["text/markdown", "text/x-markdown"]) },
    { format: "html", hit: score(["text/html"]) },
  ];
  let winner: ShopFormat = "json";
  let winnerQ = 0;
  let winnerOrder = Number.POSITIVE_INFINITY;
  for (const candidate of candidates) {
    if (!candidate.hit || candidate.hit.q <= 0) continue;
    const { q, order } = candidate.hit;
    if (q > winnerQ + 1e-9 || (Math.abs(q - winnerQ) <= 1e-9 && candidate.format !== "json" && winner !== "json" && order < winnerOrder)) {
      winner = candidate.format;
      winnerQ = q;
      winnerOrder = order;
    } else if (winnerQ === 0) {
      winner = candidate.format;
      winnerQ = q;
      winnerOrder = order;
    }
  }
  return { ok: true, format: winner };
}

export function invalidFormatBody(value: string) {
  return {
    error: `Unsupported format "${value}". Supported formats: json, markdown (md), html.`,
    code: "INVALID_FORMAT",
    supported: [...SHOP_FORMATS],
  };
}

// ---------- escaping ----------

export function escapeHtml(value: unknown) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function safeUrl(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  return null;
}

function mdText(value: unknown) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replace(/([\\`*|\[\]])/g, "\\$1")
    .replace(/(^|\s)([#>+\-])(?=\s|$)/g, "$1\\$2")
    .replace(/(^|\s)(\d+)\.(?=\s|$)/g, "$1$2\\.")
    .replace(/([!*_]?)_(?=[^\s_])/g, (m, pre, off: number, all: string) => (off > 0 && /\w/.test(all[off - 1]) ? m : `${pre}\\_`))
    .replace(/\r?\n/g, " ");
}

function mdCell(value: unknown) {
  const text = value === undefined || value === null || value === "" ? "" : mdText(value);
  return text || "—";
}

function mdUrl(value: unknown) {
  const url = safeUrl(value);
  return url ? url.replaceAll(" ", "%20").replaceAll("(", "%28").replaceAll(")", "%29").replaceAll("<", "%3C").replaceAll(">", "%3E") : null;
}

function mdLink(label: string, url: unknown) {
  const safe = mdUrl(url);
  return safe ? `[${mdText(label)}](${safe})` : mdText(label);
}

// ---------- payload helpers ----------

type Obj = Record<string, unknown>;

function isObj(value: unknown): value is Obj {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function str(value: unknown) {
  if (value === undefined || value === null) return "";
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  return JSON.stringify(value);
}

function yesNo(value: unknown) {
  return value === true ? "yes" : value === false ? "no" : "";
}

type StockRow = Obj;

function stockOf(draft: unknown): StockRow[] {
  if (!isObj(draft) || !Array.isArray(draft.stock)) return [];
  return draft.stock.filter(isObj);
}

function lineKeyOf(row: StockRow) {
  const source = typeof row.source === "string" && row.source ? row.source : "unknown";
  const formula = row.group === "FORMULA" ? ":formula" : "";
  return `${source}:${str(row.id)}${formula}`;
}

type Field = [label: string, value: string];

function draftFields(draft: unknown): Field[] {
  if (!isObj(draft)) return [];
  const fields: Field[] = [];
  const add = (label: string, value: unknown) => {
    if (value === undefined || value === null || value === "") return;
    fields.push([label, Array.isArray(value) ? value.map(str).join(", ") : str(value)]);
  };
  add("Settlement", draft.settlement);
  add("Preset", draft.preset);
  add("Markup", draft.markup === undefined || draft.markup === null ? undefined : `${str(draft.markup)}%`);
  add("Style", draft.style);
  add("Size", draft.size);
  add("Sources", draft.sources);
  add("Rarities", draft.rarities);
  add("Campaign", draft.campaignId);
  return fields;
}

// ---------- document model ----------

type Block =
  | { kind: "heading"; level: 1 | 2 | 3; text: string }
  | { kind: "paragraph"; text: string }
  | { kind: "fields"; fields: Field[] }
  | { kind: "links"; links: { label: string; url: string }[] }
  | { kind: "table"; columns: string[]; rows: string[][]; empty: string }
  | { kind: "descriptions"; items: { title: string; meta: string; text: string; url: string | null }[] }
  | { kind: "list"; items: string[] }
  | { kind: "code"; text: string };

type Doc = { title: string; blocks: Block[] };

const STOCK_COLUMNS = ["Qty", "Item", "Level", "Rarity", "Group", "Price", "Bulk", "Source", "Key"];

function stockTable(stock: StockRow[]): Block {
  return {
    kind: "table",
    columns: STOCK_COLUMNS,
    rows: stock.map((row) => [
      str(row.quantity ?? 1),
      str(row.name),
      str(row.level),
      str(row.rarity),
      str(row.group),
      str(row.price),
      str(row.bulk),
      str(row.source),
      lineKeyOf(row),
    ]),
    empty: "No stock.",
  };
}

function stockDescriptions(stock: StockRow[]): Block | null {
  const items = stock
    .filter((row) => str(row.description).trim() || safeUrl(row.aon))
    .map((row) => ({
      title: str(row.name),
      meta: [row.level !== undefined ? `Level ${str(row.level)}` : "", str(row.rarity), Array.isArray(row.traits) ? row.traits.map(str).join(", ") : ""]
        .filter(Boolean)
        .join(" · "),
      text: str(row.description).trim(),
      url: safeUrl(row.aon),
    }));
  return items.length ? { kind: "descriptions", items } : null;
}

function warningsBlock(payload: Obj): Block[] {
  return Array.isArray(payload.warnings) && payload.warnings.length
    ? [{ kind: "heading", level: 2, text: "Warnings" }, { kind: "list", items: payload.warnings.map(str) }]
    : [];
}

function linkList(source: Obj): Block[] {
  const links: { label: string; url: string }[] = [];
  const shopUrl = safeUrl(source.shopUrl);
  const publicUrl = safeUrl(source.publicUrl);
  if (shopUrl) links.push({ label: "Owner page", url: shopUrl });
  if (publicUrl) links.push({ label: "Public share page", url: publicUrl });
  return links.length ? [{ kind: "links", links }] : [];
}

function shopDoc(payload: Obj, node: Obj): Doc {
  const isFolder = node.kind === "folder";
  const title = str(node.name) || (isFolder ? "Shop folder" : "Shop");
  const blocks: Block[] = [{ kind: "heading", level: 1, text: isFolder ? `Folder: ${title}` : title }];
  const fields: Field[] = [
    ["Kind", isFolder ? "folder" : "shop"],
    ["Id", str(node.id)],
  ];
  if (node.parent_id) fields.push(["Parent folder", str(node.parent_id)]);
  fields.push(["Published", yesNo(node.published)]);
  if (node.published && node.public_token) fields.push(["Public token", str(node.public_token)]);
  if (node.published_at) fields.push(["Published at", str(node.published_at)]);
  if (!isFolder) fields.push(...draftFields(node.draft));
  blocks.push({ kind: "fields", fields });
  blocks.push(...linkList(payload));
  if (isObj(node.draft) && str(node.draft.description).trim()) {
    blocks.push({ kind: "heading", level: 2, text: "Description" }, { kind: "paragraph", text: str(node.draft.description).trim() });
  }
  if (!isFolder) {
    const stock = stockOf(node.draft);
    blocks.push({ kind: "heading", level: 2, text: `Stock (${stock.length})` }, stockTable(stock));
    const descriptions = stockDescriptions(stock);
    if (descriptions) blocks.push({ kind: "heading", level: 2, text: "Item details" }, descriptions);
    if (node.snapshot) {
      const snapshot = stockOf(node.snapshot);
      blocks.push({ kind: "heading", level: 2, text: `Published snapshot (${snapshot.length})` }, stockTable(snapshot));
    }
  }
  blocks.push(...warningsBlock(payload));
  return { title, blocks };
}

function publishedDoc(payload: Obj): Doc {
  const title = str(payload.name) || "Published shop";
  const snapshot = payload.snapshot;
  const stock = stockOf(snapshot);
  const blocks: Block[] = [{ kind: "heading", level: 1, text: title }];
  const fields: Field[] = [];
  if (payload.folder) fields.push(["Folder", str(payload.folder)]);
  if (payload.publishedAt) fields.push(["Published at", str(payload.publishedAt)]);
  fields.push(...draftFields(snapshot));
  blocks.push({ kind: "fields", fields });
  blocks.push(...linkList(payload));
  if (isObj(snapshot) && str(snapshot.description).trim()) {
    blocks.push({ kind: "heading", level: 2, text: "Description" }, { kind: "paragraph", text: str(snapshot.description).trim() });
  }
  blocks.push({ kind: "heading", level: 2, text: `Stock (${stock.length})` }, stockTable(stock));
  const descriptions = stockDescriptions(stock);
  if (descriptions) blocks.push({ kind: "heading", level: 2, text: "Item details" }, descriptions);
  return { title, blocks };
}

function listDoc(payload: Obj): Doc {
  const rows = (Array.isArray(payload.shops) ? payload.shops : []).filter(isObj);
  const folders = rows.filter((row) => row.kind === "folder");
  const entries = rows.filter((row) => row.kind !== "folder");
  const folderName = new Map(folders.map((folder) => [str(folder.id), str(folder.name)]));
  const blocks: Block[] = [{ kind: "heading", level: 1, text: "Shops" }];
  blocks.push({ kind: "heading", level: 2, text: `Folders (${folders.length})` });
  blocks.push({
    kind: "table",
    columns: ["Folder", "Id", "Published", "Public token"],
    rows: folders.map((folder) => [str(folder.name), str(folder.id), yesNo(folder.published), folder.published ? str(folder.publicToken) : ""]),
    empty: "No folders.",
  });
  blocks.push({ kind: "heading", level: 2, text: `Shops (${entries.length})` });
  blocks.push({
    kind: "table",
    columns: ["Shop", "Folder", "Stock", "Settlement", "Preset", "Published", "Owner page", "Public page"],
    rows: entries.map((entry) => [
      str(entry.name),
      entry.parentId ? folderName.get(str(entry.parentId)) ?? str(entry.parentId) : "",
      str(entry.stockCount ?? 0),
      str(entry.settlement),
      str(entry.preset),
      yesNo(entry.published),
      str(entry.shopUrl),
      str(entry.publicUrl),
    ]),
    empty: "No shops.",
  });
  return { title: "Shops", blocks };
}

function itemsDoc(title: string, items: Obj[], extra: Field[], warnings: Block[]): Doc {
  const preferred = ["name", "id", "wgId", "level", "rarity", "group", "source", "price", "pack", "slug", "status", "foundryDocumentId"];
  const keys = new Set<string>();
  for (const item of items) for (const key of Object.keys(item)) keys.add(key);
  const columns = [...preferred.filter((key) => keys.has(key)), ...[...keys].filter((key) => !preferred.includes(key))];
  const blocks: Block[] = [{ kind: "heading", level: 1, text: title }];
  if (extra.length) blocks.push({ kind: "fields", fields: extra });
  blocks.push({ kind: "heading", level: 2, text: `Items (${items.length})` });
  blocks.push({
    kind: "table",
    columns: columns.length ? columns : ["name"],
    rows: items.map((item) => columns.map((key) => Array.isArray(item[key]) ? (item[key] as unknown[]).map(str).join(", ") : str(item[key]))),
    empty: "No items.",
  });
  blocks.push(...warnings);
  return { title, blocks };
}

function genericDoc(payload: unknown): Doc {
  if (isObj(payload)) {
    const fields: Field[] = Object.entries(payload).map(([key, value]) => [key, Array.isArray(value) ? value.map(str).join(", ") : str(value)]);
    return { title: "Shop response", blocks: [{ kind: "heading", level: 1, text: "Shop response" }, { kind: "fields", fields }] };
  }
  return { title: "Shop response", blocks: [{ kind: "heading", level: 1, text: "Shop response" }, { kind: "code", text: JSON.stringify(payload, null, 2) }] };
}

function foundryLookupDoc(data: Obj): Doc {
  const extra: Field[] = [["Lookup loaded", yesNo(data.loaded)]];
  if (data.source) extra.push(["Source", str(data.source)]);
  if (data.itemCount !== undefined) extra.push(["Items in lookup", str(data.itemCount)]);
  if (data.formulaCount !== undefined) extra.push(["Formulas in lookup", str(data.formulaCount)]);
  return itemsDoc("Foundry shop lookup", (data.items as unknown[]).filter(isObj), extra, []);
}

export function shopDocument(payload: unknown): Doc {
  if (Array.isArray(payload)) return itemsDoc("Shop catalog", payload.filter(isObj), [], []);
  if (!isObj(payload)) return genericDoc(payload);
  if (Array.isArray(payload.shops)) return listDoc(payload);
  if (isObj(payload.shop)) return shopDoc(payload, payload.shop);
  if (isObj(payload.snapshot) || (payload.snapshot === null && "publishedAt" in payload)) return publishedDoc(payload);
  // GET /api/shops/foundry-lookup replies with the lookup status plus items at the top level.
  if ("loaded" in payload && Array.isArray(payload.items)) return foundryLookupDoc(payload);
  if (Array.isArray(payload.items)) return itemsDoc("Shop catalog", payload.items.filter(isObj), [], warningsBlock(payload));
  if (Array.isArray(payload.data)) return itemsDoc("Shop catalog", payload.data.filter(isObj), [], warningsBlock(payload));
  if (isObj(payload.data) && Array.isArray(payload.data.items)) {
    const data = payload.data;
    return itemsDoc("Foundry shop lookup", (data.items as unknown[]).filter(isObj), [], []);
  }
  if (typeof payload.id === "string" && Object.keys(payload).length === 1) {
    return { title: "Shop deleted", blocks: [{ kind: "heading", level: 1, text: "Shop deleted" }, { kind: "fields", fields: [["Id", payload.id]] }] };
  }
  return genericDoc(payload);
}

// ---------- renderers ----------

function mdTable(columns: string[], rows: string[][], empty: string) {
  if (!rows.length) return `_${empty}_`;
  const head = `| ${columns.map(mdCell).join(" | ")} |`;
  const rule = `| ${columns.map(() => "---").join(" | ")} |`;
  return [head, rule, ...rows.map((row) => `| ${row.map(mdCell).join(" | ")} |`)].join("\n");
}

export function renderShopMarkdown(payload: unknown): string {
  const doc = shopDocument(payload);
  const out: string[] = [];
  for (const block of doc.blocks) {
    switch (block.kind) {
      case "heading":
        out.push(`${"#".repeat(block.level)} ${mdText(block.text)}`);
        break;
      case "paragraph":
        out.push(block.text.split(/\r?\n/).map((line) => mdText(line)).join("  \n"));
        break;
      case "fields":
        out.push(block.fields.map(([label, value]) => `- **${mdText(label)}:** ${mdText(value) || "—"}`).join("\n"));
        break;
      case "links":
        out.push(block.links.map((link) => `- ${mdLink(link.label, link.url)}: ${mdUrl(link.url)}`).join("\n"));
        break;
      case "table":
        out.push(mdTable(block.columns, block.rows, block.empty));
        break;
      case "descriptions":
        out.push(block.items.map((item) => {
          const lines = [`### ${mdText(item.title)}`];
          if (item.meta) lines.push(`_${mdText(item.meta)}_`);
          if (item.text) lines.push("", ...item.text.split(/\r?\n/).map((line) => mdText(line)));
          if (item.url) lines.push("", mdLink("Archives of Nethys", item.url));
          return lines.join("\n");
        }).join("\n\n"));
        break;
      case "list":
        out.push(block.items.map((item) => `- ${mdText(item)}`).join("\n"));
        break;
      case "code":
        out.push(`\`\`\`json\n${block.text.replaceAll("```", "` ` `")}\n\`\`\``);
        break;
    }
  }
  return `${out.join("\n\n")}\n`;
}

function htmlTable(columns: string[], rows: string[][], empty: string) {
  if (!rows.length) return `<p class="empty">${escapeHtml(empty)}</p>`;
  const head = columns.map((column) => `<th scope="col">${escapeHtml(column)}</th>`).join("");
  const body = rows.map((row) => `<tr>${row.map((cell) => {
    const url = safeUrl(cell);
    if (url && url === cell.trim() && !/\s/.test(url)) return `<td>${htmlLink(url, url)}</td>`;
    return `<td>${cell ? escapeHtml(cell) : "—"}</td>`;
  }).join("")}</tr>`).join("\n");
  return `<table>\n<thead><tr>${head}</tr></thead>\n<tbody>\n${body}\n</tbody>\n</table>`;
}

function htmlLink(label: string, url: string) {
  return `<a href="${escapeHtml(url)}" rel="noopener noreferrer">${escapeHtml(label)}</a>`;
}

function htmlParagraphs(text: string) {
  return text
    .split(/\r?\n\s*\r?\n/)
    .map((para) => `<p>${para.split(/\r?\n/).map(escapeHtml).join("<br>")}</p>`)
    .join("\n");
}

const HTML_STYLE = `
    body { margin: 0; background: #111827; color: #f4f4f5; font: 14px/1.5 system-ui, sans-serif; }
    main { max-width: 1040px; margin: 0 auto; padding: 40px 32px 80px; }
    h1 { font-family: Georgia, serif; font-size: 2.25rem; font-weight: 400; margin: 0 0 16px; }
    h2 { font-family: Georgia, serif; font-size: 1.4rem; font-weight: 400; margin: 32px 0 12px; }
    h3 { font-size: 1rem; margin: 0 0 4px; }
    table { width: 100%; border-collapse: collapse; text-align: left; background: rgba(255,255,255,0.05); }
    th, td { padding: 10px 14px; vertical-align: top; }
    th { color: #a1a1aa; font-weight: 500; }
    tbody tr { border-top: 1px solid rgba(255,255,255,0.1); }
    dl { display: grid; grid-template-columns: max-content 1fr; gap: 4px 16px; margin: 0; }
    dt { color: #a1a1aa; }
    dd { margin: 0; }
    a { color: #93c5fd; }
    .meta, .empty { color: #b5b5b5; font-size: 12px; }
    .meta { letter-spacing: 0.04em; text-transform: uppercase; }
    article { margin: 0 0 20px; padding: 12px 16px; background: rgba(255,255,255,0.04); border-radius: 8px; }
    article p { margin: 8px 0 0; }
`;

export function renderShopHtml(payload: unknown): string {
  const doc = shopDocument(payload);
  const out: string[] = [];
  for (const block of doc.blocks) {
    switch (block.kind) {
      case "heading":
        out.push(`<h${block.level}>${escapeHtml(block.text)}</h${block.level}>`);
        break;
      case "paragraph":
        out.push(htmlParagraphs(block.text));
        break;
      case "fields":
        out.push(`<dl>${block.fields.map(([label, value]) => `<dt>${escapeHtml(label)}</dt><dd>${value ? escapeHtml(value) : "—"}</dd>`).join("")}</dl>`);
        break;
      case "links":
        out.push(`<ul>${block.links.map((link) => `<li>${htmlLink(link.label, link.url)} <span class="meta">${escapeHtml(link.url)}</span></li>`).join("")}</ul>`);
        break;
      case "table":
        out.push(htmlTable(block.columns, block.rows, block.empty));
        break;
      case "descriptions":
        out.push(block.items.map((item) => [
          "<article>",
          `<h3>${escapeHtml(item.title)}</h3>`,
          item.meta ? `<p class="meta">${escapeHtml(item.meta)}</p>` : "",
          item.text ? htmlParagraphs(item.text) : "",
          item.url ? `<p>${htmlLink("Archives of Nethys", item.url)}</p>` : "",
          "</article>",
        ].filter(Boolean).join("\n")).join("\n"));
        break;
      case "list":
        out.push(`<ul>${block.items.map((item) => `<li>${escapeHtml(item)}</li>`).join("")}</ul>`);
        break;
      case "code":
        out.push(`<pre>${escapeHtml(block.text)}</pre>`);
        break;
    }
  }
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${escapeHtml(doc.title)}</title>
  <style>${HTML_STYLE}  </style>
</head>
<body>
  <main>
${out.join("\n")}\n  </main>
</body>
</html>
`;
}

export function renderShopFormat(format: ShopFormat, payload: unknown): string {
  if (format === "markdown") return renderShopMarkdown(payload);
  if (format === "html") return renderShopHtml(payload);
  return JSON.stringify(payload);
}
