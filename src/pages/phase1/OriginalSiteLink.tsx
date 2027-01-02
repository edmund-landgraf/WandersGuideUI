import { originalCampaignUrl, type OriginalSiteLocation } from './original-site';

export function OriginalSiteLink(location: OriginalSiteLocation) {
  const href = originalCampaignUrl(location);
  return (
    <a
      className='inline-flex h-8 items-center border border-p1-border px-3 text-[11px] font-semibold uppercase tracking-[0.06em] text-p1-text-muted transition hover:bg-p1-hover hover:text-p1-text'
      href={href}
      target='_blank'
      rel='noreferrer'
      title='Open the original site'
    >
      Original
    </a>
  );
}
