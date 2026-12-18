/**
 * Full database & additional data backup and snapshot restore engine.
 * Supports atomic SQLite snapshots (VACUUM INTO), full ZIP bundles containing
 * database + JSON exports (reports, passports, accounts, access codes, shop, logs),
 * named server-side snapshots under DATA_DIR/backups, and verified restore.
 */
import { createHash, randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { gunzipSync, gzipSync } from 'node:zlib';
import { z } from 'zod';
import { buildZip, readZip } from '../utils/zip.js';
import type { Db, Row } from './db.js';

export type SnapshotKind = 'manual' | 'pre-restore';

export interface SnapshotCounts {
  reports: number;
  passports: number;
  users: number;
  codes: number;
  products: number;
  orders: number;
  events: number;
  visits: number;
  feedback?: number;
}

export interface SnapshotSummary {
  id: string;
  label: string;
  kind: SnapshotKind;
  createdAt: number;
  sizeBytes: number;
  dbSizeBytes: number;
  counts: SnapshotCounts;
  schemaVersion: number;
}

export interface BackupTables {
  settings: Row[];
  access_codes: Row[];
  events: Row[];
  reports: Row[];
  users: Row[];
  user_identities: Row[];
  user_tokens: Row[];
  passports: Row[];
  visits: Row[];
  products: Row[];
  orders: Row[];
  scan_feedback: Row[];
  manual_estimates: Row[];
}

export interface BackupBundle {
  format: 'soh-backup-v1';
  id: string;
  label: string;
  kind: SnapshotKind;
  createdAt: number;
  schemaVersion: number;
  sha256: string;
  counts: SnapshotCounts;
  tables: BackupTables;
}

export class BackupError extends Error {
  constructor(
    readonly statusCode: number,
    message: string,
  ) {
    super(message);
  }
}

const SNAPSHOT_ID_RE = /^[a-zA-Z0-9_-]{4,80}$/;
const MAX_SNAPSHOTS_KEPT = 60;

const TABLE_SPECS: ReadonlyArray<{ name: keyof BackupTables; cols: readonly string[] }> = [
  { name: 'settings', cols: ['key', 'value'] },
  {
    name: 'access_codes',
    cols: ['id', 'label', 'code_hash', 'hint', 'source', 'created_at', 'expires_at', 'max_uses', 'uses', 'last_used_at', 'revoked_at'],
  },
  { name: 'events', cols: ['id', 'ts', 'level', 'type', 'message', 'code_id', 'code_label', 'ip', 'data'] },
  {
    name: 'reports',
    cols: ['id', 'ts', 'code_id', 'code_label', 'make', 'model', 'year', 'vin', 'soh', 'verdict', 'profile', 'transport', 'locale', 'report_json', 'user_id', 'scanned_at'],
  },
  {
    name: 'users',
    cols: ['id', 'email', 'email_verified', 'password_hash', 'name', 'locale', 'created_at', 'last_seen_at', 'token_epoch', 'blocked_at', 'avatar_url'],
  },
  { name: 'user_identities', cols: ['id', 'user_id', 'provider', 'subject', 'email', 'created_at'] },
  { name: 'user_tokens', cols: ['id', 'user_id', 'kind', 'token_hash', 'created_at', 'expires_at', 'used_at'] },
  {
    name: 'passports',
    cols: ['id', 'user_id', 'slug', 'label', 'vin', 'report_id', 'show_vin', 'show_cells', 'created_at', 'expires_at', 'revoked_at', 'views', 'last_viewed_at'],
  },
  {
    name: 'visits',
    cols: [
      'day',
      'visitor',
      'kind',
      'first_at',
      'last_at',
      'scans',
      'reports',
      'duration_ms',
      'country',
      'region',
      'city',
      'lat',
      'lon',
      'device',
      'page_views',
      'is_bot',
      'bot_kind',
      'bot_label',
      'source',
      'source_category',
    ],
  },
  {
    name: 'products',
    cols: [
      'id',
      'slug',
      'title',
      'subtitle',
      'description',
      'category',
      'price_cents',
      'currency',
      'stock',
      'image_key',
      'image_data_url',
      'active',
      'sort_order',
      'created_at',
      'updated_at',
    ],
  },
  {
    name: 'orders',
    cols: [
      'id',
      'order_number',
      'user_id',
      'customer_name',
      'customer_email',
      'customer_phone',
      'shipping_address',
      'shipping_city',
      'postal_code',
      'notes',
      'payment_method',
      'items_json',
      'subtotal_cents',
      'shipping_cents',
      'total_cents',
      'currency',
      'fx_rate',
      'status',
      'created_at',
      'updated_at',
    ],
  },
  {
    name: 'scan_feedback',
    cols: [
      'id',
      'ts',
      'kind',
      'scan_id',
      'category',
      'message',
      'contact_email',
      'profile_id',
      'make',
      'model',
      'year',
      'transport',
      'soh',
      'verdict',
      'locale',
      'status',
      'admin_note',
      'updated_at',
    ],
  },
  {
    name: 'manual_estimates',
    cols: [
      'id',
      'user_id',
      'vin',
      'vehicle_key',
      'profile_id',
      'vehicle_label',
      'make',
      'model',
      'year',
      'original_usable_kwh',
      'odometer_km',
      'estimated_soh_pct',
      'confidence_low_pct',
      'confidence_high_pct',
      'margin_pct',
      'confidence_level',
      'confidence_score',
      'verdict',
      'session_count',
      'media_count',
      'measured_at',
      'created_at',
      'updated_at',
      'input_json',
      'result_json',
    ],
  },
];

// Delete children before parents to keep foreign keys orderly.
const DELETE_ORDER: ReadonlyArray<keyof BackupTables> = [
  'scan_feedback',
  'manual_estimates',
  'passports',
  'orders',
  'products',
  'user_tokens',
  'user_identities',
  'reports',
  'events',
  'access_codes',
  'users',
  'visits',
  'settings',
];

const INSERT_ORDER: ReadonlyArray<keyof BackupTables> = [
  'settings',
  'access_codes',
  'users',
  'user_identities',
  'user_tokens',
  'reports',
  'passports',
  'manual_estimates',
  'events',
  'visits',
  'products',
  'orders',
  'scan_feedback',
];

const RowArraySchema = z.array(z.record(z.string(), z.union([z.string(), z.number(), z.null()])));

const BackupTablesSchema = z.object({
  settings: RowArraySchema,
  access_codes: RowArraySchema,
  events: RowArraySchema,
  reports: RowArraySchema,
  users: RowArraySchema,
  user_identities: RowArraySchema,
  user_tokens: RowArraySchema,
  passports: RowArraySchema,
  visits: RowArraySchema,
  products: RowArraySchema.default([]),
  orders: RowArraySchema.default([]),
  scan_feedback: RowArraySchema.default([]),
  manual_estimates: RowArraySchema.default([]),
});

const BackupBundleSchema = z.object({
  format: z.literal('soh-backup-v1'),
  id: z.string().min(1).max(120).optional(),
  label: z.string().max(120).optional(),
  kind: z.enum(['manual', 'pre-restore']).optional(),
  createdAt: z.number().int().nonnegative(),
  schemaVersion: z.number().int().min(1).default(4),
  sha256: z.string().optional(),
  tables: BackupTablesSchema,
});

function countsOf(tables: BackupTables): SnapshotCounts {
  return {
    reports: tables.reports.length,
    passports: tables.passports.length,
    users: tables.users.length,
    codes: tables.access_codes.length,
    products: tables.products.length,
    orders: tables.orders.length,
    events: tables.events.length,
    visits: tables.visits.length,
    feedback: tables.scan_feedback.length,
  };
}

function digestTables(tables: BackupTables): string {
  return createHash('sha256').update(JSON.stringify(tables)).digest('hex');
}

function resolveColumnValue(tableName: keyof BackupTables, col: string, value: unknown, row?: Row): string | number | null {
  if (value !== undefined && value !== null) return value as string | number;
  if (tableName === 'visits') {
    if (col === 'duration_ms') return 0;
    if (col === 'device') return 'unknown';
    if (col === 'page_views') return 1;
    if (col === 'is_bot') return 0;
    if (col === 'source') return 'Direct';
    if (col === 'source_category') return 'direct';
  }
  if (tableName === 'orders') {
    if (col === 'subtotal_cents') {
      const total = row?.total_cents;
      return typeof total === 'number' ? total : 0;
    }
    if (col === 'shipping_cents') return 0;
  }
  return null;
}

function makeSchemaAndDataDb(filePath: string, bundle: BackupBundle): void {
  const target = new DatabaseSync(filePath);
  try {
    target.exec(`
      CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
      CREATE TABLE access_codes (
        id INTEGER PRIMARY KEY, label TEXT NOT NULL, code_hash TEXT NOT NULL UNIQUE, hint TEXT NOT NULL,
        source TEXT NOT NULL DEFAULT 'admin', created_at INTEGER NOT NULL, expires_at INTEGER, max_uses INTEGER,
        uses INTEGER NOT NULL DEFAULT 0, last_used_at INTEGER, revoked_at INTEGER
      );
      CREATE TABLE events (
        id INTEGER PRIMARY KEY, ts INTEGER NOT NULL, level TEXT NOT NULL, type TEXT NOT NULL,
        message TEXT NOT NULL, code_id INTEGER, code_label TEXT, ip TEXT, data TEXT
      );
      CREATE INDEX events_ts ON events (ts);
      CREATE INDEX events_type_ts ON events (type, ts);
      CREATE TABLE users (
        id INTEGER PRIMARY KEY, email TEXT NOT NULL UNIQUE, email_verified INTEGER NOT NULL DEFAULT 0,
        password_hash TEXT, name TEXT, locale TEXT, created_at INTEGER NOT NULL, last_seen_at INTEGER,
        token_epoch INTEGER NOT NULL DEFAULT 1, blocked_at INTEGER, avatar_url TEXT
      );
      CREATE TABLE user_identities (
        id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
        provider TEXT NOT NULL, subject TEXT NOT NULL, email TEXT, created_at INTEGER NOT NULL, UNIQUE (provider, subject)
      );
      CREATE INDEX user_identities_user ON user_identities (user_id);
      CREATE TABLE user_tokens (
        id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
        kind TEXT NOT NULL, token_hash TEXT NOT NULL UNIQUE, created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL, used_at INTEGER
      );
      CREATE INDEX user_tokens_user ON user_tokens (user_id, kind);
      CREATE TABLE reports (
        id TEXT PRIMARY KEY, ts INTEGER NOT NULL, code_id INTEGER, code_label TEXT, make TEXT, model TEXT,
        year INTEGER, vin TEXT, soh REAL, verdict TEXT NOT NULL, profile TEXT NOT NULL, transport TEXT NOT NULL,
        locale TEXT NOT NULL, report_json TEXT, user_id INTEGER REFERENCES users (id) ON DELETE SET NULL, scanned_at INTEGER
      );
      CREATE INDEX reports_ts ON reports (ts);
      CREATE INDEX reports_user ON reports (user_id, ts);
      CREATE INDEX reports_vin ON reports (vin);
      CREATE INDEX reports_scanned ON reports (scanned_at);
      CREATE TABLE passports (
        id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
        slug TEXT NOT NULL UNIQUE, label TEXT, vin TEXT, report_id TEXT REFERENCES reports (id) ON DELETE CASCADE,
        show_vin INTEGER NOT NULL DEFAULT 1, show_cells INTEGER NOT NULL DEFAULT 1, created_at INTEGER NOT NULL,
        expires_at INTEGER, revoked_at INTEGER, views INTEGER NOT NULL DEFAULT 0, last_viewed_at INTEGER
      );
      CREATE INDEX passports_user ON passports (user_id);
      CREATE TABLE visits (
        day TEXT NOT NULL, visitor TEXT NOT NULL, kind TEXT NOT NULL, first_at INTEGER NOT NULL,
        last_at INTEGER NOT NULL, scans INTEGER NOT NULL DEFAULT 0, reports INTEGER NOT NULL DEFAULT 0,
        duration_ms INTEGER NOT NULL DEFAULT 0, country TEXT, region TEXT, city TEXT, lat REAL, lon REAL,
        device TEXT NOT NULL DEFAULT 'unknown', page_views INTEGER NOT NULL DEFAULT 1,
        is_bot INTEGER NOT NULL DEFAULT 0, bot_kind TEXT, bot_label TEXT,
        source TEXT NOT NULL DEFAULT 'Direct', source_category TEXT NOT NULL DEFAULT 'direct',
        PRIMARY KEY (day, visitor)
      );
      CREATE INDEX visits_day ON visits (day);
      CREATE INDEX visits_country ON visits (country);
      CREATE INDEX visits_city ON visits (country, city);
      CREATE INDEX visits_bot ON visits (day, is_bot);
      CREATE INDEX visits_source ON visits (day, source_category, source);
      CREATE TABLE products (
        id TEXT PRIMARY KEY, slug TEXT NOT NULL UNIQUE, title TEXT NOT NULL, subtitle TEXT NOT NULL,
        description TEXT NOT NULL, category TEXT NOT NULL, price_cents INTEGER NOT NULL, currency TEXT NOT NULL DEFAULT 'EUR',
        stock INTEGER NOT NULL DEFAULT 0, image_key TEXT, image_data_url TEXT, active INTEGER NOT NULL DEFAULT 1,
        sort_order INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
      );
      CREATE INDEX products_active_sort ON products (active, sort_order, created_at);
      CREATE TABLE orders (
        id TEXT PRIMARY KEY, order_number TEXT NOT NULL UNIQUE, user_id INTEGER REFERENCES users (id) ON DELETE SET NULL,
        customer_name TEXT NOT NULL, customer_email TEXT NOT NULL, customer_phone TEXT NOT NULL,
        shipping_address TEXT NOT NULL, shipping_city TEXT NOT NULL, postal_code TEXT NOT NULL,
        notes TEXT, payment_method TEXT NOT NULL DEFAULT 'cod', items_json TEXT NOT NULL,
        subtotal_cents INTEGER NOT NULL DEFAULT 0, shipping_cents INTEGER NOT NULL DEFAULT 0,
        total_cents INTEGER NOT NULL, currency TEXT NOT NULL DEFAULT 'EUR', fx_rate REAL, status TEXT NOT NULL DEFAULT 'pending',
        created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
      );
      CREATE INDEX orders_created ON orders (created_at);
      CREATE INDEX orders_user ON orders (user_id, created_at);
      CREATE TABLE scan_feedback (
        id TEXT PRIMARY KEY, ts INTEGER NOT NULL, kind TEXT NOT NULL, scan_id TEXT, category TEXT,
        message TEXT, contact_email TEXT, profile_id TEXT, make TEXT, model TEXT, year INTEGER,
        transport TEXT, soh REAL, verdict TEXT, locale TEXT NOT NULL DEFAULT 'en',
        status TEXT NOT NULL DEFAULT 'open', admin_note TEXT, updated_at INTEGER NOT NULL
      );
      CREATE INDEX scan_feedback_ts ON scan_feedback (ts DESC);
      CREATE INDEX scan_feedback_kind_status ON scan_feedback (kind, status, ts DESC);
      CREATE UNIQUE INDEX scan_feedback_like_scan ON scan_feedback (scan_id) WHERE kind = 'like' AND scan_id IS NOT NULL;
      CREATE TABLE manual_estimates (
        id TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
        vin TEXT, vehicle_key TEXT NOT NULL, profile_id TEXT, vehicle_label TEXT NOT NULL,
        make TEXT, model TEXT, year INTEGER, original_usable_kwh REAL NOT NULL, odometer_km REAL,
        estimated_soh_pct REAL, confidence_low_pct REAL, confidence_high_pct REAL, margin_pct REAL,
        confidence_level TEXT NOT NULL, confidence_score INTEGER NOT NULL, verdict TEXT NOT NULL,
        session_count INTEGER NOT NULL DEFAULT 0, media_count INTEGER NOT NULL DEFAULT 0,
        measured_at INTEGER NOT NULL, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
        input_json TEXT NOT NULL, result_json TEXT NOT NULL
      );
      CREATE INDEX manual_estimates_user_time ON manual_estimates (user_id, measured_at DESC);
      CREATE INDEX manual_estimates_user_vin ON manual_estimates (user_id, vin);
      CREATE INDEX manual_estimates_user_key ON manual_estimates (user_id, vehicle_key);
    `);
    target.exec(`PRAGMA user_version = ${Math.max(10, Number(bundle.schemaVersion) || 10)}`);
    target.exec('BEGIN');
    for (const tableName of INSERT_ORDER) {
      const spec = TABLE_SPECS.find((s) => s.name === tableName)!;
      const rows = bundle.tables[tableName];
      if (!rows.length) continue;
      const placeholders = spec.cols.map(() => '?').join(', ');
      const stmt = target.prepare(`INSERT INTO ${tableName} (${spec.cols.join(', ')}) VALUES (${placeholders})`);
      for (const row of rows) {
        stmt.run(...spec.cols.map((col) => resolveColumnValue(tableName, col, row[col], row)));
      }
    }
    target.exec('COMMIT');
  } finally {
    if (target.isOpen) target.close();
  }
}

function readBundleFromDb(sourceDb: Db, meta: { id: string; label: string; kind: SnapshotKind; createdAt?: number }): BackupBundle {
  const versionRow = sourceDb.prepare('PRAGMA user_version').get() as { user_version: number } | undefined;
  const existingTables = new Set(
    (sourceDb.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as Array<{ name: string }>).map((r) => r.name),
  );
  for (const required of ['settings', 'access_codes', 'reports', 'users', 'passports']) {
    if (!existingTables.has(required)) {
      throw new BackupError(400, `Invalid SQLite backup: missing table "${required}"`);
    }
  }

  const tables = {} as BackupTables;
  for (const spec of TABLE_SPECS) {
    if (!existingTables.has(spec.name)) {
      tables[spec.name] = [];
      continue;
    }
    const existingCols = new Set(
      (sourceDb.prepare(`PRAGMA table_info(${spec.name})`).all() as Array<{ name: string }>).map((c) => c.name),
    );
    const rows = sourceDb.prepare(`SELECT * FROM ${spec.name}`).all() as Row[];
    tables[spec.name] = rows.map((row) => {
      const clean: Row = {};
      for (const col of spec.cols) {
        clean[col] = existingCols.has(col) ? resolveColumnValue(spec.name, col, row[col], row) : resolveColumnValue(spec.name, col, null, row);
      }
      return clean;
    });
  }

  const createdAt = meta.createdAt ?? Date.now();
  return {
    format: 'soh-backup-v1',
    id: meta.id,
    label: meta.label,
    kind: meta.kind,
    createdAt,
    schemaVersion: Number(versionRow?.user_version ?? 8) || 8,
    sha256: digestTables(tables),
    counts: countsOf(tables),
    tables,
  };
}

interface StoredSnapshot {
  summary: SnapshotSummary;
  bundle: BackupBundle;
}

export class BackupStore {
  private readonly backupsDir: string | null;
  private readonly memorySnapshots = new Map<string, { summary: SnapshotSummary; gzBundle: Buffer }>();

  constructor(
    private readonly db: Db,
    dataDir: string,
    private readonly onRestored?: () => void,
  ) {
    if (dataDir === ':memory:') {
      this.backupsDir = null;
    } else {
      this.backupsDir = path.resolve(dataDir, 'backups');
      mkdirSync(this.backupsDir, { recursive: true });
    }
  }

  private safeFile(fileName: string): string {
    if (!this.backupsDir) throw new Error('backupsDir unavailable in memory mode');
    const resolved = path.resolve(this.backupsDir, fileName);
    if (!resolved.startsWith(this.backupsDir + path.sep)) {
      throw new BackupError(400, 'invalid snapshot identifier');
    }
    return resolved;
  }

  private assertValidId(id: string): string {
    if (!SNAPSHOT_ID_RE.test(id)) throw new BackupError(400, 'invalid snapshot identifier');
    return id;
  }

  private vacuumDbBuffer(bundle?: BackupBundle): Buffer {
    const tmpBase = this.backupsDir ?? os.tmpdir();
    const tmpFile = path.join(tmpBase, `.tmp-soh-${Date.now()}-${randomBytes(4).toString('hex')}.db`);
    try {
      if (bundle) {
        makeSchemaAndDataDb(tmpFile, bundle);
      } else {
        try {
          this.db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
        } catch {
          // ignore on in-memory databases
        }
        const escaped = tmpFile.replace(/'/g, "''");
        this.db.exec(`VACUUM INTO '${escaped}'`);
      }
      return readFileSync(tmpFile);
    } finally {
      rmSync(tmpFile, { force: true });
    }
  }

  private pruneOldSnapshots(): void {
    const all = this.listSnapshots();
    if (all.length <= MAX_SNAPSHOTS_KEPT) return;
    for (const stale of all.slice(MAX_SNAPSHOTS_KEPT)) {
      this.deleteSnapshot(stale.id);
    }
  }

  /** Captures a point-in-time snapshot of the full SQLite database and all tables. */
  createSnapshot(label = '', kind: SnapshotKind = 'manual'): SnapshotSummary {
    const now = Date.now();
    const id = `snap-${now}-${randomBytes(3).toString('hex')}`;
    const cleanLabel = label.trim().slice(0, 80) || (kind === 'pre-restore' ? 'Pre-restore safety snapshot' : `Snapshot ${new Date(now).toISOString().slice(0, 16).replace('T', ' ')}`);

    const bundle = readBundleFromDb(this.db, { id, label: cleanLabel, kind, createdAt: now });
    const gz = gzipSync(Buffer.from(JSON.stringify(bundle), 'utf8'));

    let dbSizeBytes = 0;
    if (this.backupsDir) {
      const dbPath = this.safeFile(`${id}.db`);
      const gzPath = this.safeFile(`${id}.json.gz`);
      try {
        this.db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
      } catch {
        // ignore if unavailable
      }
      const escaped = dbPath.replace(/'/g, "''");
      this.db.exec(`VACUUM INTO '${escaped}'`);
      dbSizeBytes = statSync(dbPath).size;
      writeFileSync(gzPath, gz);
    } else {
      dbSizeBytes = gz.length;
    }

    const summary: SnapshotSummary = {
      id,
      label: cleanLabel,
      kind,
      createdAt: now,
      sizeBytes: gz.length,
      dbSizeBytes,
      counts: bundle.counts,
      schemaVersion: bundle.schemaVersion,
    };

    if (!this.backupsDir) {
      this.memorySnapshots.set(id, { summary, gzBundle: gz });
    }
    this.pruneOldSnapshots();
    return summary;
  }

  listSnapshots(): SnapshotSummary[] {
    if (!this.backupsDir) {
      return [...this.memorySnapshots.values()].map((entry) => entry.summary).sort((a, b) => b.createdAt - a.createdAt);
    }

    const files = readdirSync(this.backupsDir).filter((f) => f.endsWith('.json.gz') && !f.startsWith('.tmp-'));
    const summaries: SnapshotSummary[] = [];
    for (const file of files) {
      const id = file.slice(0, -'.json.gz'.length);
      if (!SNAPSHOT_ID_RE.test(id)) continue;
      try {
        const gzPath = this.safeFile(file);
        const dbPath = this.safeFile(`${id}.db`);
        const raw = gunzipSync(readFileSync(gzPath));
        const parsed = BackupBundleSchema.parse(JSON.parse(raw.toString('utf8')));
        const tables: BackupTables = { ...parsed.tables };
        summaries.push({
          id,
          label: parsed.label || id,
          kind: parsed.kind ?? 'manual',
          createdAt: parsed.createdAt,
          sizeBytes: statSync(gzPath).size,
          dbSizeBytes: existsSync(dbPath) ? statSync(dbPath).size : 0,
          counts: countsOf(tables),
          schemaVersion: parsed.schemaVersion,
        });
      } catch {
        // skip unreadable/partial backup entries
      }
    }
    return summaries.sort((a, b) => b.createdAt - a.createdAt);
  }

  private loadSnapshot(id: string): StoredSnapshot | null {
    this.assertValidId(id);
    if (!this.backupsDir) {
      const mem = this.memorySnapshots.get(id);
      if (!mem) return null;
      const parsed = JSON.parse(gunzipSync(mem.gzBundle).toString('utf8')) as BackupBundle;
      return { summary: mem.summary, bundle: parsed };
    }

    const gzPath = this.safeFile(`${id}.json.gz`);
    if (!existsSync(gzPath)) return null;
    const dbPath = this.safeFile(`${id}.db`);
    const bundle = JSON.parse(gunzipSync(readFileSync(gzPath)).toString('utf8')) as BackupBundle;
    return {
      summary: {
        id,
        label: bundle.label || id,
        kind: bundle.kind ?? 'manual',
        createdAt: bundle.createdAt,
        sizeBytes: statSync(gzPath).size,
        dbSizeBytes: existsSync(dbPath) ? statSync(dbPath).size : 0,
        counts: countsOf(bundle.tables),
        schemaVersion: bundle.schemaVersion,
      },
      bundle,
    };
  }

  deleteSnapshot(id: string): boolean {
    this.assertValidId(id);
    if (!this.backupsDir) {
      return this.memorySnapshots.delete(id);
    }
    const gzPath = this.safeFile(`${id}.json.gz`);
    const dbPath = this.safeFile(`${id}.db`);
    const hadAny = existsSync(gzPath) || existsSync(dbPath);
    rmSync(gzPath, { force: true });
    rmSync(dbPath, { force: true });
    return hadAny;
  }

  /** Builds a ZIP archive containing database.sqlite + organized JSON files for reports, passports, users, etc. */
  exportBackupArchive(snapshotId?: string): { filename: string; buffer: Buffer } {
    let bundle: BackupBundle;
    let dbBytes: Buffer;

    if (snapshotId) {
      const snap = this.loadSnapshot(snapshotId);
      if (!snap) throw new BackupError(404, 'snapshot not found');
      bundle = snap.bundle;
      if (this.backupsDir) {
        const dbPath = this.safeFile(`${snap.summary.id}.db`);
        dbBytes = existsSync(dbPath) ? readFileSync(dbPath) : this.vacuumDbBuffer(bundle);
      } else {
        dbBytes = this.vacuumDbBuffer(bundle);
      }
    } else {
      const now = Date.now();
      bundle = readBundleFromDb(this.db, {
        id: `live-${now}`,
        label: 'Live export',
        kind: 'manual',
        createdAt: now,
      });
      dbBytes = this.vacuumDbBuffer();
    }

    const mtime = new Date(bundle.createdAt);
    const jsonEntry = (entryPath: string, data: unknown) => ({
      path: entryPath,
      data: Buffer.from(JSON.stringify(data, null, 2), 'utf8'),
      mtime,
    });

    const manifest = {
      format: bundle.format,
      id: bundle.id,
      label: bundle.label,
      kind: bundle.kind,
      createdAt: bundle.createdAt,
      schemaVersion: bundle.schemaVersion,
      sha256: bundle.sha256,
      counts: bundle.counts,
    };

    const archive = buildZip([
      { path: 'database.sqlite', data: dbBytes, mtime },
      jsonEntry('manifest.json', manifest),
      jsonEntry('data/settings.json', bundle.tables.settings),
      jsonEntry('data/access-codes.json', bundle.tables.access_codes),
      jsonEntry('data/reports.json', bundle.tables.reports),
      jsonEntry('data/passports.json', bundle.tables.passports),
      jsonEntry('data/users.json', {
        users: bundle.tables.users,
        user_identities: bundle.tables.user_identities,
        user_tokens: bundle.tables.user_tokens,
      }),
      jsonEntry('data/marketplace.json', {
        products: bundle.tables.products,
        orders: bundle.tables.orders,
      }),
      jsonEntry('data/events.json', bundle.tables.events),
      jsonEntry('data/visits.json', bundle.tables.visits),
      jsonEntry('data/feedback.json', bundle.tables.scan_feedback),
    ]);

    const stamp = new Date(bundle.createdAt).toISOString().slice(0, 19).replace(/[:T]/g, '-');
    return { filename: `soh-backup-${stamp}.zip`, buffer: archive };
  }

  /** Exports a raw consistent SQLite .db file (either from a saved snapshot or live DB). */
  exportSqliteFile(snapshotId?: string): { filename: string; buffer: Buffer } {
    if (snapshotId) {
      const snap = this.loadSnapshot(snapshotId);
      if (!snap) throw new BackupError(404, 'snapshot not found');
      const stamp = new Date(snap.summary.createdAt).toISOString().slice(0, 19).replace(/[:T]/g, '-');
      if (this.backupsDir) {
        const dbPath = this.safeFile(`${snap.summary.id}.db`);
        if (existsSync(dbPath)) {
          return { filename: `soh-database-${stamp}.db`, buffer: readFileSync(dbPath) };
        }
      }
      return { filename: `soh-database-${stamp}.db`, buffer: this.vacuumDbBuffer(snap.bundle) };
    }
    const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
    return { filename: `soh-database-${stamp}.db`, buffer: this.vacuumDbBuffer() };
  }

  /** Restores the live database from an existing server snapshot ID (after saving a safety pre-restore snapshot). */
  restoreSnapshot(id: string): { restored: SnapshotSummary; preRestoreSnapshot: SnapshotSummary } {
    const snap = this.loadSnapshot(id);
    if (!snap) throw new BackupError(404, 'snapshot not found');
    const preRestoreSnapshot = this.createSnapshot(`Before restore: ${snap.summary.label}`, 'pre-restore');
    this.applyBundle(snap.bundle);
    return { restored: snap.summary, preRestoreSnapshot };
  }

  /** Validates and restores from an uploaded backup file (.zip, .db SQLite, .json, or .json.gz). */
  restoreFromBuffer(raw: Buffer): { restored: SnapshotCounts; preRestoreSnapshot: SnapshotSummary } {
    const bundle = this.parseUploadedBackup(raw);
    const preRestoreSnapshot = this.createSnapshot('Before file restore', 'pre-restore');
    this.applyBundle(bundle);
    return { restored: bundle.counts, preRestoreSnapshot };
  }

  private parseUploadedBackup(raw: Buffer): BackupBundle {
    if (!raw || raw.length < 16) throw new BackupError(400, 'Backup file is empty or invalid');

    // 1. SQLite binary file
    if (raw.subarray(0, 16).toString('utf8') === 'SQLite format 3\0') {
      return this.parseSqliteBuffer(raw);
    }

    // 2. ZIP backup archive
    if (raw[0] === 0x50 && raw[1] === 0x4b) {
      let entries;
      try {
        entries = readZip(raw);
      } catch (err) {
        throw new BackupError(400, `Invalid ZIP backup: ${(err as Error).message}`);
      }
      const byPath = new Map(entries.map((e) => [e.path.replace(/^\/+/, ''), e.data]));
      const dbEntry = byPath.get('database.sqlite');
      if (dbEntry && dbEntry.subarray(0, 16).toString('utf8') === 'SQLite format 3\0') {
        return this.parseSqliteBuffer(dbEntry);
      }

      const manifestRaw = byPath.get('manifest.json');
      if (manifestRaw && byPath.has('data/reports.json') && byPath.has('data/settings.json')) {
        try {
          const manifest = JSON.parse(manifestRaw.toString('utf8')) as Record<string, unknown>;
          const usersGroup = byPath.has('data/users.json')
            ? (JSON.parse(byPath.get('data/users.json')!.toString('utf8')) as Record<string, unknown>)
            : {};
          const shopGroup = byPath.has('data/marketplace.json')
            ? (JSON.parse(byPath.get('data/marketplace.json')!.toString('utf8')) as Record<string, unknown>)
            : {};
          const tables = BackupTablesSchema.parse({
            settings: JSON.parse(byPath.get('data/settings.json')!.toString('utf8')),
            access_codes: byPath.has('data/access-codes.json') ? JSON.parse(byPath.get('data/access-codes.json')!.toString('utf8')) : [],
            reports: JSON.parse(byPath.get('data/reports.json')!.toString('utf8')),
            passports: byPath.has('data/passports.json') ? JSON.parse(byPath.get('data/passports.json')!.toString('utf8')) : [],
            users: usersGroup.users ?? [],
            user_identities: usersGroup.user_identities ?? [],
            user_tokens: usersGroup.user_tokens ?? [],
            products: shopGroup.products ?? [],
            orders: shopGroup.orders ?? [],
            events: byPath.has('data/events.json') ? JSON.parse(byPath.get('data/events.json')!.toString('utf8')) : [],
            visits: byPath.has('data/visits.json') ? JSON.parse(byPath.get('data/visits.json')!.toString('utf8')) : [],
            scan_feedback: byPath.has('data/feedback.json') ? JSON.parse(byPath.get('data/feedback.json')!.toString('utf8')) : [],
          });
          return {
            format: 'soh-backup-v1',
            id: typeof manifest.id === 'string' ? manifest.id : `upload-${Date.now()}`,
            label: typeof manifest.label === 'string' ? manifest.label : 'Uploaded ZIP backup',
            kind: 'manual',
            createdAt: typeof manifest.createdAt === 'number' ? manifest.createdAt : Date.now(),
            schemaVersion: typeof manifest.schemaVersion === 'number' ? manifest.schemaVersion : 4,
            sha256: digestTables(tables),
            counts: countsOf(tables),
            tables,
          };
        } catch (err) {
          throw new BackupError(400, `Invalid ZIP backup contents: ${(err as Error).message}`);
        }
      }
      throw new BackupError(400, 'ZIP archive does not contain a valid SOH database or backup manifest');
    }

    // 3. Gzipped JSON or plain JSON bundle
    let jsonText: string;
    try {
      const payload = raw[0] === 0x1f && raw[1] === 0x8b ? gunzipSync(raw) : raw;
      jsonText = payload.toString('utf8');
    } catch {
      throw new BackupError(400, 'Could not decompress backup file');
    }

    try {
      const parsed = BackupBundleSchema.parse(JSON.parse(jsonText));
      const tables = { ...parsed.tables };
      if (parsed.sha256 && parsed.sha256 !== digestTables(tables)) {
        throw new BackupError(400, 'Backup checksum verification failed');
      }
      return {
        format: 'soh-backup-v1',
        id: parsed.id || `upload-${Date.now()}`,
        label: parsed.label || 'Uploaded backup',
        kind: parsed.kind ?? 'manual',
        createdAt: parsed.createdAt,
        schemaVersion: parsed.schemaVersion,
        sha256: digestTables(tables),
        counts: countsOf(tables),
        tables,
      };
    } catch (err) {
      if (err instanceof BackupError) throw err;
      throw new BackupError(400, `Invalid backup JSON schema: ${(err as Error).message}`);
    }
  }

  private parseSqliteBuffer(raw: Buffer): BackupBundle {
    const tmpBase = this.backupsDir ?? os.tmpdir();
    const tmpFile = path.join(tmpBase, `.restore-verify-${Date.now()}-${randomBytes(4).toString('hex')}.db`);
    let uploadedDb: DatabaseSync | null = null;
    try {
      writeFileSync(tmpFile, raw);
      uploadedDb = new DatabaseSync(tmpFile, { readOnly: true });
      const check = uploadedDb.prepare('PRAGMA integrity_check').get() as { integrity_check?: string } | undefined;
      if (check?.integrity_check !== 'ok') {
        throw new BackupError(400, 'Uploaded SQLite database failed integrity check');
      }
      return readBundleFromDb(uploadedDb, {
        id: `upload-${Date.now()}`,
        label: 'Uploaded SQLite database',
        kind: 'manual',
      });
    } catch (err) {
      if (err instanceof BackupError) throw err;
      throw new BackupError(400, `Invalid SQLite database file: ${(err as Error).message}`);
    } finally {
      if (uploadedDb?.isOpen) uploadedDb.close();
      rmSync(tmpFile, { force: true });
    }
  }

  /** Atomically replaces all table data inside a single SQLite write transaction. */
  private applyBundle(bundle: BackupBundle): void {
    // Keep existing admin credentials if the backup snapshot doesn't carry any,
    // so an admin restoring an older/env-only backup does not get locked out.
    const currentAdminRows = this.db
      .prepare("SELECT key, value FROM settings WHERE key IN ('admin_password_hash', 'admin_password_version')")
      .all() as Array<{ key: string; value: string }>;
    const restoredHasAdmin = bundle.tables.settings.some((r) => r.key === 'admin_password_hash' && r.value);

    const nextSettings = [...bundle.tables.settings];
    if (!restoredHasAdmin) {
      for (const row of currentAdminRows) {
        if (!nextSettings.some((s) => s.key === row.key)) {
          nextSettings.push({ key: row.key, value: row.value });
        }
      }
    }

    const tablesToApply: BackupTables = { ...bundle.tables, settings: nextSettings };

    this.db.exec('PRAGMA foreign_keys = OFF');
    try {
      this.db.exec('BEGIN IMMEDIATE');
      try {
        for (const tableName of DELETE_ORDER) {
          this.db.exec(`DELETE FROM ${tableName}`);
        }
        for (const tableName of INSERT_ORDER) {
          const spec = TABLE_SPECS.find((s) => s.name === tableName)!;
          const rows = tablesToApply[tableName];
          if (!rows.length) continue;
          const placeholders = spec.cols.map(() => '?').join(', ');
          const stmt = this.db.prepare(`INSERT INTO ${tableName} (${spec.cols.join(', ')}) VALUES (${placeholders})`);
          for (const row of rows) {
            stmt.run(...spec.cols.map((col) => resolveColumnValue(tableName, col, row[col], row)));
          }
        }
        const fkViolations = this.db.prepare('PRAGMA foreign_key_check').all() as Row[];
        if (fkViolations.length > 0) {
          throw new BackupError(400, 'Backup contains inconsistent foreign key references');
        }
        this.db.exec('COMMIT');
      } catch (error) {
        this.db.exec('ROLLBACK');
        throw error;
      }
    } finally {
      this.db.exec('PRAGMA foreign_keys = ON');
    }
    this.onRestored?.();
  }
}
