import { describe, expect, it } from 'vitest';
import {
  collectFoundryChoicePicks,
  matchUnfilledSelects,
  takeMatchingOption,
} from './foundry-choices';

describe('foundry builder choices', () => {
  it('collects heritage, feats, trained skills, and boosts', () => {
    const picks = collectFoundryChoicePicks({
      system: {
        skills: { stealth: { rank: 1 }, thievery: { rank: 1 } },
        build: { attributes: { boosts: { ancestry: ['dex', 'int'], class: 'dex' } } },
        details: { languages: { value: ['elven', 'common'] } },
      },
      items: [
        { type: 'heritage', name: 'Whisper Elf' },
        { type: 'feat', name: 'Nimble Dodge' },
        { type: 'feat', name: 'Thief' },
        { type: 'class', name: 'Rogue' },
        { type: 'lore', name: 'Underworld' },
      ],
    });
    expect(picks.map((row) => row.name)).toEqual(
      expect.arrayContaining(['Whisper Elf', 'Nimble Dodge', 'Thief', 'Underworld Lore', 'Stealth', 'Dexterity', 'Elven']),
    );
  });

  it('fills an unselected heritage slot and consumes the pick', () => {
    const picks = collectFoundryChoicePicks({ items: [{ type: 'heritage', name: 'Whisper Elf' }] });
    const fills = matchUnfilledSelects('ancestry-section-1', [
      {
        selection: {
          id: 'heritage-op',
          options: [{ _select_uuid: '88', name: 'Whisper Elf' }],
        },
      },
    ], picks);
    expect(fills).toEqual([{ path: 'ancestry-section-1_heritage-op', value: '88', label: 'Whisper Elf' }]);
    expect(takeMatchingOption([{ _select_uuid: '88', name: 'Whisper Elf' }], picks)).toBeNull();
  });
});
