import { COMMON_CORE_ID, PATHFINDER_CORE_ID } from '@constants/data';
import { fetchContent, fetchContentById } from '@content/content-store';
import { reverseRowForItem, type FoundryReverseLookup } from './foundry-reverse';
import { getConditionByName } from '@conditions/condition-handler';
import type { Character, Condition, InventoryItem, Item } from '@schemas/content';
import { foundryActorItems, pickFoundryCatalogRow } from './foundry-identity';
import { buildFoundrySpellBook } from './foundry-spells';

const GEAR_TYPES = new Set(['weapon', 'armor', 'shield', 'equipment', 'consumable', 'backpack', 'treasure', 'ammo', 'kit']);

type FoundryGearItem = {
  _id?: unknown;
  type?: unknown;
  name?: unknown;
  system?: {
    slug?: unknown;
    containerId?: unknown;
    quantity?: { value?: unknown };
    equipped?: { carryType?: unknown; invested?: unknown };
  };
};

function normalizeItemName(name: string) {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

function exactItemMatches(rows: Item[], name: string): Item[] {
  const exact = rows.filter((row) => row.name.localeCompare(name, undefined, { sensitivity: 'accent' }) === 0);
  if (exact.length) return exact;
  const needle = normalizeItemName(name);
  return rows.filter((row) => {
    const hay = normalizeItemName(row.name);
    return hay === needle || hay.includes(needle) || needle.includes(hay);
  });
}

function itemNameQueries(name: string): string[] {
  const stripped = name.replace(/\s*\([^)]*\)\s*/g, ' ').replace(/\s+/g, ' ').trim();
  const aliases: Record<string, string[]> = {
    rope: ['50-foot Rope', 'Rope (50 feet)'],
    rations: ['Rations (1 week)', 'Week of Rations'],
  };
  return [...new Set([name, stripped, ...(aliases[normalizeItemName(name)] ?? [])])].filter(Boolean);
}

function readQuantity(item: FoundryGearItem): number | undefined {
  const value = item.system?.quantity;
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (value && typeof value === 'object' && 'value' in value) {
    const inner = (value as { value?: unknown }).value;
    if (typeof inner === 'number' && Number.isFinite(inner)) return inner;
  }
  return undefined;
}

function isEquipped(item: FoundryGearItem): boolean {
  const carry = item.system?.equipped?.carryType;
  return carry === 'worn' || carry === 'held' || carry === 'stowed';
}

function coinAmount(raw: unknown): number {
  const value = raw && typeof raw === 'object' && 'value' in raw ? (raw as { value?: unknown }).value : raw;
  return typeof value === 'number' && Number.isFinite(value) ? Math.max(0, Math.trunc(value)) : 0;
}

export function readFoundryCoins(actor: Record<string, unknown>): { cp: number; sp: number; gp: number; pp: number } {
  const currency = (actor.system as { currency?: Record<string, unknown> } | undefined)?.currency ?? {};
  return {
    cp: coinAmount(currency.cp),
    sp: coinAmount(currency.sp),
    gp: coinAmount(currency.gp),
    pp: coinAmount(currency.pp),
  };
}

function isWorldGear(row: FoundryGearItem & { foundrySource?: unknown }): boolean {
  return row.foundrySource === 'world';
}

let customItemIds = -1;

function customInventoryItem(foundry: FoundryGearItem): InventoryItem {
  const name = typeof foundry.name === 'string' ? foundry.name.trim() : 'Custom item';
  const quantity = readQuantity(foundry);
  const id = customItemIds;
  customItemIds -= 1;
  return {
    id: crypto.randomUUID(),
    item: {
      id,
      created_at: '',
      name,
      price: null,
      bulk: null,
      level: 0,
      rarity: 'COMMON',
      traits: null,
      description: '',
      group: 'FOUNDRY',
      hands: null,
      size: 'MEDIUM',
      craft_requirements: null,
      usage: null,
      meta_data: {
        bulk: {},
        ...(quantity != null && quantity > 1 ? { quantity } : {}),
        foundry: { type: String(foundry.type ?? 'equipment'), catalog: 'custom' },
      },
      operations: null,
      content_source_id: 0,
      version: '',
    },
    is_formula: false,
    is_equipped: isEquipped(foundry),
    is_invested: foundry.system?.equipped?.invested === true,
    is_implanted: false,
    container_contents: [],
  };
}

