/**
 * Isolated CAN Debug storage (separate SQLite database: DATA_DIR/can-debug.db).
 *
 * Kept intentionally in a dedicated database context so raw CAN/OBD command
 * traces for failing or unsupported vehicles never bloat or slow down the
 * user-facing database (soh.db), backups, or customer queries.
 */
import { randomUUID } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { z } from 'zod';
import { TransportKindSchema, type TransportKind } from '../../shared/report.js';

export const CanDebugTraceEntrySchema = z.strictObject({
  at: z.number().int().min(0).max(86_400_000).optional(),
  kind: z.enum(['tx', 'rx', 'frame', 'log', 'error']),
  cmd: z.string().max(120).optional(),
  lines: z.array(z.string().max(256)).max(64).optional(),
  text: z.string().max(500).optional(),
  durationMs: z.number().int().min(0).max(120_000).optional(),
});

export type CanDebugTraceEntry = z.infer<typeof CanDebugTraceEntrySchema>;

export const CanDebugUploadSchema = z.strictObject({
  phase: z.enum(['done', 'error', 'stopped']),
  profileId: z.string().trim().max(60).nullable().optional(),
  make: z.string().trim().max(60).nullable().optional(),
  model: z.string().trim().max(80).nullable().optional(),
  year: z.number().int().min(1990).max(2100).nullable().optional(),
  transport: TransportKindSchema,
  adapterName: z.string().trim().max(120).nullable().optional(),
  adapterFirmware: z.string().trim().max(120).nullable().optional(),
  protocol: z.string().trim().max(120).nullable().optional(),
  errorMessage: z.string().trim().max(500).nullable().optional(),
  entries: z.array(CanDebugTraceEntrySchema).max(2500),
});

export type CanDebugUpload = z.infer<typeof CanDebugUploadSchema>;

export interface CanDebugSessionSummary {
  id: string;
  ts: number;
  phase: 'done' | 'error' | 'stopped';
  profileId: string | null;
  make: string | null;
  model: string | null;
  year: number | null;
  transport: TransportKind;
  adapterName: string | null;
  adapterFirmware: string | null;
  protocol: string | null;
  errorMessage: string | null;
  messageCount: number;
}

export interface CanDebugSessionDetail extends CanDebugSessionSummary {
  entries: CanDebugTraceEntry[];
}

export interface CanDebugStats {
  total: number;
  done: number;
  error: number;
  stopped: number;
}

