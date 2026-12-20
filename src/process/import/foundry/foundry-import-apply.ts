import { ensurePhase1PublicUser, phase1Request } from '@pages/phase1/phase1-api';
import { Character } from '@schemas/content';
import { isPlayable } from '@utils/character';
import { findBuilderCharacter, planBuilderUpdate } from './builder-delta.mjs';
import { fillFoundryBuilderChoices, type FoundryChoiceSeed } from './foundry-choices';
import {
  buildFoundryIdentitySeed,
  foundryIdentityHintSources,
  foundryIdentityUpdatePatch,
  hasFoundryIdentityContent,
  mergeEnabledContentSources,
  shouldApplyFoundryIdentitySeed,
  type FoundryIdentitySeed,
} from './foundry-identity';
import { persistFoundryPortraitUrl } from './foundry-portrait';
import { loadFoundryReverseLookup } from './foundry-reverse';
import { buildFoundryLoadoutSeed, mergeLoadoutIntoUpdatePatch, type FoundryLoadoutSeed } from './foundry-loadout';
import {
  FoundryListRow,
  SinglePcPlan,
  findImportedCharacter,
  foundryMeta,
  foundryRelayRead,
  foundryRelayUrl,
  planImportWrite,
  planSinglePc,
} from './single-pc';

export type FoundryActorLink = { wgId?: unknown; host?: unknown };

export type FoundryRowBundle = {
  plan: SinglePcPlan;
  actor: Record<string, unknown>;
  link: FoundryActorLink;
  identitySeed: FoundryIdentitySeed;
  loadoutSeed: FoundryLoadoutSeed;
  choiceSeed: FoundryChoiceSeed;
};

export function importUpdatePatch(
  seed: FoundryIdentitySeed | null,
  loadout: FoundryLoadoutSeed | null,
  existing?: Character,
  choices?: FoundryChoiceSeed | null,
) {
  const base = seed && hasFoundryIdentityContent(seed)
    ? foundryIdentityUpdatePatch(seed, existing)
    : {};
  const withSession = {
    ...base,
    ...(seed?.hp_current != null && !Object.hasOwn(base, 'hp_current') ? { hp_current: seed.hp_current } : {}),
    ...(seed?.hp_temp != null && !Object.hasOwn(base, 'hp_temp') ? { hp_temp: seed.hp_temp } : {}),
    ...(seed?.hero_points != null && !Object.hasOwn(base, 'hero_points') ? { hero_points: seed.hero_points } : {}),
  };
  const withLoadout = mergeLoadoutIntoUpdatePatch(withSession, loadout);
  if (!choices?.selections || !Object.keys(choices.selections).length) return withLoadout;
  const prev = (withLoadout.operation_data as Character['operation_data'] | undefined) ?? existing?.operation_data;
  return {
    ...withLoadout,
    operation_data: {
      ...prev,
      selections: { ...(prev?.selections ?? {}), ...choices.selections },
    },
  };
}

export function hasImportWritePatch(patch: Record<string, unknown>) {
  return Object.keys(patch).some((key) => key !== 'id');
}

export function foundryPortraitReimportPatch(
  seed: FoundryIdentitySeed | null,
  existing: Character,
): Record<string, unknown> {
  if (!seed?.details.image_url) return {};
  return { details: { ...(existing.details ?? {}), image_url: seed.details.image_url } };
}

export async function seedWithUploadedPortrait(
  seed: FoundryIdentitySeed | null,
  assetOrigin: string,
  code: string,
  accessToken: string | undefined,
): Promise<FoundryIdentitySeed | null> {
  if (!seed?.details.image_url) return seed;
  const imageUrl = await persistFoundryPortraitUrl(seed.details.image_url, {
    accessToken,
    relayUrl: foundryRelayUrl(),
    foundryOrigin: assetOrigin,
    code,
  });
  if (imageUrl === seed.details.image_url) return seed;
  return { ...seed, details: { ...seed.details, image_url: imageUrl } };
}

export function matchFoundryPlan(
  characters: Character[],
  plan: SinglePcPlan,
  link: FoundryActorLink,
) {
  return findBuilderCharacter(characters, {
    wgId: link?.wgId as number | string | undefined,
    host: typeof link?.host === 'string' ? link.host : undefined,
    signedInHost: import.meta.env.VITE_SUPABASE_URL,
    worldId: plan.worldId,
    actorId: plan.actorId,
  });
}

