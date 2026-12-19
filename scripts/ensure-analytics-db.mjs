// Creates Logflare's _supabase database on the existing stack Postgres.
// Runs inside wanderers-guide-db-1 so Compose does not leave a stopped
// analytics-db init container in the stack roll-up.

import { spawnSync } from 'node:child_process';

const dbContainer = process.env.WGUI_DB_CONTAINER ?? 'wanderers-guide-db-1';

function run(command, args, options = {}) {
  return spawnSync(command, args, { encoding: 'utf8', shell: false, ...options });
}

function dbHealthy() {
  const result = run('docker', [
    'inspect',
    '-f',
    '{{.State.Health.Status}}',
    dbContainer,
  ]);
  return result.status === 0 && result.stdout.trim() === 'healthy';
}

function waitForDb() {
  for (let i = 0; i < 30; i++) {
    if (dbHealthy()) return;
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1000);
  }
  console.error(`ensure-analytics-db: ${dbContainer} is not healthy.`);
  process.exit(1);
}

function psql(database, sql) {
  const result = run('docker', [
    'exec',
    dbContainer,
    'psql',
    '-U',
    'supabase_admin',
    '-d',
    database,
    '-v',
    'ON_ERROR_STOP=1',
    '-c',
    sql,
  ]);
  if (result.status !== 0) {
    console.error(result.stderr || result.stdout || 'psql failed');
    process.exit(result.status ?? 1);
  }
  return (result.stdout || '').trim();
}

waitForDb();

const exists = psql('postgres', "SELECT 1 FROM pg_database WHERE datname = '_supabase'");
if (!exists.includes('1')) {
  psql('postgres', 'CREATE DATABASE _supabase OWNER supabase_admin');
}
psql('_supabase', 'CREATE SCHEMA IF NOT EXISTS _analytics AUTHORIZATION supabase_admin');
