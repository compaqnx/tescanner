/** Application event log shown in the admin area (logins, scans, reports, admin actions, errors). */
import type { Db } from './db.js';

export type EventLevel = 'info' | 'warn' | 'error';

export interface EventInput {
  level: EventLevel;
  type: string;
  message: string;
  codeId?: number | null;
  codeLabel?: string | null;
  ip?: string | null;
  data?: Record<string, unknown> | null;
}

export interface EventRecord extends Required<Omit<EventInput, 'data'>> {
  id: number;
  ts: number;
  data: Record<string, unknown> | null;
}

export interface EventQuery {
  level?: EventLevel;
  /** Type prefix, e.g. "auth" or "scan.failed". */
  type?: string;
  q?: string;
  /** Only entries with an id below this one (paging backwards). */
  before?: number;
  limit?: number;
}

export class EventLog {
  constructor(private readonly db: Db) {}

  add(event: EventInput, now = Date.now()): void {
    this.db
      .prepare('INSERT INTO events (ts, level, type, message, code_id, code_label, ip, data) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .run(
        now,
        event.level,
        event.type.slice(0, 40),
        event.message.slice(0, 500),
        event.codeId ?? null,
        event.codeLabel ?? null,
        event.ip ?? null,
        event.data ? JSON.stringify(event.data).slice(0, 4000) : null,
      );
  }

  list(query: EventQuery = {}): EventRecord[] {
    const where: string[] = [];
    const params: Array<string | number> = [];
    if (query.level) {
      // "warn" shows warnings and errors; "error" only errors.
      where.push(query.level === 'info' ? "level IN ('info','warn','error')" : query.level === 'warn' ? "level IN ('warn','error')" : "level = 'error'");
    }
    if (query.type) {
      where.push('(type = ? OR type LIKE ?)');
      params.push(query.type, `${query.type}.%`);
    }
    if (query.q) {
      where.push('(message LIKE ? OR code_label LIKE ? OR ip LIKE ? OR data LIKE ?)');
      const like = `%${query.q}%`;
      params.push(like, like, like, like);
    }
    if (query.before) {
      where.push('id < ?');
      params.push(query.before);
    }
    const limit = Math.min(Math.max(query.limit ?? 100, 1), 500);
    const sql = `SELECT * FROM events ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY id DESC LIMIT ${limit}`;
    return this.db
      .prepare(sql)
      .all(...params)
      .map((row) => ({
        id: Number(row.id),
        ts: Number(row.ts),
        level: row.level as EventLevel,
        type: String(row.type),
        message: String(row.message),
        codeId: row.code_id === null ? null : Number(row.code_id),
        codeLabel: (row.code_label as string | null) ?? null,
        ip: (row.ip as string | null) ?? null,
        data: row.data ? (JSON.parse(String(row.data)) as Record<string, unknown>) : null,
      }));
  }

  purge(olderThan: number): number {
    return Number(this.db.prepare('DELETE FROM events WHERE ts < ?').run(olderThan).changes);
  }
}
