import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { loadContentPackage } from '../_wgui-export/content-package.ts';
import { createExportQueue } from '../_wgui-export/export-queue.ts';
import { serializeSlimExport } from '../_wgui-export/slim.ts';
import { isWorkerResourceLimitError, workerResourceLimitResponse, WORKER_RESOURCE_LIMIT } from '../_wgui-export/resource-limit.ts';

const TABLES = ['ancestry', 'background', 'class', 'ability_block', 'item', 'language', 'spell', 'trait',
  'creature', 'archetype', 'versatile_heritage', 'class_archetype', 'content_source'];

/** Fake PostgREST client: 104 enabled sources, rows with search vectors, server cap of 150 rows. */
function fakeClient() {
  const log: { table: string; column: string; ids: number[]; after: number | null; limit: number }[] = [];
  let active = 0;
  let maxActive = 0;
  const client = {
    from(table: string) {
      const q: any = { column: '', ids: [] as number[], after: null as number | null };
      q.select = () => q;
      q.in = (column: string, ids: number[]) => { q.column = column; q.ids = ids; return q; };
      q.gt = (_c: string, after: number) => { q.after = after; return q; };
      q.order = () => q;
      q.limit = async (limit: number) => {
        active++; maxActive = Math.max(maxActive, active);
        await new Promise((r) => setTimeout(r, 1));
        active--;
        log.push({ table, column: q.column, ids: q.ids, after: q.after, limit });
        const total = table === 'spell' ? 2731 : table === 'content_source' ? 105 : 40;
        const start = (q.after ?? 0) + 1;
        const end = Math.min(total, start + Math.min(150, limit) - 1);
        const data = Array.from({ length: Math.max(0, end - start + 1) }, (_, i) => ({
          id: start + i, name: table + ' ' + (start + i), content_source_id: 3 + ((start + i) % 104),
          search_tsv: 'vector ' + (start + i),
        }));
        return { data: JSON.parse(JSON.stringify(data)), error: null };
      };
      return q;
    },
  };
  return { client, log, peak: () => maxActive };
}

const enabled = Array.from({ length: 104 }, (_, i) => i + 3);

test('full/PDF package loads bounded pages one query at a time and keeps every column', async () => {
  const f = fakeClient();
  const pkg: any = await loadContentPackage(f.client as any, enabled, 'full');
  assert.equal(pkg.spells.length, 2731);
  assert.equal(pkg.sources.length, 105);
  assert.ok(pkg.spells.every((row: any) => typeof row.search_tsv === 'string'), 'full output keeps search_tsv');
  assert.equal(pkg.lookupTraits, pkg.traits);
  assert.deepEqual(pkg.defaultSources.PAGE, enabled);
  assert.equal(f.peak(), 1, 'no parallel catalog loads');
  assert.ok(f.log.every((entry) => entry.limit <= 200));
  assert.deepEqual([...new Set(f.log.map((e) => e.table))], TABLES);
  const sourceRead = f.log.find((e) => e.table === 'content_source')!;
  assert.equal(sourceRead.column, 'id');
  assert.equal(f.log.find((e) => e.table === 'spell')!.column, 'content_source_id');
});

test('slim package pages the same rows but drops search vectors', async () => {
  const full: any = await loadContentPackage(fakeClient().client as any, enabled, 'full');
  const slim: any = await loadContentPackage(fakeClient().client as any, enabled, 'slim');
  assert.deepEqual(slim.spells.map((r: any) => r.id), full.spells.map((r: any) => r.id));
  assert.ok(slim.spells.every((row: any) => !('search_tsv' in row)));
  const strip = (rows: any[]) => rows.map(({ search_tsv, ...rest }) => rest);
  for (const key of Object.keys(full).filter((k) => Array.isArray(full[k]))) {
    assert.deepEqual(strip(slim[key]), strip(full[key]), key);
  }
});

test('slim v4 projection is unchanged: homebrew catalog rows kept, others dropped', () => {
  const full = {
    version: 4,
    character: { id: 114 },
    content: {
      all_sources: [{ id: 3, user_id: null }, { id: 50, user_id: 'owner' }],
      all_spells: [{ id: 1, content_source_id: 3 }, { id: 2, content_source_id: 50 }],
      all_traits: [{ id: 9, content_source_id: 3 }],
      raw_data_dump: { variables: { A: 1 }, bonuses: {}, history: {} },
    },
  };
  assert.deepEqual(JSON.parse(serializeSlimExport(full)), {
    version: 4,
    character: { id: 114 },
    content: {
      all_sources: full.content.all_sources,
      all_spells: [{ id: 2, content_source_id: 50 }],
      raw_data_dump: { variables: { A: 1 } },
    },
    slim: { version: 1, dropped: { all_spells: 1, all_traits: 1, 'raw_data_dump.bonuses': 1, 'raw_data_dump.history': 1 } },
  });
});

test('no package cache is retained: packages are dropped after each queued export', async () => {
  const source = readFileSync(new URL('../_wgui-export/content-package.ts', import.meta.url), 'utf8');
  assert.doesNotMatch(source, /packageCache/);
  let held: unknown = 'unset';
  const enqueue = createExportQueue<unknown>((pkg) => { held = pkg; }, () => { held = undefined; });
  const a = await enqueue(async () => loadContentPackage(fakeClient().client as any, enabled, 'slim'), async () => held);
  assert.equal(held, undefined);
  const b = await enqueue(async () => loadContentPackage(fakeClient().client as any, [3], 'slim'), async () => held);
  assert.notEqual(a, b, 'each request loads its own package');
  assert.equal(held, undefined);
});

test('WORKER_RESOURCE_LIMIT is detected for catchable memory errors only', () => {
  assert.equal(isWorkerResourceLimitError(new RangeError('Array buffer allocation failed')), true);
  assert.equal(isWorkerResourceLimitError(new Error('memory limit reached for the worker')), true);
  assert.equal(isWorkerResourceLimitError('WorkerRequestCancelled: request has been cancelled by supervisor'), true);
  assert.equal(isWorkerResourceLimitError({ code: 'WORKER_RESOURCE_LIMIT' }), true);
  assert.equal(isWorkerResourceLimitError(new Error('You do not have access to this character')), false);
  assert.equal(isWorkerResourceLimitError(null), false);
});

test('WORKER_RESOURCE_LIMIT response has a structured error body', async () => {
  const res = workerResourceLimitResponse({ 'Access-Control-Allow-Origin': '*' });
  assert.equal(res.status, 546);
  assert.equal(res.headers.get('Content-Type'), 'application/json');
  assert.equal(res.headers.get('Access-Control-Allow-Origin'), '*');
  assert.deepEqual(await res.json(), {
    status: 'error',
    message: 'Character export exceeded the worker memory limit.',
    code: WORKER_RESOURCE_LIMIT,
  });
  const connect = readFileSync(new URL('../_wgui-export/connect-raw.ts', import.meta.url), 'utf8');
  assert.match(connect, /isWorkerResourceLimitError\(error\)[\s\S]*workerResourceLimitResponse/);
});
