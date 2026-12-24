import { COMMON_CORE_ID } from '@constants/data';
import { collectEntityAbilityBlocks } from '@content/collect-content';
import { fetchContentPackage, fetchContentSources } from '@content/content-store';
import { executeOperations } from '@operations/operations.main';
import type { Character } from '@schemas/content';
import { toLabel } from '@utils/strings';
import { compileProficiencyType, proficiencyTypeToLabel } from '@variables/variable-utils';
import { getAllSkillVariables } from '@variables/variable-manager';
import { cloneDeep, uniq } from 'lodash-es';
import type { WgSyncSheet } from './foundry-sync-diff';

function skillLabel(variableName: string) {
  return toLabel(variableName).replace(/^Skill /, '');
}

/** Source ranks and feat names from the same character-sheet prepare the WG sheet uses. */
export async function loadWgSyncSheet(character: Character): Promise<WgSyncSheet> {
  const sources = uniq([COMMON_CORE_ID, ...(character.content_sources?.enabled ?? [])]);
  await fetchContentSources(sources);
  const content = await fetchContentPackage(sources, { fetchSources: true, fetchCreatures: false });
  content.defaultSources = { PAGE: sources, INFO: sources };
  const sheetCharacter = cloneDeep(character);
  await executeOperations(
    { type: 'CHARACTER', data: { character: sheetCharacter, content, context: 'CHARACTER-SHEET' } },
    { directExecution: true },
  );

  const skills = getAllSkillVariables('CHARACTER')
    .filter((skill) => skill.name !== 'SKILL_LORE____')
    .map((skill) => ({
      name: skillLabel(skill.name),
      rank: proficiencyTypeToLabel(compileProficiencyType(skill.value)),
    }))
    .filter((skill) => skill.rank !== 'Untrained');

  const grouped = collectEntityAbilityBlocks('CHARACTER', sheetCharacter, content.abilityBlocks, {
    filterBasicClassFeatures: true,
  });
  const feats: WgSyncSheet['feats'] = [
    ...grouped.classFeats,
    ...grouped.ancestryFeats,
    ...grouped.generalAndSkillFeats,
    ...grouped.otherFeats,
  ].map((feat) => ({
    id: feat.id,
    name: feat.name,
    kind: feat.traits?.some((traitId) => content.traits.find((trait) => trait.id === traitId)?.meta_data?.archetype_trait)
      ? 'archetype' as const
      : 'feat' as const,
  }));
  for (const feature of grouped.classFeatures) {
    feats.push({ id: feature.id, name: feature.name, kind: 'class-feature' });
  }

  return {
    skills,
    feats,
    heritage: grouped.heritages[0]?.name ?? null,
    heritageId: grouped.heritages[0]?.id ?? null,
  };
}