export async function readFoundryActorPlan(
  relayOrigin: string,
  code: string,
  row: FoundryListRow,
): Promise<{ plan: SinglePcPlan; actor: Record<string, unknown>; link: FoundryActorLink }> {
  const body = await foundryRelayRead<{ worldId?: string; actor?: Parameters<typeof planSinglePc>[0] }>(
    foundryRelayUrl(),
    relayOrigin,
    code,
    'actor',
    row.id,
  );
  if (!body.actor) throw new Error(`Foundry did not return ${row.name || 'that character'}.`);
  const flags = (body.actor as { flags?: Record<string, FoundryActorLink> }).flags?.['foundry-wanderersguide-import'];
  return {
    plan: planSinglePc(body.actor, body.worldId || row.worldId),
    actor: body.actor as Record<string, unknown>,
    link: flags ?? {},
  };
}

export async function buildFoundryRowBundle(
  read: { plan: SinglePcPlan; actor: Record<string, unknown>; link: FoundryActorLink },
  characters: Character[],
  assetOrigin: string,
): Promise<FoundryRowBundle> {
  const existing = findImportedCharacter(characters, read.plan.worldId, read.plan.actorId);
  const existingRow = existing ? characters.find((row) => row.id === existing.id) : undefined;
  const hintSources = foundryIdentityHintSources(existingRow);
  const reverse = await loadFoundryReverseLookup();
  const seed = await buildFoundryIdentitySeed(read.actor, assetOrigin, hintSources, reverse);
  const loadout = await buildFoundryLoadoutSeed(read.actor, hintSources, reverse);
  const draft = {
    ...(existingRow ?? {}),
    name: read.plan.name ?? existingRow?.name ?? 'Imported',
    level: read.plan.level ?? existingRow?.level ?? 1,
    details: { ...(existingRow?.details ?? {}), ...seed.details },
    inventory: loadout.inventory ?? existingRow?.inventory,
    content_sources: mergeEnabledContentSources(existingRow?.content_sources),
    operation_data: seed.operation_data,
  } as Character;
  const choices = await fillFoundryBuilderChoices(draft, read.actor, reverse);
  return {
    plan: read.plan,
    actor: read.actor,
    link: read.link,
    identitySeed: { ...seed, operation_data: { selections: choices.selections } },
    loadoutSeed: loadout,
    choiceSeed: choices,
  };
}

export type FoundryRowPreview = {
  writable: boolean;
  blocked: boolean;
  reason?: string;
  summaryLines: string[];
};

export function previewFoundryRowOutcome(
  characters: Character[],
  bundle: FoundryRowBundle,
): FoundryRowPreview {
  const { plan, identitySeed, loadoutSeed, choiceSeed, link } = bundle;
  const found = matchFoundryPlan(characters, plan, link);
  if (found.action === 'reject') {
    return {
      writable: false,
      blocked: true,
      reason: found.reason === 'host-mismatch'
        ? 'Linked to a different Wanderer\'s Guide server.'
        : 'Linked Wanderer\'s Guide character was not found.',
      summaryLines: [],
    };
  }
  if (choiceSeed != null && !choiceSeed.complete) {
    return { writable: false, blocked: true, reason: 'Builder choices are incomplete.', summaryLines: [] };
  }
  if (found.action === 'create') {
    const decision = planImportWrite(plan, undefined);
    if (decision.action === 'reject') {
      return { writable: false, blocked: true, reason: decision.message, summaryLines: [] };
    }
    return { writable: true, blocked: false, summaryLines: ['Create new character'] };
  }
  const existing = found.character as Character;
  const needsIdentity = shouldApplyFoundryIdentitySeed(identitySeed, existing, isPlayable(existing));
  let patch = importUpdatePatch(needsIdentity ? identitySeed : null, loadoutSeed, existing, choiceSeed);
  if (!needsIdentity) patch = { ...patch, ...foundryPortraitReimportPatch(identitySeed, existing) };
  if (hasImportWritePatch(patch)) {
    const lines = Object.keys(patch).filter((key) => key !== 'operation_data' && key !== 'details' && key !== 'meta_data');
    if (identitySeed?.details.image_url && identitySeed.details.image_url !== existing.details?.image_url) {
      lines.push('portrait');
    }
    return { writable: true, blocked: false, summaryLines: lines.length ? lines : ['Update character fields'] };
  }
  if (needsIdentity) {
    const update = planBuilderUpdate(existing, {
      name: plan.name ?? undefined,
      level: plan.level ?? undefined,
      meta: { worldId: plan.worldId, actorId: plan.actorId },
    });
    if (update.confirm) {
      return {
        writable: true,
        blocked: false,
        summaryLines: update.rows.filter((row) => row.status === 'write').map((row) => row.field),
      };
    }
  }
  return { writable: false, blocked: false, summaryLines: ['Up to date'] };
}

