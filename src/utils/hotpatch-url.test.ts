import { describe, expect, it } from 'vitest';
import { cleanedHotPatchUrl, hotPatchIsApplied } from './hotpatch-url';

const shas = [
  '7f69af45ffd8867feb59dc08315680e3fca760a8',
  '20adb547c630279f80e48051aa9e88d182601a1f',
];

describe('hotpatch URL cleanup', () => {
  it('treats the deployed short sha and a cache-bust suffix as already applied', () => {
    expect(hotPatchIsApplied('20adb54', shas)).toBe(true);
    expect(hotPatchIsApplied('20adb54b', shas)).toBe(true);
    expect(hotPatchIsApplied('7f69af4', shas)).toBe(true);
  });

  it('leaves a patch that is not in this build', () => {
    expect(hotPatchIsApplied('fffffff', shas)).toBe(false);
    expect(
      cleanedHotPatchUrl('https://wgui.wandersguide.site/phase1/campaign/31?hotpatch=fffffff', shas)
    ).toBeNull();
  });

  it('strips an applied hotpatch and keeps the rest of the URL', () => {
    expect(
      cleanedHotPatchUrl(
        'https://wgui.wandersguide.site/phase1/campaign/31?hotpatch=20adb54b&tab=party',
        shas
      )
    ).toBe('/phase1/campaign/31?tab=party');
  });

  it('strips the leftover query when git history is unavailable', () => {
    expect(cleanedHotPatchUrl('https://wgui.wandersguide.site/phase1/campaign/31?hotpatch=20adb54b', [])).toBe(
      '/phase1/campaign/31'
    );
  });
});
