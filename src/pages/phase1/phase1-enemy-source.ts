import type { Combatant, Creature } from '@schemas/content';
import { catalogCreatureName, creatureStatBlockText } from './phase1-creature-defenses';
import { pathfinderApiOrigin, storedMonsterArtId } from './phase1-monster-image';

const PF2_PUBLIC_ORIGIN = 'https://pf2.unwhelm.online';

type CatalogRow = {
  MonsterId?: number;
  AonId?: number | null;
  AonUrl?: string | null;
  Name?: string;
  IsNPC?: boolean;
};

function urlsInText(text: string | undefined) {
  if (!text) return [];
  const bare = [...text.matchAll(/https?:\/\/[^\s)\]>'"]+/gi)].map((match) => match[0].replace(/[.,;]+$/, ''));
  const markdown = [...text.matchAll(/\]\(([^)\s]+)\)/g)].map((match) => match[1]);
  return [...bare, ...markdown];
}

export function isPf2CreatureUrl(url: string | undefined) {
  if (!url) return false;
  try {
    const parsed = new URL(url, PF2_PUBLIC_ORIGIN);
    return parsed.hostname === 'pf2.unwhelm.online' || parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1';
  } catch {
    return false;
  }
}

export function pf2CreaturePageUrl(monsterId: number) {
  return `${PF2_PUBLIC_ORIGIN}/monsters/${monsterId}`;
}

function pf2MonsterIdFromUrl(url: string | undefined) {
  if (!url || !isPf2CreatureUrl(url)) return undefined;
  try {
    const parsed = new URL(url, PF2_PUBLIC_ORIGIN);
    const match = /\/monsters\/(-?[1-9]\d*)\/?$/i.exec(parsed.pathname);
    if (!match) return undefined;
    const id = Number(match[1]);
    return Number.isSafeInteger(id) && id !== 0 ? id : undefined;
  } catch {
    return undefined;
  }
}

function pf2UrlFromText(text: string | undefined) {
  for (const url of urlsInText(text)) {
    const pageId = pf2MonsterIdFromUrl(url);
    if (pageId != null) return pf2CreaturePageUrl(pageId);
    const artId = storedMonsterArtId(url);
    if (artId != null && artId < 0) return pf2CreaturePageUrl(artId);
  }
  return undefined;
}

/** Archives of Nethys creature pages only. Search pages have no creature id. */
export function archivesCreatureIdUrl(url: string | undefined) {
  if (!url) return undefined;
  try {
    const parsed = new URL(url, 'https://2e.aonprd.com/');
    if (!/(^|\.)aonprd\.com$/i.test(parsed.hostname)) return undefined;
    if (!/^\/(Monsters|NPCs)\.aspx$/i.test(parsed.pathname)) return undefined;
    const idRaw = parsed.searchParams.get('ID') ?? parsed.searchParams.get('id');
    const id = Number(idRaw);
    if (!Number.isInteger(id) || id < 1) return undefined;
    const page = /^\/NPCs\.aspx$/i.test(parsed.pathname) ? 'NPCs' : 'Monsters';
    return `https://2e.aonprd.com/${page}.aspx?ID=${id}`;
  } catch {
    return undefined;
  }
}

function archivesIdUrlFromText(text: string | undefined) {
  for (const url of urlsInText(text)) {
    const idUrl = archivesCreatureIdUrl(url);
    if (idUrl) return idUrl;
  }
  return undefined;
}

function demiplaneCreatureUrl(text: string | undefined) {
  return urlsInText(text).find((url) => /demiplane\.com\/nexus\/pathfinder2e\/(creature|bestiary)\//i.test(url));
}

export function isCustomCampaignCreature(creature: Creature | undefined) {
  if (!creature) return false;
  if (creature.content_source_id < 0) return true;
  const amba = (creature.meta_data as { amba?: { custom?: boolean } } | null | undefined)?.amba;
  return amba?.custom === true;
}

function customCreatureHref(creature: Creature | undefined, text: string) {
  const stored = pf2UrlFromText(text)
    ?? pf2UrlFromText(creature?.meta_data?.source?.url)
    ?? (storedMonsterArtId(creature?.details?.image_url) != null && (storedMonsterArtId(creature?.details?.image_url) as number) < 0
      ? pf2CreaturePageUrl(storedMonsterArtId(creature?.details?.image_url) as number)
      : undefined);
  return stored;
}

function officialCreatureHref(creature: Creature | undefined, text: string, hazardUrl: string | undefined) {
  const sourceUrl = creature?.meta_data?.source?.url;
  return archivesIdUrlFromText(text)
    ?? archivesCreatureIdUrl(sourceUrl)
    ?? archivesIdUrlFromText(hazardUrl)
    ?? archivesCreatureIdUrl(hazardUrl)
    ?? demiplaneCreatureUrl(text)
    ?? demiplaneCreatureUrl(sourceUrl);
}

/** Catalog link for an encounter enemy. Every link carries a creature id. */
export function enemyCatalogHref(combatant: Combatant, _displayName: string) {
  const creature = combatant.creature;
  const text = creature ? creatureStatBlockText(creature) : '';
  const hazardUrl = combatant.hazard?.meta_data && typeof combatant.hazard.meta_data === 'object'
    ? (combatant.hazard.meta_data as { source?: { url?: string } }).source?.url
    : undefined;
  if (isCustomCampaignCreature(creature)) {
    return customCreatureHref(creature, text);
  }
  return officialCreatureHref(creature, text, hazardUrl);
}

async function catalogRows(path: '/api/monsters' | '/api/npcs', name: string): Promise<CatalogRow[]> {
  const url = `${pathfinderApiOrigin()}${path}?name=${encodeURIComponent(name)}&limit=25`;
  const response = await fetch(url);
  if (!response.ok) return [];
  const payload = (await response.json()) as { rows?: CatalogRow[] };
  return payload.rows ?? [];
}

function exactCatalogRows(rows: CatalogRow[], name: string) {
  const needle = catalogCreatureName(name).trim().toLowerCase();
  return rows.filter((row) => (row.Name ?? '').trim().toLowerCase() === needle);
}

function hrefFromCatalogRow(row: CatalogRow, custom: boolean) {
  const monsterId = row.MonsterId;
  if (typeof monsterId === 'number' && Number.isSafeInteger(monsterId) && monsterId < 0) {
    return pf2CreaturePageUrl(monsterId);
  }
  if (custom) return undefined;
  const fromUrl = archivesCreatureIdUrl(row.AonUrl ?? undefined);
  if (fromUrl) return fromUrl;
  if (typeof row.AonId === 'number' && Number.isInteger(row.AonId) && row.AonId > 0) {
    const page = row.IsNPC ? 'NPCs' : 'Monsters';
    return `https://2e.aonprd.com/${page}.aspx?ID=${row.AonId}`;
  }
  return undefined;
}

/** Look up a creature id when the encounter row does not already store one. */
export async function lookupEnemyCatalogHref(combatant: Combatant, displayName: string) {
  const stored = enemyCatalogHref(combatant, displayName);
  if (stored) return stored;
  const name = catalogCreatureName(displayName);
  if (!name) return undefined;
  const custom = isCustomCampaignCreature(combatant.creature);
  const rows = exactCatalogRows(
    [...await catalogRows('/api/monsters', name), ...await catalogRows('/api/npcs', name)],
    name,
  );
  const hrefs = [...new Set(rows.map((row) => hrefFromCatalogRow(row, custom)).filter((href): href is string => Boolean(href)))];
  return hrefs.length === 1 ? hrefs[0] : undefined;
}
