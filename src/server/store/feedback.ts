/**
 * Post-scan community likes/support and issue reports.
 * Never stores VINs or IP addresses.
 */
import { randomUUID } from 'node:crypto';
import type { Db, Row } from './db.js';

export type FeedbackKind = 'like' | 'issue';
export type FeedbackCategory = 'connection' | 'readings' | 'vehicle_support' | 'pdf_report' | 'other';
export type FeedbackStatus = 'open' | 'acknowledged' | 'resolved';

export interface FeedbackRecord {
  id: string;
  ts: number;
  kind: FeedbackKind;
  scanId: string | null;
  category: FeedbackCategory | null;
  message: string | null;
  contactEmail: string | null;
  profileId: string | null;
  make: string | null;
  model: string | null;
  year: number | null;
  transport: string | null;
  soh: number | null;
  verdict: string | null;
  locale: string;
  status: FeedbackStatus;
  adminNote: string | null;
  updatedAt: number;
}

export interface FeedbackStats {
  likes: number;
  issues: number;
  openIssues: number;
  acknowledgedIssues: number;
  resolvedIssues: number;
}

export interface FeedbackCreateInput {
  kind: FeedbackKind;
  scanId?: string | null;
  category?: FeedbackCategory | null;
  message?: string | null;
  contactEmail?: string | null;
  profileId?: string | null;
  make?: string | null;
  model?: string | null;
  year?: number | null;
  transport?: string | null;
  soh?: number | null;
  verdict?: string | null;
  locale?: string;
}

const mapRow = (row: Row): FeedbackRecord => ({
  id: String(row.id),
  ts: Number(row.ts),
  kind: row.kind === 'issue' ? 'issue' : 'like',
  scanId: row.scan_id == null ? null : String(row.scan_id),
  category: (row.category == null ? null : String(row.category)) as FeedbackCategory | null,
  message: row.message == null ? null : String(row.message),
  contactEmail: row.contact_email == null ? null : String(row.contact_email),
  profileId: row.profile_id == null ? null : String(row.profile_id),
  make: row.make == null ? null : String(row.make),
  model: row.model == null ? null : String(row.model),
  year: row.year == null ? null : Number(row.year),
  transport: row.transport == null ? null : String(row.transport),
  soh: row.soh == null ? null : Number(row.soh),
  verdict: row.verdict == null ? null : String(row.verdict),
  locale: String(row.locale || 'en'),
  status: (row.status === 'acknowledged' || row.status === 'resolved' ? row.status : 'open') as FeedbackStatus,
  adminNote: row.admin_note == null ? null : String(row.admin_note),
  updatedAt: Number(row.updated_at),
});

export class FeedbackStore {
  constructor(private readonly db: Db) {}

  create(input: FeedbackCreateInput, now = Date.now()): { record: FeedbackRecord; duplicate: boolean } {
    const scanId = input.scanId?.trim() || null;
    if (input.kind === 'like' && scanId) {
      const existing = this.db
        .prepare("SELECT * FROM scan_feedback WHERE kind = 'like' AND scan_id = ?")
        .get(scanId) as Row | undefined;
      if (existing) {
        return { record: mapRow(existing), duplicate: true };
      }
    }

    const id = randomUUID();
    const status: FeedbackStatus = input.kind === 'like' ? 'resolved' : 'open';
    this.db
      .prepare(
        `INSERT INTO scan_feedback (
          id, ts, kind, scan_id, category, message, contact_email,
          profile_id, make, model, year, transport, soh, verdict, locale,
          status, admin_note, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        now,
        input.kind,
        scanId,
        input.category ?? null,
        input.message?.trim() || null,
        input.contactEmail?.trim() || null,
        input.profileId?.trim() || null,
        input.make?.trim() || null,
        input.model?.trim() || null,
        input.year ?? null,
        input.transport?.trim() || null,
        input.soh ?? null,
        input.verdict?.trim() || null,
        (input.locale || 'en').slice(0, 8),
        status,
        null,
        now,
      );

    const created = this.db.prepare('SELECT * FROM scan_feedback WHERE id = ?').get(id) as Row;
    return { record: mapRow(created), duplicate: false };
  }

  stats(): FeedbackStats {
    const count = (sql: string) => Number((this.db.prepare(sql).get() as { n: number | null }).n ?? 0);
    return {
      likes: count("SELECT COUNT(*) AS n FROM scan_feedback WHERE kind = 'like'"),
      issues: count("SELECT COUNT(*) AS n FROM scan_feedback WHERE kind = 'issue'"),
      openIssues: count("SELECT COUNT(*) AS n FROM scan_feedback WHERE kind = 'issue' AND status = 'open'"),
      acknowledgedIssues: count("SELECT COUNT(*) AS n FROM scan_feedback WHERE kind = 'issue' AND status = 'acknowledged'"),
      resolvedIssues: count("SELECT COUNT(*) AS n FROM scan_feedback WHERE kind = 'issue' AND status = 'resolved'"),
    };
  }

  list(query: { kind?: FeedbackKind; status?: FeedbackStatus; q?: string; limit?: number; offset?: number } = {}): {
    items: FeedbackRecord[];
    total: number;
  } {
    const where: string[] = [];
    const params: Array<string | number> = [];
    if (query.kind) {
      where.push('kind = ?');
      params.push(query.kind);
    }
    if (query.status) {
      where.push('status = ?');
      params.push(query.status);
    }
    if (query.q?.trim()) {
      const like = `%${query.q.trim()}%`;
      where.push('(make LIKE ? OR model LIKE ? OR message LIKE ? OR contact_email LIKE ? OR admin_note LIKE ? OR category LIKE ? OR profile_id LIKE ?)');
      params.push(like, like, like, like, like, like, like);
    }
    const clause = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const limit = Math.min(Math.max(query.limit ?? 50, 1), 200);
    const offset = Math.max(query.offset ?? 0, 0);
    const total = Number((this.db.prepare(`SELECT COUNT(*) AS n FROM scan_feedback ${clause}`).get(...params) as { n: number }).n);
    const rows = this.db
      .prepare(`SELECT * FROM scan_feedback ${clause} ORDER BY ts DESC LIMIT ? OFFSET ?`)
      .all(...params, limit, offset) as Row[];
    return { items: rows.map(mapRow), total };
  }

  update(id: string, patch: { status?: FeedbackStatus; adminNote?: string | null }, now = Date.now()): FeedbackRecord | null {
    const existing = this.db.prepare('SELECT * FROM scan_feedback WHERE id = ?').get(id) as Row | undefined;
    if (!existing) return null;
    const nextStatus = patch.status ?? String(existing.status);
    const nextNote = patch.adminNote === undefined ? (existing.admin_note as string | null) : patch.adminNote?.trim() || null;
    this.db
      .prepare('UPDATE scan_feedback SET status = ?, admin_note = ?, updated_at = ? WHERE id = ?')
      .run(nextStatus, nextNote, now, id);
    const updated = this.db.prepare('SELECT * FROM scan_feedback WHERE id = ?').get(id) as Row;
    return mapRow(updated);
  }

  delete(id: string): boolean {
    return this.db.prepare('DELETE FROM scan_feedback WHERE id = ?').run(id).changes > 0;
  }
}
