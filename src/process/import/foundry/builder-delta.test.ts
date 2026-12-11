import { describe, expect, it } from 'vitest';
import { findBuilderCharacter, planBuilderUpdate } from './builder-delta.mjs';

describe('findBuilderCharacter host validation', () => {
  const characters = [{ id: 7, name: 'Local character', meta_data: null }];

  it('matches the configured Functions origin even when Foundry stores its path', () => {
    expect(findBuilderCharacter(characters, {
      wgId: 7,
      host: 'https://amba.wandersguide.site/functions/v1',
      signedInHost: 'https://amba.wandersguide.site',
    })).toEqual({ action: 'update', character: characters[0] });
  });

  it('rejects a linked character from a different server before matching its numeric id', () => {
    expect(findBuilderCharacter(characters, {
      wgId: 7,
      host: 'https://other.example/functions/v1',
      signedInHost: 'https://amba.wandersguide.site',
    })).toEqual({ action: 'reject', reason: 'host-mismatch' });
  });
});

describe('planBuilderUpdate session state', () => {
  it('writes readable session fields instead of silently dropping them', () => {
    const result = planBuilderUpdate(
      { id: 7, name: 'Kota', level: 3, inventory: [], meta_data: {} },
      {
        hp_current: 12,
        hp_temp: 4,
        hero_points: 0,
        conditions: [{ name: 'Frightened', value: 1 }],
        effects: [{ name: 'Fatigued' }],
        shield_hp: 0,
        broken: true,
      },
    );
    expect(result.confirm).toBe(true);
    expect(result.body).toMatchObject({
      hp_current: 12,
      hp_temp: 4,
      hero_points: 0,
      conditions: [{ name: 'Frightened', value: 1 }],
      effects: [{ name: 'Fatigued' }],
      shield_hp: 0,
      broken: true,
    });
    expect(result.rows.filter((row) => row.status === 'write').map((row) => row.field)).toEqual([
      'hp_current', 'hp_temp', 'hero_points', 'conditions', 'effects', 'shield_hp', 'broken',
    ]);
  });
});