function cloneInventoryItem(catalog: Item, foundry: FoundryGearItem): InventoryItem {
  const item = structuredClone(catalog);
  const quantity = readQuantity(foundry);
  if (item.meta_data && quantity != null && quantity > 1) {
    item.meta_data.quantity = quantity;
  }
  if (item.meta_data) item.meta_data.hp = item.meta_data.hp_max;
  return {
    id: crypto.randomUUID(),
    item,
    is_formula: false,
    is_equipped: isEquipped(foundry),
    is_invested: foundry.system?.equipped?.invested === true,
    is_implanted: false,
    container_contents: [],
  };
}

export type FoundryLoadoutSeed = {
  inventory?: Character['inventory'];
  conditions?: Condition[];
  matchedItems: string[];
  unresolvedItems: { name: string; reason: string }[];
  featLabels: string[];
  spells?: NonNullable<Character['spells']>;
  matchedSpells: string[];
  unresolvedSpells: { name: string; reason: string }[];
};

export async function buildFoundryLoadoutSeed(
  actor: Record<string, unknown>,
  contentSources: number[] = [PATHFINDER_CORE_ID, COMMON_CORE_ID],
  reverse: FoundryReverseLookup | null = null,
): Promise<FoundryLoadoutSeed> {
  const gear = foundryActorItems(actor).filter((row) => GEAR_TYPES.has(String(row.type ?? ''))) as FoundryGearItem[];
  const byId = new Map<string, FoundryGearItem>();
  for (const row of gear) {
    const id = typeof row._id === 'string' ? row._id : '';
    if (id) byId.set(id, row);
  }

  const resolved = new Map<string, { foundry: FoundryGearItem; catalog: Item }>();
  const matchedItems: string[] = [];
  const unresolvedItems: FoundryLoadoutSeed['unresolvedItems'] = [];

  for (const row of gear) {
    const name = typeof row.name === 'string' ? row.name.trim() : '';
    if (!name) continue;
    const reverseRow = reverseRowForItem(reverse, row);
    if (reverseRow?.sourceTable === 'item') {
      const byId = await fetchContentById<Item>('item', reverseRow.wgId);
      if (byId) {
        const id = typeof row._id === 'string' ? row._id : name;
        resolved.set(id, { foundry: row, catalog: byId });
        if (!matchedItems.includes(byId.name)) matchedItems.push(byId.name);
        continue;
      }
    }
    const tryResolve = async (filterSources: number[] | undefined, query: string) => {
      const rows = await fetchContent<Item>(
        'item',
        filterSources ? { name: query, content_sources: filterSources } : { name: query },
        { skipCache: true },
      );
      return pickFoundryCatalogRow(exactItemMatches(rows, name), contentSources);
    };
    let exact: Item | null = null;
    for (const query of itemNameQueries(name)) {
      exact = await tryResolve(contentSources, query);
      if (!exact) exact = await tryResolve(undefined, query);
      if (exact) break;
    }
    const id = typeof row._id === 'string' ? row._id : name;
    if (exact) {
      resolved.set(id, { foundry: row, catalog: exact });
      if (!matchedItems.includes(name)) matchedItems.push(name);
    } else if (isWorldGear(row)) {
      resolved.set(id, { foundry: row, catalog: customInventoryItem(row).item });
      if (!matchedItems.includes(name)) matchedItems.push(name);
    } else {
      unresolvedItems.push({ name, reason: `"${name}" is not in your enabled books` });
    }
  }

  const built = new Map<string, InventoryItem>();
  for (const [id, { foundry, catalog }] of resolved) {
    built.set(id, cloneInventoryItem(catalog, foundry));
  }

  const roots: InventoryItem[] = [];
  for (const [id, { foundry }] of resolved) {
    const entry = built.get(id);
    if (!entry) continue;
    const containerId = typeof foundry.system?.containerId === 'string' ? foundry.system.containerId : '';
    if (containerId && built.has(containerId)) {
      const parent = built.get(containerId);
      if (parent) {
        parent.container_contents = [...(parent.container_contents ?? []), entry].sort((a, b) =>
          a.item.name.localeCompare(b.item.name),
        );
      }
    } else {
      roots.push(entry);
    }
  }

  roots.sort((a, b) => a.item.name.localeCompare(b.item.name));

  const conditions: Condition[] = [];
  for (const row of foundryActorItems(actor)) {
    if (row.type !== 'condition') continue;
    const name = typeof row.name === 'string' ? row.name.trim() : '';
    if (!name) continue;
    const condition = getConditionByName(name);
    if (condition) conditions.push(condition);
  }

  const featLabels = foundryActorItems(actor)
    .filter((row) => row.type === 'feat')
    .map((row) => (typeof row.name === 'string' ? row.name.trim() : ''))
    .filter(Boolean);

  const coins = readFoundryCoins(actor);
  const hasCoins = coins.cp + coins.sp + coins.gp + coins.pp > 0;
  const inventory = roots.length || hasCoins
    ? { coins, items: roots }
    : undefined;

  const spellBook = await buildFoundrySpellBook(actor, contentSources, reverse);

  return {
    inventory,
    conditions: conditions.length ? conditions : undefined,
    matchedItems,
    unresolvedItems,
    featLabels,
    spells: spellBook.spells,
    matchedSpells: spellBook.matched,
    unresolvedSpells: spellBook.unresolved,
  };
}

