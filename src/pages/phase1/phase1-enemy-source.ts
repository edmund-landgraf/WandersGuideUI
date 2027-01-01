import type { Combatant, Creature } from '@schemas/content';
import { catalogCreatureName, creatureStatBlockText } from './phase1-creature-defenses';
import { storedMonsterArtId } from './phase1-monster-image';
import { resolveAonHref } from '@utils/foundry-text';

const PF2_PUBLIC_ORIGIN = 'https://pf2.unwhelm.online';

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

export function pf2CreatureSearchUrl(name: string) {
  const catalog = catalogCreatureName(name);
  const params = new URLSearchParams({ contentType: 'user generated', name: catalog });
  return `${PF2_PUBLIC_ORIGIN}/?${params.toString()}`;
}

function pf2UrlFromText(text: string | undefined) {
  for (const url of urlsInText(text)) {
    if (isPf2CreatureUrl(url) && /\/monsters\/-?[1-9]\d*/i.test(url)) return url.replace(/[.,;]+$/, '');
    const artId = storedMonsterArtId(url);
    if (artId != null && artId < 0) return pf2CreaturePageUrl(artId);
  }
  return undefined;
}

function archivesOrDemiplaneUrl(text: string | undefined) {
  if (!text) return undefined;
  const stored = urlsInText(text).find((url) => /demiplane\.com|aonprd\.com|pathfinder2e\.com|(?:^|\/\/)pf2e\.com/i.test(url));
  if (stored) return stored;
  for (const match of text.matchAll(/\]\(([^)\s]+)\)/g)) {
    const resolved = resolveAonHref(match[1]);
    if (resolved && /aonprd\.com/i.test(resolved)) return resolved;
  }
  return undefined;
}

function archivesSearchUrl(name: string) {
  const catalog = catalogCreatureName(name);
  if (!catalog) return undefined;
  return `https://2e.aonprd.com/Search.aspx?q=${encodeURIComponent(catalog)}`;
}

export function isCustomCampaignCreature(creature: Creature | undefined) {
  if (!creature) return false;
  if (creature.content_source_id < 0) return true;
  const amba = (creature.meta_data as { amba?: { custom?: boolean } } | null | undefined)?.amba;
  return amba?.custom === true;
}

function customCreatureHref(creature: Creature | undefined, name: string, text: string) {
  const stored = pf2UrlFromText(text)
    ?? pf2UrlFromText(creature?.meta_data?.source?.url)
    ?? (storedMonsterArtId(creature?.details?.image_url) != null && (storedMonsterArtId(creature?.details?.image_url) as number) < 0
      ? pf2CreaturePageUrl(storedMonsterArtId(creature?.details?.image_url) as number)
      : undefined);
  return stored ?? pf2CreatureSearchUrl(name);
}

/** Catalog link for an encounter enemy. Custom creatures stay on PF2 Search. */
export function enemyCatalogHref(combatant: Combatant, displayName: string) {
  const creature = combatant.creature;
  const text = creature ? creatureStatBlockText(creature) : '';
  const hazardUrl = combatant.hazard?.meta_data && typeof combatant.hazard.meta_data === 'object'
    ? (combatant.hazard.meta_data as { source?: { url?: string } }).source?.url
    : undefined;
  if (isCustomCampaignCreature(creature)) {
    return customCreatureHref(creature, displayName, text);
  }
  const sourceUrl = creature?.meta_data?.source?.url;
  return archivesOrDemiplaneUrl(text)
    ?? archivesOrDemiplaneUrl(sourceUrl)
    ?? archivesOrDemiplaneUrl(hazardUrl)
    ?? archivesSearchUrl(displayName);
}
