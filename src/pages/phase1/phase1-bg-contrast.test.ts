import { describe, expect, it } from 'vitest';
import {
  charRowVeilOpacityAt,
  compositeOver,
  contrastRatio,
  coverSampleRect,
  encounterVeilStops,
  fontToneForBackground,
  cssUrl,
  parseBackgroundPosition,
  parseCssColor,
  relativeLuminance,
  veilOpacityAt,
} from './phase1-bg-contrast';

describe('phase1 background font detector', () => {
  it('treats forest-dark pixels as needing light fonts', () => {
    expect(fontToneForBackground({ r: 28, g: 42, b: 30 })).toBe('light');
    expect(fontToneForBackground({ r: 13, g: 17, b: 20 })).toBe('light');
  });

  it('keeps dark fonts on light parchment and grey surfaces', () => {
    expect(fontToneForBackground({ r: 243, g: 234, b: 214 })).toBe('dark');
    expect(fontToneForBackground({ r: 179, g: 175, b: 166 })).toBe('dark');
  });

  it('composites a translucent light wash over dark art', () => {
    const washed = compositeOver(
      { r: 179, g: 175, b: 166, a: 0.4 },
      { r: 24, g: 36, b: 28, a: 1 },
    );
    expect(relativeLuminance(washed)).toBeLessThan(0.35);
    expect(fontToneForBackground(washed)).toBe('light');
  });

  it('keeps dark fonts when a row wash is mostly opaque over dark art', () => {
    const washed = compositeOver(
      { r: 179, g: 175, b: 166, a: 0.88 },
      { r: 24, g: 36, b: 28, a: 1 },
    );
    expect(fontToneForBackground(washed)).toBe('dark');
  });

  it('parses computed CSS colors used by translucent rows', () => {
    expect(parseCssColor('rgba(179, 175, 166, 0.4)')).toEqual({ r: 179, g: 175, b: 166, a: 0.4 });
    expect(parseCssColor('rgb(179 175 166 / 0.88)')).toEqual({ r: 179, g: 175, b: 166, a: 0.88 });
    expect(parseCssColor('#b3afa6')).toEqual({ r: 179, g: 175, b: 166, a: 1 });
    expect(parseCssColor('color(srgb 0.921569 0.882353 0.784314 / 0.82)')).toEqual({
      r: 0.921569 * 255,
      g: 0.882353 * 255,
      b: 0.784314 * 255,
      a: 0.82,
    });
  });

  it('reads the first artwork URL when a background value is concatenated', () => {
    const first = 'https://img.example/forest.jpg?w=740&q=80';
    expect(cssUrl(`url("${first}${first}")`)).toBe(first);
    expect(cssUrl(`url("${first}")`)).toBe(first);
  });

  it('reads cover positioning and veil stops used by campaign art', () => {
    expect(parseBackgroundPosition('center 30%')).toEqual({ x: 0.5, y: 0.3 });
    expect(veilOpacityAt(0.45, encounterVeilStops(false))).toBeCloseTo(0.55);
    expect(charRowVeilOpacityAt(0)).toBeCloseTo(0.88);
    const fit = coverSampleRect(1600, 900, 800, 600, 0.5, 0.3);
    expect(fit.drawWidth).toBeGreaterThanOrEqual(800);
    expect(fit.drawHeight).toBeGreaterThanOrEqual(600);
  });

  it('picks the higher-contrast font against mid greys', () => {
    const background = relativeLuminance({ r: 90, g: 90, b: 90 });
    const light = contrastRatio(background, relativeLuminance({ r: 243, g: 246, b: 247 }));
    const dark = contrastRatio(background, relativeLuminance({ r: 28, g: 26, b: 22 }));
    expect(fontToneForBackground({ r: 90, g: 90, b: 90 })).toBe(light >= dark ? 'light' : 'dark');
  });
});
