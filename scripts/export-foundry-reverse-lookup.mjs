import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

const output = resolve(process.argv[2] ?? 'public/data/foundry-wg-reverse.json');
const sql = `
SELECT json_build_object(
  'sourceTable', m.source_table,
  'slug', e.pf2e_slug,
  'wgId', m.wg_id,
  'contentSourceId', (
    SELECT (s.row_data->>'content_source_id')::int
    FROM wg_keyword_snapshot s
    WHERE s.source_table = m.source_table AND s.wg_id = m.wg_id
  )
)
FROM wg_pf2e_catalog_matches m
JOIN pf2e_catalog_entries e ON e.entry_id = m.entry_id
WHERE m.status = 'active'
  AND e.pf2e_slug IS NOT NULL
  AND e.pf2e_slug <> ''
GROUP BY m.source_table, e.pf2e_slug, m.wg_id
ORDER BY m.source_table, e.pf2e_slug, m.wg_id;
`;

const stampSql = `
SELECT json_build_object(
  'pf2eVersion', (SELECT pf2e_version FROM pf2e_catalog_entries GROUP BY pf2e_version ORDER BY count(*) DESC LIMIT 1),
  'matchCatalogGeneratedAt', (SELECT created_at FROM match_catalog_snapshots ORDER BY created_at DESC LIMIT 1),
  'matchCatalogPf2eVersion', (SELECT pf2e_version FROM match_catalog_snapshots ORDER BY created_at DESC LIMIT 1),
  'wgSnapshotCapturedAt', (SELECT max(captured_at) FROM wg_keyword_snapshot),
  'uniqueReverseRows', (
    SELECT count(*) FROM (
      SELECT 1
      FROM wg_pf2e_catalog_matches m
      JOIN pf2e_catalog_entries e ON e.entry_id = m.entry_id
      WHERE m.status = 'active'
        AND e.pf2e_slug IS NOT NULL
        AND e.pf2e_slug <> ''
      GROUP BY m.source_table, e.pf2e_slug
    ) unique_rows
  )
);
`;

function query(statement) {
  return execFileSync(
    'docker',
    ['exec', '-i', 'my-postgres', 'psql', '-U', 'appuser', '-d', 'wgi_rules', '-At', '-c', statement],
    { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 },
  );
}

const rows = query(sql)
  .split(/\r?\n/)
  .filter(Boolean)
  .map((line) => JSON.parse(line));
const stampLine = query(stampSql).trim();
const stamp = stampLine ? JSON.parse(stampLine) : null;
const generatedAt = new Date().toISOString();

mkdirSync(dirname(output), { recursive: true });
writeFileSync(output, `${JSON.stringify({ version: 1, generatedAt, stamp, rows })}\n`);
console.log(`Wrote ${rows.length} reverse rows to ${output} at ${generatedAt}`);
