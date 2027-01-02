export const OLD_UI_ORIGIN = import.meta.env.VITE_OLD_UI_ORIGIN || 'http://localhost:5193';

export function phase0RedirectPath(pathname: string): string {
  return pathname.replace(/^\/phase0(?=$|\/)/, '/phase1');
}

export type OriginalSiteLocation = {
  section?: 'campaigns' | 'characters' | 'encounters' | 'homebrew';
  campaignId?: number | null;
  encounterId?: number | null;
  noteIndex?: number | null;
  viewingSettings?: boolean;
};

export function originalCampaignUrl(location: OriginalSiteLocation = {}): string {
  if (location.section === 'homebrew') return `${OLD_UI_ORIGIN}/homebrew`;
  if (location.section === 'characters') return `${OLD_UI_ORIGIN}/characters`;
  if (location.section === 'encounters') return `${OLD_UI_ORIGIN}/encounters`;
  if (!location.campaignId) return `${OLD_UI_ORIGIN}/campaigns`;
  const params = new URLSearchParams();
  if (location.viewingSettings) {
    params.set('tab', 'settings');
  } else if (location.noteIndex != null) {
    params.set('tab', 'notes');
  } else {
    params.set('tab', 'encounters');
    if (location.encounterId != null) params.set('encounter', String(location.encounterId));
  }
  return `${OLD_UI_ORIGIN}/campaign/${location.campaignId}?${params.toString()}`;
}
