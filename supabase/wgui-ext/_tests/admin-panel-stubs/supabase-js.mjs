// Minimal in-memory Supabase stub for admin overlay tests (WGUI #123).
export const state = {
  users: {}, // bearer token -> auth user { id, is_anonymous? }
  authUsers: {}, // user_id -> { id, email }
  tables: {}, // table -> rows[]
  rpc: {}, // rpc name -> (args) => rows
  failTables: [],
  calls: [],
};

export function resetState() {
  state.users = {};
  state.authUsers = {};
  state.tables = {};
  state.rpc = {};
  state.failTables = [];
  state.calls = [];
}

const rowsFor = (table) => (state.tables[table] ??= []);

class Query {
  constructor(table) {
    this.table = table;
    this.filters = [];
    this.op = 'select';
    this.opts = {};
  }
  select(_cols, opts) { this.opts = opts ?? {}; return this; }
  insert(row) { this.op = 'insert'; this.payload = row; return this; }
  update(patch) { this.op = 'update'; this.payload = patch; return this; }
  eq(col, val) { this.filters.push((r) => r[col] === val); return this; }
  in(col, vals) { this.filters.push((r) => vals.includes(r[col])); return this; }
  is(col, val) { this.filters.push((r) => (r[col] ?? null) === val); return this; }
  ilike(col, val) { this.filters.push((r) => String(r[col] ?? '').toLowerCase() === String(val).toLowerCase()); return this; }
  gte(col, val) { this.filters.push((r) => String(r[col]) >= String(val)); return this; }
  lte(col, val) { this.filters.push((r) => String(r[col]) <= String(val)); return this; }
  gt(col, val) { this.filters.push((r) => r[col] > val); return this; }
  contains() { return this; }
  order() { return this; }
  limit() { return this; }
  run() {
    state.calls.push({ table: this.table, op: this.op });
    if (state.failTables.includes(this.table)) return { data: null, error: { message: 'stub failure' }, count: null };
    const rows = rowsFor(this.table);
    if (this.op === 'insert') {
      const row = { id: rows.length + 1, created_at: new Date().toISOString(), ...this.payload };
      rows.push(row);
      return { data: [row], error: null };
    }
    const hit = rows.filter((r) => this.filters.every((f) => f(r)));
    if (this.op === 'update') {
      for (const r of hit) Object.assign(r, this.payload);
      return { data: hit, error: null };
    }
    if (this.opts.head) return { data: null, error: null, count: hit.length };
    return { data: hit, error: null, count: hit.length };
  }
  maybeSingle() { const r = this.run(); return Promise.resolve({ data: r.data?.[0] ?? null, error: r.error }); }
  single() { return this.maybeSingle(); }
  then(res, rej) { return Promise.resolve(this.run()).then(res, rej); }
}

export function createClient(_url, key, opts) {
  const header = opts?.global?.headers?.Authorization ?? null;
  const token = header ? header.replace(/^Bearer /, '') : null;
  return {
    key,
    auth: {
      async getUser(t) {
        const user = state.users[t ?? token];
        return user ? { data: { user }, error: null } : { data: { user: null }, error: { status: 401, message: 'invalid JWT' } };
      },
      admin: {
        async getUserById(id) {
          const u = state.authUsers[id];
          return u ? { data: { user: u }, error: null } : { data: { user: null }, error: { message: 'not found' } };
        },
      },
    },
    from(table) { return new Query(table); },
    async rpc(name, args) {
      state.calls.push({ rpc: name, args });
      const fn = state.rpc[name];
      return fn ? { data: fn(args), error: null } : { data: null, error: { message: 'missing rpc ' + name } };
    },
  };
}
