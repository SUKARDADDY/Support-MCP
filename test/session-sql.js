// The SQL side of a Session's or a Registry's storage for the tests, on node:sqlite, so the real statements run as they
// do on a Durable Object: a table that was never made, or that deleteAll() dropped, is an error to use.
import { DatabaseSync } from 'node:sqlite';

export function sessionSql() {
  const sqlite = new DatabaseSync(':memory:');
  const tables = () => sqlite.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all().map((r) => r.name);
  const rows = (table) => (tables().includes(table) ? sqlite.prepare(`SELECT rowid, * FROM ${table} ORDER BY rowid`).all().map((r) => ({ ...r })) : []);
  return {
    tables,
    // Every row of a table, or none when it does not exist.
    rows,
    // What ctx.storage.sql is.
    sql: {
      exec(query, ...args) {
        // A Durable Object refuses undefined; node:sqlite would too, with another message.
        for (const a of args) if (a === undefined) throw new Error('undefined is not a value a Durable Object binds');
        const st = sqlite.prepare(query);
        if (/^\s*SELECT\b/i.test(query)) {
          const found = st.all(...args).map((r) => ({ ...r }));
          return { toArray: () => found };
        }
        st.run(...args);
        return { toArray: () => [] };
      },
    },
    // What deleteAll() does to the SQL side: every table goes, and the counters of AUTOINCREMENT with them.
    drop() {
      for (const name of tables()) sqlite.exec(`DROP TABLE "${name}"`);
    },
  };
}
