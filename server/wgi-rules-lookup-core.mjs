import { spawnSync } from 'node:child_process';

export const REVERSE_SQL = `
SELECT json_build_object(
  'sourceTable', m.source_table,
  'slug', e.pf2e_slug,
  'wgId', m.wg_id,
  'entryId', min(m.entry_id),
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

export const STAMP_SQL = `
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

export function parseJsonLines(text) {
  return String(text ?? '')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => JSON.parse(line));
}

export function queryVpsUnwh(sql, run = defaultRun) {
  return run(sql);
}

function defaultRun(sql) {
  const result = spawnSync(
    'ssh',
    ['-o', 'BatchMode=yes', 'vps-unwh', 'docker exec -i my-postgres psql -U postgres -d wgi_rules -v ON_ERROR_STOP=1 -At'],
    { input: sql, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 },
  );
  if (result.status !== 0) {
    throw new Error((result.stderr || result.stdout || `ssh exited ${result.status}`).trim());
  }
  return result.stdout;
}

export function loadReverseCatalog(run = defaultRun) {
  const rows = parseJsonLines(queryVpsUnwh(REVERSE_SQL, run));
  const stampLine = String(queryVpsUnwh(STAMP_SQL, run) ?? '').trim();
  const stamp = stampLine ? JSON.parse(stampLine) : null;
  return {
    source: 'vps-unwh',
    stale: false,
    stamp,
    rows,
  };
}

export function createWgiRulesLookup({ load = loadReverseCatalog, allowOrigins = [] } = {}) {
  let cache = null;
  let cacheAt = 0;
  const ttlMs = 30_000;

  async function catalog() {
    if (cache && Date.now() - cacheAt < ttlMs) return cache;
    cache = load();
    cacheAt = Date.now();
    return cache;
  }

  return {
    async handle(req, res) {
      const origin = req.headers.origin;
      if (origin && allowOrigins.includes(origin)) {
        res.setHeader('Access-Control-Allow-Origin', origin);
        res.setHeader('Vary', 'Origin');
      }
      if (req.method === 'OPTIONS') {
        res.writeHead(204);
        res.end();
        return;
      }
      const url = new URL(req.url ?? '/', 'http://127.0.0.1');
      if (req.method === 'GET' && url.pathname === '/api/wgi-rules/reverse') {
        try {
          const body = await catalog();
          res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify(body));
        } catch (error) {
          res.writeHead(503, { 'content-type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({ message: error instanceof Error ? error.message : 'Mapping lookup failed.' }));
        }
        return;
      }
      res.writeHead(404, { 'content-type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ message: 'Not found.' }));
    },
  };
}