export function foundryLoadoutSummary(seed: FoundryLoadoutSeed): string {
  const parts: string[] = [];
  if (seed.matchedItems.length) {
    parts.push(`Gear: ${seed.matchedItems.length} item${seed.matchedItems.length === 1 ? '' : 's'} matched (${seed.matchedItems.slice(0, 6).join(', ')}${seed.matchedItems.length > 6 ? '…' : ''}).`);
  }
  if (seed.featLabels.length) {
    parts.push(`${seed.featLabels.length} Foundry feats will fill open builder slots or replace a slot that holds a different option.`);
  }
  if (seed.unresolvedItems.length) {
    parts.push(`Unresolved gear: ${seed.unresolvedItems.slice(0, 4).map((row) => row.name).join(', ')}${seed.unresolvedItems.length > 4 ? '…' : ''}.`);
  }
  if (seed.matchedSpells.length) {
    parts.push(`Spells: ${seed.matchedSpells.length} written (${seed.matchedSpells.slice(0, 6).join(', ')}${seed.matchedSpells.length > 6 ? '…' : ''}).`);
  }
  if (seed.unresolvedSpells.length) {
    parts.push(`Unresolved spells: ${seed.unresolvedSpells.slice(0, 4).map((row) => row.name).join(', ')}${seed.unresolvedSpells.length > 4 ? '…' : ''}.`);
  }
  if (seed.conditions?.length) {
    parts.push(`Conditions copied: ${seed.conditions.map((row: Condition) => row.name).join(', ')}.`);
  }
  return parts.join(' ');
}

export function mergeLoadoutIntoUpdatePatch(
  patch: Record<string, unknown>,
  loadout: FoundryLoadoutSeed | null | undefined,
): Record<string, unknown> {
  if (!loadout) return patch;
  const next = { ...patch };
  if (loadout.inventory) next.inventory = loadout.inventory;
  if (loadout.spells) next.spells = loadout.spells;
  if (loadout.conditions?.length) {
    const prevDetails = next.details && typeof next.details === 'object' ? (next.details as Record<string, unknown>) : {};
    next.details = { ...prevDetails, conditions: loadout.conditions };
  }
  return next;
}