const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS can_debug_sessions (
  id TEXT PRIMARY KEY,
  ts INTEGER NOT NULL,
  phase TEXT NOT NULL,
  profile_id TEXT,
  make TEXT,
  model TEXT,
  year INTEGER,
  transport TEXT NOT NULL,
  adapter_name TEXT,
  adapter_firmware TEXT,
  protocol TEXT,
  error_message TEXT,
  message_count INTEGER NOT NULL,
  entries_json TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS can_debug_ts ON can_debug_sessions (ts DESC);
CREATE INDEX IF NOT EXISTS can_debug_phase ON can_debug_sessions (phase, ts DESC);
`;

export function canDebugDatabaseFile(dataDir: string): string | null {
  return dataDir === ':memory:' ? null : path.join(dataDir, 'can-debug.db');
}

export function openCanDebugDatabase(dataDir: string): DatabaseSync {
  let file = ':memory:';
  if (dataDir !== ':memory:') {
    mkdirSync(dataDir, { recursive: true });
    file = path.join(dataDir, 'can-debug.db');
  }
  const db = new DatabaseSync(file);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 3000; PRAGMA synchronous = NORMAL;');
  db.exec(SCHEMA_SQL);
  return db;
}

function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, '\\$&');
}

function mapSummary(row: Record<string, unknown>): CanDebugSessionSummary {
  return {
    id: String(row.id),
    ts: Number(row.ts),
    phase: row.phase === 'error' || row.phase === 'stopped' ? row.phase : 'done',
    profileId: row.profile_id ? String(row.profile_id) : null,
    make: row.make ? String(row.make) : null,
    model: row.model ? String(row.model) : null,
    year: row.year === null || row.year === undefined ? null : Number(row.year),
    transport: String(row.transport) as TransportKind,
    adapterName: row.adapter_name ? String(row.adapter_name) : null,
    adapterFirmware: row.adapter_firmware ? String(row.adapter_firmware) : null,
    protocol: row.protocol ? String(row.protocol) : null,
    errorMessage: row.error_message ? String(row.error_message) : null,
    messageCount: Number(row.message_count ?? 0),
  };
}

export function formatCanDebugAsText(session: CanDebugSessionDetail): string {
  const vehicle = [session.make, session.model, session.year].filter(Boolean).join(' ') || session.profileId || 'Unknown EV';
  const lines: string[] = [
    '============================================================',
    'Sohastic EV CAN / OBD-II Debug Session',
    '============================================================',
    `Session ID : ${session.id}`,
    `Timestamp  : ${new Date(session.ts).toISOString()}`,
    `Outcome    : ${session.phase.toUpperCase()}`,
    `Profile    : ${session.profileId ?? 'auto / unknown'}`,
    `Vehicle    : ${vehicle}`,
    `Transport  : ${session.transport}`,
    `Adapter    : ${session.adapterName ?? '—'}`,
    `Firmware   : ${session.adapterFirmware ?? '—'}`,
    `Protocol   : ${session.protocol ?? '—'}`,
    `Entries    : ${session.entries.length}`,
  ];
  if (session.errorMessage) {
    lines.push(`Error      : ${session.errorMessage}`);
  }
  lines.push('------------------------------------------------------------', '');

  for (const entry of session.entries) {
    const at = `+${String(entry.at ?? 0).padStart(6, '0')}ms`;
    if (entry.kind === 'tx') {
      lines.push(`[${at}] TX    > ${entry.cmd ?? ''}`);
    } else if (entry.kind === 'rx') {
      const dur = entry.durationMs !== undefined ? ` (${entry.durationMs}ms)` : '';
      const header = `[${at}] RX    < ${entry.cmd ?? ''}${dur}`;
      if (!entry.lines || entry.lines.length === 0) {
        lines.push(`${header} :: (empty)`);
      } else {
        lines.push(header);
        for (const l of entry.lines) lines.push(`               ${l}`);
      }
    } else if (entry.kind === 'frame') {
      lines.push(`[${at}] FRAME   ${entry.text ?? ''}`);
    } else if (entry.kind === 'error') {
      const dur = entry.durationMs !== undefined ? ` (${entry.durationMs}ms)` : '';
      lines.push(`[${at}] ERR   ! ${entry.cmd ? `${entry.cmd}: ` : ''}${entry.text ?? ''}${dur}`);
    } else {
      lines.push(`[${at}] LOG     ${entry.text ?? ''}`);
    }
  }
  lines.push('');
  return lines.join('\n');
}

export class CanDebugStore {
  readonly db: DatabaseSync;

  constructor(dataDir = ':memory:') {
    this.db = openCanDebugDatabase(dataDir);
  }

  add(input: CanDebugUpload, now = Date.now()): CanDebugSessionSummary {
    const id = randomUUID();
    const messageCount = input.entries.length;
    const entriesJson = JSON.stringify(input.entries);
    this.db
      .prepare(
        `INSERT INTO can_debug_sessions
          (id, ts, phase, profile_id, make, model, year, transport, adapter_name, adapter_firmware, protocol, error_message, message_count, entries_json)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        now,
        input.phase,
        input.profileId || null,
        input.make || null,
        input.model || null,
        input.year ?? null,
        input.transport,
        input.adapterName || null,
        input.adapterFirmware || null,
        input.protocol || null,
        input.errorMessage || null,
        messageCount,
        entriesJson,
      );

    return {
      id,
      ts: now,
      phase: input.phase,
      profileId: input.profileId || null,
      make: input.make || null,
      model: input.model || null,
      year: input.year ?? null,
      transport: input.transport,
      adapterName: input.adapterName || null,
      adapterFirmware: input.adapterFirmware || null,
      protocol: input.protocol || null,
      errorMessage: input.errorMessage || null,
      messageCount,
    };
  }

  stats(): CanDebugStats {
    const row = this.db
      .prepare(
        `SELECT
           COUNT(*) AS total,
           SUM(phase = 'done') AS done,
           SUM(phase = 'error') AS error,
           SUM(phase = 'stopped') AS stopped
         FROM can_debug_sessions
         WHERE transport != 'simulator'`,
      )
      .get() as { total: number | null; done: number | null; error: number | null; stopped: number | null };
    return {
      total: Number(row.total ?? 0),
      done: Number(row.done ?? 0),
      error: Number(row.error ?? 0),
      stopped: Number(row.stopped ?? 0),
    };
  }

  list(options: { q?: string; phase?: string; limit?: number; offset?: number } = {}): {
    items: CanDebugSessionSummary[];
    total: number;
    stats: CanDebugStats;
  } {
    const where: string[] = [`transport != 'simulator'`];
    const params: Array<string | number> = [];

    if (options.phase === 'done' || options.phase === 'error' || options.phase === 'stopped') {
      where.push('phase = ?');
      params.push(options.phase);
    }
    if (options.q && options.q.trim()) {
      const pattern = `%${escapeLike(options.q.trim())}%`;
      where.push(
        `(COALESCE(profile_id, '') LIKE ? ESCAPE '\\' OR COALESCE(make, '') LIKE ? ESCAPE '\\' OR COALESCE(model, '') LIKE ? ESCAPE '\\' OR COALESCE(adapter_name, '') LIKE ? ESCAPE '\\' OR COALESCE(protocol, '') LIKE ? ESCAPE '\\' OR COALESCE(error_message, '') LIKE ? ESCAPE '\\')`,
      );
      params.push(pattern, pattern, pattern, pattern, pattern, pattern);
    }

    const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const limit = Math.min(Math.max(options.limit ?? 50, 1), 200);
    const offset = Math.max(options.offset ?? 0, 0);

    const total = Number(
      (this.db.prepare(`SELECT COUNT(*) AS n FROM can_debug_sessions ${whereSql}`).get(...params) as { n: number }).n,
    );
    const rows = this.db
      .prepare(
        `SELECT id, ts, phase, profile_id, make, model, year, transport, adapter_name, adapter_firmware, protocol, error_message, message_count
         FROM can_debug_sessions ${whereSql}
         ORDER BY ts DESC
         LIMIT ? OFFSET ?`,
      )
      .all(...params, limit, offset) as Array<Record<string, unknown>>;

    return {
      items: rows.map(mapSummary),
      total,
      stats: this.stats(),
    };
  }

  get(id: string): CanDebugSessionDetail | null {
    const row = this.db
      .prepare(
        `SELECT id, ts, phase, profile_id, make, model, year, transport, adapter_name, adapter_firmware, protocol, error_message, message_count, entries_json
         FROM can_debug_sessions WHERE id = ?`,
      )
      .get(id) as Record<string, unknown> | undefined;
    if (!row) return null;
    let entries: CanDebugTraceEntry[] = [];
    try {
      const parsed = JSON.parse(String(row.entries_json ?? '[]'));
      if (Array.isArray(parsed)) entries = parsed as CanDebugTraceEntry[];
    } catch {
      entries = [];
    }
    return {
      ...mapSummary(row),
      entries,
    };
  }

  delete(id: string): boolean {
    const info = this.db.prepare('DELETE FROM can_debug_sessions WHERE id = ?').run(id);
    return Number(info.changes) > 0;
  }

  clear(): number {
    const info = this.db.prepare('DELETE FROM can_debug_sessions').run();
    return Number(info.changes);
  }

  close(): void {
    if (this.db.isOpen) this.db.close();
  }
}
