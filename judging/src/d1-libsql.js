// Makes a libSQL / Turso client look like Cloudflare D1, so the same Worker code runs on Vercel.
// Only the parts of the D1 API this app uses: prepare().bind().first()/all()/run(), and batch().

const norm = (v) => (v === undefined ? null : typeof v === 'boolean' ? (v ? 1 : 0) : v);

function rowsOf(rs) {
  return rs.rows.map((r) => Object.fromEntries(rs.columns.map((c, i) => [c, r[i]])));
}

export function d1(client) {
  class Statement {
    constructor(sql, args = []) {
      this.sql = sql;
      this.args = args;
    }
    bind(...args) {
      return new Statement(this.sql, args.map(norm));
    }
    toLibsql() {
      return { sql: this.sql, args: this.args };
    }
    async all() {
      const rs = await client.execute(this.toLibsql());
      return { results: rowsOf(rs), meta: { changes: rs.rowsAffected } };
    }
    async first() {
      return (await this.all()).results[0] ?? null;
    }
    async run() {
      const rs = await client.execute(this.toLibsql());
      return { results: rowsOf(rs), meta: { changes: rs.rowsAffected } };
    }
  }
  return {
    prepare: (sql) => new Statement(sql),
    // Runs every statement in one transaction, like D1's batch().
    async batch(statements) {
      const results = await client.batch(statements.map((s) => s.toLibsql()), 'write');
      return results.map((rs) => ({ results: rowsOf(rs), meta: { changes: rs.rowsAffected } }));
    },
  };
}
