import { describe, expect, it } from 'vitest';
import {
  DEFAULT_SHOP_PAGE_STYLE,
  folderShopSheetVariant,
  resolveShopPageStyle,
  resolveShopUiChrome,
  shopPageStyleHomebrew,
  shopSheetVariant,
} from './shops-style';

describe('shops-style', () => {
  it('treats missing style as default modern chrome', () => {
    expect(resolveShopPageStyle(undefined)).toBe(DEFAULT_SHOP_PAGE_STYLE);
    expect(resolveShopPageStyle(null)).toBe(DEFAULT_SHOP_PAGE_STYLE);
    expect(shopSheetVariant(undefined)).toBe('modern');
    expect(shopPageStyleHomebrew(undefined)).toBe(false);
  });

  it('recognizes homebrew v3 and site (wgu)', () => {
    expect(resolveShopPageStyle('homebrew-v3')).toBe('homebrew-v3');
    expect(resolveShopPageStyle('wgu')).toBe('wgu');
    expect(shopSheetVariant('homebrew-v3')).toBe('homebrew');
    expect(shopSheetVariant('wgu')).toBe('wgu');
  });

  it('treats workspace UI chrome as a viewer preference', () => {
    expect(resolveShopUiChrome(undefined)).toBe('default');
    expect(resolveShopUiChrome('wgu')).toBe('wgu');
    expect(resolveShopUiChrome('homebrew-v3')).toBe('default');
  });

  it('picks a folder sheet variant by majority', () => {
    expect(folderShopSheetVariant([{ style: 'wgu' }, { style: 'wgu' }, { style: 'default' }])).toBe('wgu');
    expect(folderShopSheetVariant([{ style: 'homebrew-v3' }, { style: undefined }])).toBe('homebrew');
    expect(folderShopSheetVariant([{ style: 'wgu' }, { style: 'homebrew-v3' }])).toBe('modern');
  });
});