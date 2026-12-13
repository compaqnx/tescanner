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
  `
  -- Personal accounts (car owners) next to the access codes (workshops).
  CREATE TABLE users (
    id INTEGER PRIMARY KEY,
    email TEXT NOT NULL UNIQUE,
    email_verified INTEGER NOT NULL DEFAULT 0,
    password_hash TEXT,
    name TEXT,
    locale TEXT,
    created_at INTEGER NOT NULL,
    last_seen_at INTEGER,
    -- Raised to end every session of this user (password change, "sign out everywhere").
    token_epoch INTEGER NOT NULL DEFAULT 1,
    blocked_at INTEGER
  );

  -- One row per external sign-in (Google, Apple) linked to an account.
  CREATE TABLE user_identities (
    id INTEGER PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    provider TEXT NOT NULL,
    subject TEXT NOT NULL,
    email TEXT,
    created_at INTEGER NOT NULL,
    UNIQUE (provider, subject)
  );
  CREATE INDEX user_identities_user ON user_identities (user_id);

  -- Single-use links: e-mail verification and password reset (only the hash is kept).
  CREATE TABLE user_tokens (
    id INTEGER PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    kind TEXT NOT NULL,
    token_hash TEXT NOT NULL UNIQUE,
    created_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL,
    used_at INTEGER
  );
  CREATE INDEX user_tokens_user ON user_tokens (user_id, kind);

  -- A public link to one car's battery history.
  CREATE TABLE passports (
    id INTEGER PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    slug TEXT NOT NULL UNIQUE,
    label TEXT,
    -- Either every report of one car (vin), or one single report.
    vin TEXT,
    report_id TEXT REFERENCES reports (id) ON DELETE CASCADE,
    show_vin INTEGER NOT NULL DEFAULT 1,
    show_cells INTEGER NOT NULL DEFAULT 1,
    created_at INTEGER NOT NULL,
    expires_at INTEGER,
    revoked_at INTEGER,
    views INTEGER NOT NULL DEFAULT 0,
    last_viewed_at INTEGER
  );
  CREATE INDEX passports_user ON passports (user_id);

  -- Daily visitor counts. No IP or user agent is stored: the key is a hash
  -- that cannot be traced back and changes every day.
  CREATE TABLE visits (
    day TEXT NOT NULL,
    visitor TEXT NOT NULL,
    kind TEXT NOT NULL,
    first_at INTEGER NOT NULL,
    last_at INTEGER NOT NULL,
    scans INTEGER NOT NULL DEFAULT 0,
    reports INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (day, visitor)
  );
  CREATE INDEX visits_day ON visits (day);

  ALTER TABLE reports ADD COLUMN user_id INTEGER REFERENCES users (id) ON DELETE SET NULL;
  CREATE INDEX reports_user ON reports (user_id, ts);
  CREATE INDEX reports_vin ON reports (vin);
  `,

  // 3 — when the car was actually read, which is not always when the scan
  // reached the server: a report can be sent later, or re-sent after the
  // operator types the VIN. Older rows keep the receive time (NULL here).
  `
  ALTER TABLE reports ADD COLUMN scanned_at INTEGER;
  CREATE INDEX reports_scanned ON reports (scanned_at);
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
  // Foreign keys are enforced so that deleting an account takes its identities,
  // tokens and passports with it (PRAGMA must be set outside a transaction).
  db.exec('PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 3000; PRAGMA synchronous = NORMAL; PRAGMA foreign_keys = ON;');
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
