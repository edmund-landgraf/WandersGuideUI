import { describe, expect, it } from 'vitest';
import { isOwnPortraitUrl, ownPortraitPath, sortPortraitTiles, type PortraitTile } from './phase1-portrait-library';

function tile(partial: Partial<PortraitTile> & Pick<PortraitTile, 'url'>): PortraitTile {
  return {
    name: partial.name ?? 'Portrait',
    url: partial.url,
    source: partial.source ?? 'Site',
    origin: partial.origin ?? 'shipped',
    addedAt: partial.addedAt ?? 0,
  };
}

describe('sortPortraitTiles', () => {
  const items = [
    tile({ name: 'Zed', url: '/portraits/zed.jpg', addedAt: 20 }),
    tile({ name: 'Ada', url: '/portraits/ada.jpg', addedAt: 10 }),
    tile({ name: 'Bea', url: '/portraits/bea.jpg' }),
  ];
  items[2].addedAt = undefined as unknown as number;

  it('keeps catalog order for default and neither', () => {
    expect(sortPortraitTiles(items, 'default', 'default').map((item) => item.name)).toEqual(['Zed', 'Ada', 'Bea']);
    expect(sortPortraitTiles(items, 'default', 'neither').map((item) => item.name)).toEqual(['Zed', 'Ada', 'Bea']);
  });

  it('sorts A through Z when asked', () => {
    expect(sortPortraitTiles(items, 'default', 'az').map((item) => item.name)).toEqual(['Ada', 'Bea', 'Zed']);
  });

  it('sorts by time and puts tiles without a time last', () => {
    expect(sortPortraitTiles(items, 'newest', 'neither').map((item) => item.name)).toEqual(['Zed', 'Ada', 'Bea']);
    expect(sortPortraitTiles(items, 'oldest', 'neither').map((item) => item.name)).toEqual(['Ada', 'Zed', 'Bea']);
  });

  it('breaks time ties with the name when A through Z is also on', () => {
    const tied = [
      tile({ name: 'Zed', url: '/z', addedAt: 5 }),
      tile({ name: 'Ada', url: '/a', addedAt: 5 }),
    ];
    expect(sortPortraitTiles(tied, 'newest', 'az').map((item) => item.name)).toEqual(['Ada', 'Zed']);
  });
});

describe('isOwnPortraitUrl', () => {
  const userId = 'user-1';

  it('accepts only this user folder in the portraits bucket', () => {
    expect(
      isOwnPortraitUrl('https://amba.example/storage/v1/object/public/portraits/user-1/abc.png', userId),
    ).toBe(true);
    expect(ownPortraitPath('https://amba.example/storage/v1/object/public/portraits/user-1/abc.png', userId)).toBe(
      'user-1/abc.png',
    );
  });

  it('rejects shipped files, other users, and portraits/default', () => {
    expect(isOwnPortraitUrl('/portraits/pf2e-generated/elf.jpg', userId)).toBe(false);
    expect(isOwnPortraitUrl('https://amba.example/storage/v1/object/public/portraits/other/abc.png', userId)).toBe(false);
    expect(
      isOwnPortraitUrl('https://api.wanderersguide.app/storage/v1/object/public/portraits/default/Fayden.jpg', userId),
    ).toBe(false);
    expect(isOwnPortraitUrl('/portraits/user-1/local.jpg', userId)).toBe(false);
  });
});
