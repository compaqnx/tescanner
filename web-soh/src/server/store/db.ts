/**
 * Embedded SQLite database (Node's built-in node:sqlite: no native add-on).
 * One file, DATA_DIR/soh.db, holding access codes, settings, the event log
 * and the report history. Schema changes are numbered migrations.
 */
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

export type Db = DatabaseSync;
export type Row = Record<string, unknown>;

const MIGRATIONS: string[] = [
  `
  CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);

  CREATE TABLE access_codes (
    id INTEGER PRIMARY KEY,
    label TEXT NOT NULL,
    code_hash TEXT NOT NULL UNIQUE,
    hint TEXT NOT NULL,
    source TEXT NOT NULL DEFAULT 'admin',
    created_at INTEGER NOT NULL,
    expires_at INTEGER,
    max_uses INTEGER,
    uses INTEGER NOT NULL DEFAULT 0,
    last_used_at INTEGER,
    revoked_at INTEGER
  );

  CREATE TABLE events (
    id INTEGER PRIMARY KEY,
    ts INTEGER NOT NULL,
    level TEXT NOT NULL,
    type TEXT NOT NULL,
    message TEXT NOT NULL,
    code_id INTEGER,
    code_label TEXT,
    ip TEXT,
    data TEXT
  );
  CREATE INDEX events_ts ON events (ts);
  CREATE INDEX events_type_ts ON events (type, ts);

  CREATE TABLE reports (
    id TEXT PRIMARY KEY,
    ts INTEGER NOT NULL,
    code_id INTEGER,
    code_label TEXT,
    make TEXT,
    model TEXT,
    year INTEGER,
    vin TEXT,
    soh REAL,
    verdict TEXT NOT NULL,
    profile TEXT NOT NULL,
    transport TEXT NOT NULL,
    locale TEXT NOT NULL,
    report_json TEXT
  );
  CREATE INDEX reports_ts ON reports (ts);
  `,
];

/** Opens (and migrates) the database. dataDir ':memory:' gives a throwaway one (tests). */
export function openDatabase(dataDir: string): Db {
  let file = ':memory:';
  if (dataDir !== ':memory:') {
    mkdirSync(dataDir, { recursive: true });
    file = path.join(dataDir, 'soh.db');
  }
  const db = new DatabaseSync(file);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 3000; PRAGMA synchronous = NORMAL;');
  const { user_version: version } = db.prepare('PRAGMA user_version').get() as { user_version: number };
  for (let v = version; v < MIGRATIONS.length; v++) {
    db.exec('BEGIN');
    try {
      db.exec(MIGRATIONS[v]!);
      db.exec(`PRAGMA user_version = ${v + 1}`);
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }
  return db;
}

/** Path of the database file, or null for an in-memory one. */
export function databaseFile(dataDir: string): string | null {
  return dataDir === ':memory:' ? null : path.join(dataDir, 'soh.db');
}
