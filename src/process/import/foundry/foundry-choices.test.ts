import { describe, expect, it } from 'vitest';
import {
  collectFoundryChoicePicks,
  matchUnfilledSelects,
  pruneClosedSelections,
  storedFoundrySelections,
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

  it('restores the WG selection map the Foundry exporter stored', () => {
    expect(
      storedFoundrySelections({
        flags: { 'foundry-wanderersguide-import': { wgSelections: { 'class-feature-1_op': 25 } } },
      }),
    ).toEqual({ 'class-feature-1_op': '25' });
  });

  it('matches a feat slot by the exporter wgContentId, not a guessed name', () => {
    const picks = collectFoundryChoicePicks({
      items: [{ type: 'feat', name: 'Nimble Dodge', flags: { 'foundry-wanderersguide-import': { wgContentId: 901 } } }],
    });
    const fills = matchUnfilledSelects('class-feature-12', [
      {
        selection: {
          id: 'feat-op',
          options: [{ _select_uuid: '901', id: 901, name: 'Nimble Dodge' }],
        },
      },
    ], picks);
    expect(fills).toEqual([{ path: 'class-feature-12_feat-op', value: '901', label: 'Nimble Dodge' }]);
  });

  it('drops a child selection when its upstream node closes', () => {
    const live = new Set(['class-feature-1_racket', 'class-feature-1_racket_thief_feat']);
    expect(pruneClosedSelections({
      'class-feature-1_racket': 'thief',
      'class-feature-1_racket_thief_feat': 'nimble',
      'class-feature-1_racket_scoundrel_feat': 'old',
    }, live)).toEqual({
      'class-feature-1_racket': 'thief',
      'class-feature-1_racket_thief_feat': 'nimble',
    });
  });
});
