export const FOUNDRY_ORIGIN_PRESETS = [
  { label: 'localhost:30000', value: 'http://localhost:30000' },
  { label: '127.0.0.1:30000', value: 'http://127.0.0.1:30000' },
  { label: 'foundry.unwhelm.net', value: 'https://foundry.unwhelm.net' },
] as const;

export const FOUNDRY_ORIGIN_CUSTOM = '__custom__';

export type FoundryOriginPreset =
  | (typeof FOUNDRY_ORIGIN_PRESETS)[number]['value']
  | typeof FOUNDRY_ORIGIN_CUSTOM;