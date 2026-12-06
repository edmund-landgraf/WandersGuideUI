import { describe, expect, it } from 'vitest';
import { findBuilderCharacter } from './builder-delta.mjs';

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
