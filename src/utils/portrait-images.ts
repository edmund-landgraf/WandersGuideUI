import { cloneDeep } from 'lodash-es';
import { legacyPortraits } from './legacy-portraits';
import { shippedPortraits, type ShippedPortrait } from './shipped-portraits';

export type { ShippedPortrait };

/** Legacy portraits/default URLs, then the files under public/portraits. */
export function getAllPortraitImages(): ShippedPortrait[] {
  const legacy = legacyPortraits.map((portrait) => ({ ...portrait, addedAt: Number.NaN }));
  return [...legacy, ...shippedPortraits.map((portrait) => ({ ...portrait }))];
}

export function getPortraitImageStore() {
  return { general: cloneDeep(getAllPortraitImages()) };
}
