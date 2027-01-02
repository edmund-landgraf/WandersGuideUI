import { describe, expect, it } from 'vitest';
import { OLD_UI_ORIGIN, originalCampaignUrl, phase0RedirectPath } from './original-site';

describe('original site links', () => {
  it('opens the original campaigns page for the workspace root', () => {
    expect(originalCampaignUrl()).toBe(`${OLD_UI_ORIGIN}/campaigns`);
  });

  it('preserves campaign tabs and encounter selection', () => {
    expect(originalCampaignUrl({ campaignId: 21, encounterId: 34 })).toBe(`${OLD_UI_ORIGIN}/campaign/21?tab=encounters&encounter=34`);
    expect(originalCampaignUrl({ campaignId: 21, viewingSettings: true })).toBe(`${OLD_UI_ORIGIN}/campaign/21?tab=settings`);
  });

  it('maps retired Phase 0 routes to the matching Phase 1 route', () => {
    expect(phase0RedirectPath('/phase0')).toBe('/phase1');
    expect(phase0RedirectPath('/phase0/campaign/21')).toBe('/phase1/campaign/21');
    expect(phase0RedirectPath('/phase0/campaign/21/encounters/34')).toBe('/phase1/campaign/21/encounters/34');
  });
});
