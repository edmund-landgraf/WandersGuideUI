// Columns the WG schema requires on insert. Production create-encounter sends
// icon/color from the campaign UI (GUIDE_BLUE / 'combat'). create-creature does
// not generate uuid; tests that insert a creature row must supply one.

export const DEFAULT_ENCOUNTER_ICON = 'combat';
export const DEFAULT_ENCOUNTER_COLOR = '#359fdf';

export function encounterRequiredColumns(overrides?: { icon?: string; color?: string }): {
  icon: string;
  color: string;
} {
  return {
    icon: overrides?.icon ?? DEFAULT_ENCOUNTER_ICON,
    color: overrides?.color ?? DEFAULT_ENCOUNTER_COLOR,
  };
}

export function newCreatureUuid(): string {
  return crypto.randomUUID();
}

export function creatureRequiredColumns(overrides?: { uuid?: string }): { uuid: string } {
  const uuid = overrides?.uuid ?? newCreatureUuid();
  if (!uuid) throw new Error('creature.uuid is required');
  return { uuid };
}