export type ApplyFoundryPlansResult = {
  created: number;
  updated: number;
  completedActorIds: string[];
  /** New WG character id per Foundry actor id (create path only). */
  createdByActorId: Record<string, number>;
};

export async function applyFoundryPlans(input: {
  accessToken: string | undefined;
  characters: Character[];
  bundles: FoundryRowBundle[];
  assetOrigin: string;
  connectionCode: string;
  actorIds?: string[];
}): Promise<ApplyFoundryPlansResult> {
  const { accessToken, characters, bundles, assetOrigin, connectionCode } = input;
  const want = input.actorIds ? new Set(input.actorIds) : null;
  const targets = want ? bundles.filter((bundle) => want.has(bundle.plan.actorId)) : bundles;
  await ensurePhase1PublicUser(accessToken);
  let created = 0;
  let updated = 0;
  const completedActorIds: string[] = [];
  const createdByActorId: Record<string, number> = {};

  const failPartial = (message: string): never => {
    const error = new Error(message) as Error & { partial?: ApplyFoundryPlansResult };
    if (completedActorIds.length) {
      error.partial = { created, updated, completedActorIds, createdByActorId };
    }
    throw error;
  };

  for (const bundle of targets) {
    const { plan, actor, link, identitySeed, loadoutSeed, choiceSeed } = bundle;
    const lookup = () => matchFoundryPlan(characters, plan, link);
    const found = lookup();
    if (found.action === 'reject') {
      failPartial(found.reason === 'host-mismatch'
        ? `${plan.name ?? 'A character'} is linked to a different Wanderer's Guide server. Nothing was written.`
        : `The linked Wanderer's Guide character for ${plan.name ?? 'a character'} was not found. Nothing was created.`);
    }
    let seed: FoundryIdentitySeed | null = identitySeed ?? (actor
      ? await buildFoundryIdentitySeed(actor, assetOrigin, foundryIdentityHintSources(found.action === 'update' ? found.character as Character : undefined), await loadFoundryReverseLookup())
      : null);
    seed = await seedWithUploadedPortrait(seed, assetOrigin, connectionCode, accessToken);
    const loadout = loadoutSeed ?? (actor
      ? await buildFoundryLoadoutSeed(actor, foundryIdentityHintSources(found.action === 'update' ? found.character as Character : undefined), await loadFoundryReverseLookup())
      : null);

    if (found.action === 'update') {
      const existing = found.character as Character;
      const needsIdentity = shouldApplyFoundryIdentitySeed(seed, existing, isPlayable(existing));
      let patch = importUpdatePatch(needsIdentity ? seed : null, loadout, existing, choiceSeed);
      if (!needsIdentity) patch = { ...patch, ...foundryPortraitReimportPatch(seed, existing) };
      if (hasImportWritePatch(patch)) {
        if (lookup().action !== 'update') failPartial('The link changed before confirm. Nothing was created.');
        await phase1Request('update-character', {
          id: existing.id,
          ...(plan.name ? { name: plan.name } : {}),
          ...(plan.level != null ? { level: plan.level } : {}),
          meta_data: foundryMeta(plan, existing.meta_data ?? undefined),
          ...patch,
        }, accessToken);
        updated += 1;
      } else if (needsIdentity) {
        const update = planBuilderUpdate(existing, {
          name: plan.name,
          level: plan.level,
          meta: { worldId: plan.worldId, actorId: plan.actorId },
        });
        if (!update.confirm) failPartial(`${plan.name ?? 'A character'}: nothing writable changed. Session values were not applied.`);
        if (lookup().action !== 'update') failPartial('The link changed before confirm. Nothing was created.');
        await phase1Request('update-character', update.body, accessToken);
        updated += 1;
      }
    } else {
      if (lookup().action !== 'create') failPartial(`${plan.name ?? 'A character'} already matches a character. Nothing new was created.`);
      const decision = planImportWrite(plan, undefined);
      switch (decision.action) {
        case 'reject':
          failPartial(`${plan.name ?? 'A character'}: ${decision.message}`);
          break;
        case 'update':
          failPartial('Nothing was created.');
          break;
        case 'create': {
          const createdRow = await phase1Request<Character>('create-character', decision.body, accessToken);
          const patch = importUpdatePatch(seed, loadout, createdRow, choiceSeed);
          if (hasImportWritePatch(patch)) {
            await phase1Request('update-character', {
              id: createdRow.id,
              meta_data: foundryMeta(plan, createdRow.meta_data ?? undefined),
              ...patch,
            }, accessToken);
          }
          created += 1;
          if (createdRow.id != null) createdByActorId[plan.actorId] = createdRow.id;
          break;
        }
      }
    }
    completedActorIds.push(plan.actorId);
  }

  return { created, updated, completedActorIds, createdByActorId };
}