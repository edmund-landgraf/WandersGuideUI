import { describe, expect, it } from 'vitest';
import { characterHasFamiliar, readFamiliarAbilities, toggleFamiliarAbility } from './phase1-familiar-abilities';

describe('familiar abilities', () => {
  it('offers the picker for a witch and for a companion named as a familiar', () => {
    expect(characterHasFamiliar({ details: { class: { name: 'Witch' } } })).toBe(true);
    expect(characterHasFamiliar({ details: { class: { name: 'Fighter' } }, companions: { list: [{ name: 'Nightbloom Familiar' }] } })).toBe(true);
    expect(characterHasFamiliar({ details: { class: { name: 'Fighter' } } })).toBe(false);
  });

  it('toggles a prepared ability without dropping the others', () => {
    expect(toggleFamiliarAbility(['Flier'], 'Lifelink')).toEqual(['Flier', 'Lifelink']);
    expect(toggleFamiliarAbility(['Flier', 'Lifelink'], 'Flier')).toEqual(['Lifelink']);
  });

  it('reads only stored names', () => {
    expect(readFamiliarAbilities({ meta_data: { familiar_abilities: ['Flier', ''] } })).toEqual(['Flier']);
    expect(readFamiliarAbilities({})).toEqual([]);
  });
});
