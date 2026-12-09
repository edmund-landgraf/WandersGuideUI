/**
 * Reference implementation for issue #127:
 * Generate the portrait picker catalog from files under public/.
 *
 * This is intentionally kept as a small example. The production version can
 * move the same logic into a build script and import the generated module.
 */

import { readdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORTRAIT_DIR = path.join(ROOT, 'public', 'portraits', 'pf2e-generated');
const OUTPUT = path.join(ROOT, 'src', 'generated', 'pf2ePortraitCatalog.ts');
const SUPPORTED_EXTENSIONS = new Set(['.jpg', '.jpeg', '.png', '.webp']);

function displayName(fileName: string): string {
  return path
    .parse(fileName)
    .name
    .replace(/[-_]+/g, ' ')
    .replace(/\b\w/g, (letter) => letter.toUpperCase());
}

async function buildCatalog() {
  const files = (await readdir(PORTRAIT_DIR, { withFileTypes: true }))
    .filter((entry) => entry.isFile())
    .map((entry) => entry.name)
    .filter((fileName) => SUPPORTED_EXTENSIONS.has(path.extname(fileName).toLowerCase()))
    .sort((left, right) => left.localeCompare(right));

  const entries = files.map((fileName) => ({
    name: displayName(fileName),
    url: `/portraits/pf2e-generated/${encodeURIComponent(fileName)}`,
    source: 'Generated Pathfinder 2e' as const,
  }));

  const contents = `// Generated file. Do not edit by hand.
import type { ImageOption } from '@schemas/index';

export const generatedPf2ePortraits: ImageOption[] = ${JSON.stringify(entries, null, 2)};
`;
  await import('node:fs/promises').then(({ writeFile }) =>
    writeFile(OUTPUT, contents, 'utf8'),
  );
}

await buildCatalog();
