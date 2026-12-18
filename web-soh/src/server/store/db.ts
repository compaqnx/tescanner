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

  // 4 — basic marketplace support: EV diagnostic products and customer orders.
  `
  CREATE TABLE products (
    id TEXT PRIMARY KEY,
    slug TEXT NOT NULL UNIQUE,
    title TEXT NOT NULL,
    subtitle TEXT NOT NULL,
    description TEXT NOT NULL,
    category TEXT NOT NULL,
    price_cents INTEGER NOT NULL,
    currency TEXT NOT NULL DEFAULT 'EUR',
    stock INTEGER NOT NULL DEFAULT 0,
    image_key TEXT,
    image_data_url TEXT,
    active INTEGER NOT NULL DEFAULT 1,
    sort_order INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );
  CREATE INDEX products_active_sort ON products (active, sort_order, created_at);

  CREATE TABLE orders (
    id TEXT PRIMARY KEY,
    order_number TEXT NOT NULL UNIQUE,
    user_id INTEGER REFERENCES users (id) ON DELETE SET NULL,
    customer_name TEXT NOT NULL,
    customer_email TEXT NOT NULL,
    customer_phone TEXT NOT NULL,
    shipping_address TEXT NOT NULL,
    shipping_city TEXT NOT NULL,
    postal_code TEXT NOT NULL,
    notes TEXT,
    payment_method TEXT NOT NULL DEFAULT 'cod',
    items_json TEXT NOT NULL,
    total_cents INTEGER NOT NULL,
    currency TEXT NOT NULL DEFAULT 'EUR',
    status TEXT NOT NULL DEFAULT 'pending',
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );
  CREATE INDEX orders_created ON orders (created_at);
  CREATE INDEX orders_user ON orders (user_id, created_at);
  `,

  // 5 — extended visitor telemetry (coarse location country, device category, dwell duration, page views).
  `
  ALTER TABLE visits ADD COLUMN duration_ms INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE visits ADD COLUMN country TEXT;
  ALTER TABLE visits ADD COLUMN device TEXT NOT NULL DEFAULT 'unknown';
  ALTER TABLE visits ADD COLUMN page_views INTEGER NOT NULL DEFAULT 1;
  CREATE INDEX visits_country ON visits (country);
  `,

  // 6 — granular city/region/coordinates for OpenStreetMap visitor analytics (no IP stored).
  `
  ALTER TABLE visits ADD COLUMN region TEXT;
  ALTER TABLE visits ADD COLUMN city TEXT;
  ALTER TABLE visits ADD COLUMN lat REAL;
  ALTER TABLE visits ADD COLUMN lon REAL;
  CREATE INDEX visits_city ON visits (country, city);
  `,

  // 7 — post-scan feedback: community likes/support and issue reports (no VIN or IP stored).
  `
  CREATE TABLE scan_feedback (
    id TEXT PRIMARY KEY,
    ts INTEGER NOT NULL,
    kind TEXT NOT NULL,
    scan_id TEXT,
    category TEXT,
    message TEXT,
    contact_email TEXT,
    profile_id TEXT,
    make TEXT,
    model TEXT,
    year INTEGER,
    transport TEXT,
    soh REAL,
    verdict TEXT,
    locale TEXT NOT NULL DEFAULT 'en',
    status TEXT NOT NULL DEFAULT 'open',
    admin_note TEXT,
    updated_at INTEGER NOT NULL
  );
  CREATE INDEX scan_feedback_ts ON scan_feedback (ts DESC);
  CREATE INDEX scan_feedback_kind_status ON scan_feedback (kind, status, ts DESC);
  CREATE UNIQUE INDEX scan_feedback_like_scan ON scan_feedback (scan_id) WHERE kind = 'like' AND scan_id IS NOT NULL;
  `,

  // 8 — bot/non-human visit flags, traffic source attribution, and order shipping/FX breakdown.
  `
  ALTER TABLE visits ADD COLUMN is_bot INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE visits ADD COLUMN bot_kind TEXT;
  ALTER TABLE visits ADD COLUMN bot_label TEXT;
  ALTER TABLE visits ADD COLUMN source TEXT NOT NULL DEFAULT 'Direct';
  ALTER TABLE visits ADD COLUMN source_category TEXT NOT NULL DEFAULT 'direct';
  CREATE INDEX visits_bot ON visits (day, is_bot);
  CREATE INDEX visits_source ON visits (day, source_category, source);

  ALTER TABLE orders ADD COLUMN subtotal_cents INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE orders ADD COLUMN shipping_cents INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE orders ADD COLUMN fx_rate REAL;
  UPDATE orders SET subtotal_cents = total_cents WHERE subtotal_cents = 0 AND total_cents > 0;
  `,

  // 9 — user profile thumbnail (OAuth picture URL or user-uploaded square image data URL).
  `
  ALTER TABLE users ADD COLUMN avatar_url TEXT;
  `,

  // 10 — user-owned manual battery SOH measurements (multi-session logs + attached proof media).
  `
  CREATE TABLE manual_estimates (
    id TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    vin TEXT,
    vehicle_key TEXT NOT NULL,
    profile_id TEXT,
    vehicle_label TEXT NOT NULL,
    make TEXT,
    model TEXT,
    year INTEGER,
    original_usable_kwh REAL NOT NULL,
    odometer_km REAL,
    estimated_soh_pct REAL,
    confidence_low_pct REAL,
    confidence_high_pct REAL,
    margin_pct REAL,
    confidence_level TEXT NOT NULL,
    confidence_score INTEGER NOT NULL,
    verdict TEXT NOT NULL,
    session_count INTEGER NOT NULL DEFAULT 0,
    media_count INTEGER NOT NULL DEFAULT 0,
    measured_at INTEGER NOT NULL,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    input_json TEXT NOT NULL,
    result_json TEXT NOT NULL
  );
  CREATE INDEX manual_estimates_user_time ON manual_estimates (user_id, measured_at DESC);
  CREATE INDEX manual_estimates_user_vin ON manual_estimates (user_id, vin);
  CREATE INDEX manual_estimates_user_key ON manual_estimates (user_id, vehicle_key);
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
