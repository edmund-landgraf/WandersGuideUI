import { createServer } from 'node:http';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createWgiRulesLookup, loadReverseCatalog, parseJsonLines } from './wgi-rules-lookup-core.mjs';

test('parseJsonLines reads one object per line', () => {
  const rows = parseJsonLines('{"slug":"elf"}\n\n{"slug":"dwarf"}\n');
  assert.deepEqual(rows.map((row) => row.slug), ['elf', 'dwarf']);
});

test('loadReverseCatalog keeps unique reverse rows and the stamp', () => {
  const catalog = loadReverseCatalog((sql) => {
    if (sql.includes('uniqueReverseRows')) {
      return '{"pf2eVersion":"pf2e-8.7.2","matchCatalogGeneratedAt":"2026-12-22T03:42:11Z","matchCatalogPf2eVersion":"8.7.2","wgSnapshotCapturedAt":"2026-12-22T03:27:10Z","uniqueReverseRows":1}\n';
    }
    return '{"sourceTable":"ancestry","slug":"elf","wgId":7,"entryId":11}\n';
  });
  assert.equal(catalog.source, 'vps-unwh');
  assert.equal(catalog.stale, false);
  assert.equal(catalog.rows[0].wgId, 7);
  assert.equal(catalog.stamp.pf2eVersion, 'pf2e-8.7.2');
});

test('GET /api/wgi-rules/reverse returns the live catalog', async () => {
  const lookup = createWgiRulesLookup({
    load: () => ({
      source: 'vps-unwh',
      stale: false,
      stamp: { pf2eVersion: 'pf2e-8.7.2', uniqueReverseRows: 1 },
      rows: [{ sourceTable: 'item', slug: 'dagger', wgId: 12, entryId: 4 }],
    }),
  });
  const server = createServer((req, res) => lookup.handle(req, res));
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const response = await fetch(`http://127.0.0.1:${port}/api/wgi-rules/reverse`);
  const body = await response.json();
  server.close();
  assert.equal(response.status, 200);
  assert.equal(body.rows[0].slug, 'dagger');
  assert.equal(body.stamp.pf2eVersion, 'pf2e-8.7.2');
});
