import { describe, expect, it, vi } from 'vitest';
import {
  buildFoundryIdentitySeed,
  foundryIdentityUpdatePatch,
  foundryItemByType,
  hasFoundryIdentityContent,
  mergeFoundrySeedIntoCreateBody,
  resolveFoundryPortraitUrl,
} from './foundry-identity';

vi.mock('@content/content-store', () => ({
  fetchContent: vi.fn(async (kind: string, data: { name?: string }) => {
    const name = data.name ?? '';
    if (kind === 'ancestry' && name === 'Elf') return [{ id: 7, name: 'Elf', content_source_id: 3 }];
    if (kind === 'background' && name === 'Criminal') return [{ id: 8, name: 'Criminal', content_source_id: 3 }];
    if (kind === 'class' && name === 'Rogue') return [{ id: 9, name: 'Rogue', content_source_id: 3 }];
    return [];
  }),
}));

const wanderer = {
  name: 'The Wanderer',
  img: 'systems/pf2e/icons/default-icons/character.svg',
  system: {
    details: { gender: { value: 'He' }, level: { value: 2 } },
    attributes: { hp: { value: 17 } },
    resources: { heroPoints: { value: 1 } },
  },
  items: [
    { type: 'ancestry', name: 'Elf', system: { slug: 'elf' } },
    { type: 'heritage', name: 'Whisper Elf', system: { slug: 'whisper-elf' } },
    { type: 'background', name: 'Criminal', system: { slug: 'criminal' } },
    { type: 'class', name: 'Rogue', system: { slug: 'rogue' } },
  ],
};

describe('foundry identity seed', () => {
  it('reads embedded PF2e item types', () => {
    expect(foundryItemByType(wanderer, 'class')?.name).toBe('Rogue');
  });

  it('skips PF2e placeholder portraits and resolves custom art', () => {
    expect(resolveFoundryPortraitUrl('https://foundry.example', wanderer)).toBeUndefined();
    expect(
      resolveFoundryPortraitUrl('https://foundry.example', {
        ...wanderer,
        img: 'assets/wanderer.png',
      }),
    ).toBe('https://foundry.example/assets/wanderer.png');
  });

  it('maps ancestry, background, and class onto create-character fields', async () => {
    const seed = await buildFoundryIdentitySeed(wanderer, 'https://foundry.example');
    expect(seed.matched).toEqual({ ancestry: 'Elf', background: 'Criminal', class: 'Rogue' });
    expect(seed.details.ancestry?.id).toBe(7);
    expect(seed.details.background?.id).toBe(8);
    expect(seed.details.class?.id).toBe(9);
    expect(seed.hp_current).toBe(17);
    expect(seed.hero_points).toBe(1);
    expect(seed.details.info?.gender).toBe('He');
    const body = mergeFoundrySeedIntoCreateBody(
      { name: 'The Wanderer', level: 2, details: {}, meta_data: { reset_hp: true } },
      seed,
    );
    expect(body.operation_data).toEqual({ selections: {} });
    expect(body.content_sources).toEqual({ enabled: [3] });
  });

  it('builds an update-character patch with merged content sources', async () => {
    const seed = await buildFoundryIdentitySeed(wanderer, 'https://foundry.example');
    expect(hasFoundryIdentityContent(seed)).toBe(true);
    const patch = foundryIdentityUpdatePatch(seed, { content_sources: { enabled: [8, 7] } });
    expect(patch.content_sources).toEqual({ enabled: expect.arrayContaining([3, 8, 7]) });
    expect((patch.details as { ancestry?: { name: string } }).ancestry?.name).toBe('Elf');
    expect(patch.operation_data).toEqual({ selections: {} });
    expect(patch.hp_current).toBe(17);
  });
});