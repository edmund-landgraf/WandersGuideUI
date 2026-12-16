/** Player Core familiar and master abilities. The patron's granted ability is not chosen here. */
export const FAMILIAR_ABILITY_CHOICES = [
  { name: 'Amphibious', kind: 'familiar' },
  { name: 'Burrower', kind: 'familiar' },
  { name: 'Climber', kind: 'familiar' },
  { name: 'Darkvision', kind: 'familiar' },
  { name: 'Echolocation', kind: 'familiar' },
  { name: 'Fast Movement', kind: 'familiar' },
  { name: 'Flier', kind: 'familiar' },
  { name: 'Lab Assistant', kind: 'familiar' },
  { name: 'Manual Dexterity', kind: 'familiar' },
  { name: 'Scent', kind: 'familiar' },
  { name: 'Skilled', kind: 'familiar' },
  { name: 'Speech', kind: 'familiar' },
  { name: 'Tough', kind: 'familiar' },
  { name: 'Absorb Familiar', kind: 'master' },
  { name: 'Cantrip Connection', kind: 'master' },
  { name: 'Familiar Focus', kind: 'master' },
  { name: 'Innate Surge', kind: 'master' },
  { name: 'Lifelink', kind: 'master' },
  { name: 'Recall Familiar', kind: 'master' },
  { name: 'Restorative Familiar', kind: 'master' },
  { name: 'Spell Battery', kind: 'master' },
  { name: 'Spell Delivery', kind: 'master' },
] as const;

const FAMILIAR_CLASS = /^(witch|wizard|druid|magus|psychic|summoner|thaumaturge)$/i;

export function characterHasFamiliar(character: {
  details?: { class?: { name?: string } | null; class_2?: { name?: string } | null } | null;
  companions?: { list?: { name?: string }[] } | null;
}): boolean {
  const names = [character.details?.class?.name, character.details?.class_2?.name];
  if (names.some((name) => FAMILIAR_CLASS.test(name ?? ''))) return true;
  return (character.companions?.list ?? []).some((row) => /familiar/i.test(row.name ?? ''));
}

export function readFamiliarAbilities(character: { meta_data?: { familiar_abilities?: string[] } | null }): string[] {
  return (character.meta_data?.familiar_abilities ?? []).filter((name) => name.trim());
}

export function toggleFamiliarAbility(selected: readonly string[], name: string): string[] {
  const next = selected.filter((item) => item !== name);
  if (next.length === selected.length) next.push(name);
  return next;
}
