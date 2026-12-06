import type { Inventory, InventoryItem, Item } from '@schemas/content';
import { isItemEquippable, isItemImplantable, isItemInvestable } from '@items/inv-utils';
import { labelToVariable } from '@variables/variable-utils';
import { cloneDeep } from 'lodash-es';

export type ParsedFriendlyItem = { name: string; quantity: number };

export type ParsedFriendlyInventory = {
  name?: string;
  coins: { cp: number; sp: number; gp: number; pp: number };
  items: ParsedFriendlyItem[];
};

const EMPTY_COINS = { cp: 0, sp: 0, gp: 0, pp: 0 };

function stripTags(html: string) {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|tr|li|h[1-6]|section)>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&quot;/gi, '"')
    .replace(/\s+/g, ' ')
    .trim();
}

function decodeText(value: string) {
  return value.replace(/’/g, "'").replace(/\s+/g, ' ').trim();
}

function parseQuantityName(raw: string): ParsedFriendlyItem | null {
  const text = decodeText(raw).replace(/^[-•]\s*/, '');
  if (!text) return null;
  const qtyFirst = text.match(/^(\d+)\s*[x×]\s+(.+)$/i);
  if (qtyFirst) return { name: qtyFirst[2].trim(), quantity: Number(qtyFirst[1]) };
  const qtyLast = text.match(/^(.+?)\s*\((\d+)\)\s*$/);
  if (qtyLast) return { name: qtyLast[1].trim(), quantity: Number(qtyLast[2]) };
  return { name: text, quantity: 1 };
}

function splitItemList(body: string) {
  return body
    .split(/,(?![^()]*\))/)
    .map((part) => parseQuantityName(part))
    .filter((row): row is ParsedFriendlyItem => Boolean(row?.name));
}

function parseCoinsFrom(text: string) {
  const coins = { ...EMPTY_COINS };
  const matches = text.matchAll(/(\d+)\s*(pp|gp|sp|cp)\b/gi);
  for (const match of matches) {
    const amount = Number(match[1]);
    const unit = match[2].toLowerCase() as keyof typeof coins;
    coins[unit] += amount;
  }
  return coins;
}

function headingName(html: string) {
  const h1 = html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i);
  if (h1) return decodeText(stripTags(h1[1])) || undefined;
  const title = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  if (title) return decodeText(stripTags(title[1])) || undefined;
  return undefined;
}

function itemsFromLabeledLine(plain: string) {
  const match = plain.match(/\bItems\b[:\s]+(.+?)(?=\s+\b(?:AC|Fort\.?|Ref\.?|Will|Speed|Str|Dex|Con|Int|Wis|Cha|Skills|Feats)\b|$)/i);
  if (!match) return [];
  return splitItemList(match[1]);
}

function itemsFromLists(html: string) {
  const items: ParsedFriendlyItem[] = [];
  const listBlocks = html.matchAll(/<(ul|ol)[^>]*>([\s\S]*?)<\/\1>/gi);
  for (const block of listBlocks) {
    const heading = html.slice(Math.max(0, (block.index ?? 0) - 400), block.index).toLowerCase();
    if (!/inventory|items|gear|equipment/.test(heading) && !/inventory|items|gear/.test((block[2] ?? '').toLowerCase())) {
      continue;
    }
    for (const li of block[2].matchAll(/<li[^>]*>([\s\S]*?)<\/li>/gi)) {
      const parsed = parseQuantityName(stripTags(li[1]));
      if (parsed) items.push(parsed);
    }
  }
  return items;
}

function itemsFromTables(html: string) {
  const items: ParsedFriendlyItem[] = [];
  const tables = html.matchAll(/<table[\s\S]*?<\/table>/gi);
  for (const table of tables) {
    const rows = [...table[0].matchAll(/<tr[\s\S]*?<\/tr>/gi)];
    if (!rows.length) continue;
    const header = stripTags(rows[0][0]).toLowerCase();
    const looksLikeInventory = /item|name|qty|quantity|gear/.test(header) || /inventory|equipment/.test(table[0].toLowerCase());
    if (!looksLikeInventory) continue;
    const start = /item|name/.test(header) ? 1 : 0;
    for (const row of rows.slice(start)) {
      const cells = [...row[0].matchAll(/<t[dh][^>]*>([\s\S]*?)<\/t[dh]>/gi)].map((cell) => stripTags(cell[1]));
      if (!cells[0]) continue;
      const qtyCell = cells.find((cell, index) => index > 0 && /^\d+$/.test(cell));
      const parsed = parseQuantityName(cells[0]);
      if (!parsed) continue;
      if (qtyCell) parsed.quantity = Number(qtyCell);
      items.push(parsed);
    }
  }
  return items;
}

export function parseWgFriendlyInventoryHtml(html: string): ParsedFriendlyInventory {
  const plain = stripTags(html);
  const labeled = itemsFromLabeledLine(plain);
  const listed = itemsFromLists(html);
  const tabled = itemsFromTables(html);
  const seen = new Set<string>();
  const items: ParsedFriendlyItem[] = [];
  for (const row of [...labeled, ...tabled, ...listed]) {
    const key = `${labelToVariable(row.name)}:${row.quantity}`;
    if (seen.has(key)) continue;
    seen.add(key);
    items.push(row);
  }
  const coinChunk =
    plain.match(/\b(?:Coins|Wealth|Money|Funds)\b[:\s]+([^.]{0,120})/i)?.[1] ??
    (/\b(?:pp|gp|sp|cp)\b/i.test(plain) ? plain : '');
  return {
    name: headingName(html),
    coins: parseCoinsFrom(coinChunk),
    items,
  };
}

function catalogItemFor(name: string, catalog: Item[]) {
  const key = labelToVariable(name);
  return catalog.find((item) => labelToVariable(item.name) === key);
}

export function inventoryFromParsedFriendly(parsed: ParsedFriendlyInventory, catalog: Item[]): Inventory {
  const items: InventoryItem[] = [];
  for (const row of parsed.items) {
    const found = catalogItemFor(row.name, catalog);
    if (!found) continue;
    const item = cloneDeep(found);
    if (row.quantity > 1) {
      item.meta_data = { bulk: {}, ...item.meta_data, quantity: row.quantity };
    }
    items.push({
      id: crypto.randomUUID(),
      item,
      is_formula: false,
      is_equipped: isItemEquippable(found),
      is_invested: isItemInvestable(found),
      is_implanted: isItemImplantable(found),
      container_contents: [],
    });
  }
  return {
    coins: parsed.coins,
    items,
  };
}
