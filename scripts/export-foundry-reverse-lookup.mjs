import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

const output = resolve(process.argv[2] ?? 'public/data/foundry-wg-reverse.json');
const sql = `
SELECT json_build_object(
  'sourceTable', m.source_table,
  'slug', e.pf2e_slug,
  'wgId', min(m.wg_id)
)
FROM wg_pf2e_catalog_matches m
JOIN pf2e_catalog_entries e ON e.entry_id = m.entry_id
WHERE m.status = 'active'
  AND e.pf2e_slug IS NOT NULL
  AND e.pf2e_slug <> ''
GROUP BY m.source_table, e.pf2e_slug
HAVING count(DISTINCT m.wg_id) = 1
ORDER BY m.source_table, e.pf2e_slug;
`;

const rows = execFileSync(
  'docker',
  ['exec', '-i', 'my-postgres', 'psql', '-U', 'appuser', '-d', 'wgi_rules', '-At', '-c', sql],
  { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 },
)
  .split(/\r?\n/)
  .filter(Boolean)
  .map((line) => JSON.parse(line));

mkdirSync(dirname(output), { recursive: true });
writeFileSync(output, `${JSON.stringify({ version: 1, rows })}\n`);
console.log(`Wrote ${rows.length} unique reverse rows to ${output}`);
