import { readFileSync, readdirSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';

// Only the D1 and R2 methods used by lib/wall. All state lives in this local file.
export function localData(file) {
  const sql = new DatabaseSync(file);

  function transaction(work) {
    sql.exec('BEGIN IMMEDIATE');
    try {
      const result = work();
      sql.exec('COMMIT');
      return result;
    } catch (error) {
      sql.exec('ROLLBACK');
      throw error;
    }
  }

  const migrations = new URL('../drizzle/', import.meta.url);
  transaction(() => {
    sql.exec(`
      CREATE TABLE IF NOT EXISTS local_migrations (name TEXT PRIMARY KEY);
      CREATE TABLE IF NOT EXISTS local_objects (key TEXT PRIMARY KEY, bytes BLOB, type TEXT);
    `);
    const applied = sql.prepare('SELECT 1 FROM local_migrations WHERE name = ?');
    const record = sql.prepare('INSERT INTO local_migrations (name) VALUES (?)');
    for (const name of readdirSync(migrations).filter(name => name.endsWith('.sql')).sort()) {
      if (applied.get(name)) continue;
      sql.exec(readFileSync(new URL(name, migrations), 'utf8'));
      record.run(name);
    }
  });

  function prepare(query, params = []) {
    const statement = sql.prepare(query);
    return {
      bind: (...values) => prepare(query, values),
      async first(column) {
        const row = statement.get(...params);
        return column ? row?.[column] ?? null : row ?? null;
      },
      async all() {
        return { results: statement.all(...params) };
      },
      execute() {
        const { changes, lastInsertRowid } = statement.run(...params);
        return { meta: { changes, last_row_id: Number(lastInsertRowid) } };
      },
      async run() { return this.execute(); },
    };
  }

  return {
    DB: {
      prepare,
      async batch(queries) {
        return transaction(() => queries.map(query => query.execute()));
      },
    },
    BUCKET: {
      async put(key, bytes, { httpMetadata }) {
        sql.prepare('INSERT OR REPLACE INTO local_objects VALUES (?, ?, ?)')
          .run(key, bytes, httpMetadata.contentType);
      },
      async get(key) {
        const row = sql.prepare('SELECT bytes, type FROM local_objects WHERE key = ?').get(key);
        return row && { body: row.bytes, httpMetadata: { contentType: row.type } };
      },
    },
    // Restarting the local server invalidates pending codes, but preserves sessions.
    WALL_OTP_SECRET: crypto.randomUUID(),
  };
}
