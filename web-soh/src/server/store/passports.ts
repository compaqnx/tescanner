/**
 * Battery passports: a public link to one car's scan history that an owner can
 * give to a buyer. The link holds a random slug, can be switched off at any
 * time, and the owner chooses whether the full VIN and the cell detail show.
 */
import { randomBytes } from 'node:crypto';
import type { Db } from './db.js';

export interface PassportRecord {
  id: number;
  userId: number;
  slug: string;
  label: string | null;
  vin: string | null;
  reportId: string | null;
  showVin: boolean;
  showCells: boolean;
  createdAt: number;
  expiresAt: number | null;
  revokedAt: number | null;
  views: number;
  lastViewedAt: number | null;
  /** Scans the link currently shows. */
  reportCount: number;
}

export interface PassportInput {
  label?: string | null;
  vin?: string | null;
  reportId?: string | null;
  showVin?: boolean;
  showCells?: boolean;
  expiresAt?: number | null;
}

function fromRow(row: Record<string, unknown>): PassportRecord {
  return {
    id: Number(row.id),
    userId: Number(row.user_id),
    slug: String(row.slug),
    label: (row.label as string | null) ?? null,
    vin: (row.vin as string | null) ?? null,
    reportId: (row.report_id as string | null) ?? null,
    showVin: Boolean(row.show_vin),
    showCells: Boolean(row.show_cells),
    createdAt: Number(row.created_at),
    expiresAt: row.expires_at === null ? null : Number(row.expires_at),
    revokedAt: row.revoked_at === null ? null : Number(row.revoked_at),
    views: Number(row.views),
    lastViewedAt: row.last_viewed_at === null ? null : Number(row.last_viewed_at),
    reportCount: Number(row.report_count ?? 0),
  };
}

/** Readable and hard to guess: 160 bits, no look-alike characters. */
function newSlug(): string {
  const alphabet = 'abcdefghijkmnopqrstuvwxyz23456789';
  return Array.from(randomBytes(32), (byte) => alphabet[byte % alphabet.length]).join('').slice(0, 24);
}

const COUNT_SQL = `(SELECT COUNT(*) FROM reports r WHERE r.user_id = p.user_id AND r.transport != 'simulator'
    AND (p.report_id IS NOT NULL AND r.id = p.report_id OR p.vin IS NOT NULL AND r.vin = p.vin)) AS report_count`;

export class PassportStore {
  constructor(private readonly db: Db) {}

  create(userId: number, input: PassportInput, now = Date.now()): PassportRecord {
    const slug = newSlug();
    this.db
      .prepare(
        `INSERT INTO passports (user_id, slug, label, vin, report_id, show_vin, show_cells, created_at, expires_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        userId,
        slug,
        input.label?.slice(0, 80) ?? null,
        input.vin ?? null,
        input.vin ? null : (input.reportId ?? null),
        input.showVin === false ? 0 : 1,
        input.showCells === false ? 0 : 1,
        now,
        input.expiresAt ?? null,
      );
    return this.bySlug(slug)!;
  }

  update(userId: number, id: number, input: PassportInput): PassportRecord | null {
    const current = this.byId(userId, id);
    if (!current) return null;
    this.db
      .prepare('UPDATE passports SET label = ?, show_vin = ?, show_cells = ?, expires_at = ? WHERE id = ? AND user_id = ?')
      .run(
        input.label === undefined ? current.label : (input.label?.slice(0, 80) ?? null),
        (input.showVin === undefined ? current.showVin : input.showVin) ? 1 : 0,
        (input.showCells === undefined ? current.showCells : input.showCells) ? 1 : 0,
        input.expiresAt === undefined ? current.expiresAt : input.expiresAt,
        id,
        userId,
      );
    return this.byId(userId, id);
  }

  byId(userId: number, id: number): PassportRecord | null {
    const row = this.db.prepare(`SELECT p.*, ${COUNT_SQL} FROM passports p WHERE p.id = ? AND p.user_id = ?`).get(id, userId) as
      | Record<string, unknown>
      | undefined;
    return row ? fromRow(row) : null;
  }

  bySlug(slug: string): PassportRecord | null {
    if (!/^[a-z0-9]{8,32}$/.test(slug)) return null;
    const row = this.db.prepare(`SELECT p.*, ${COUNT_SQL} FROM passports p WHERE p.slug = ?`).get(slug) as Record<string, unknown> | undefined;
    return row ? fromRow(row) : null;
  }

  listByUser(userId: number): PassportRecord[] {
    return this.db
      .prepare(`SELECT p.*, ${COUNT_SQL} FROM passports p WHERE p.user_id = ? ORDER BY p.created_at DESC`)
      .all(userId)
      .map(fromRow);
  }

  /** A live link that already shares exactly this car (VIN) or this one scan: shared again instead of a duplicate. */
  findLive(userId: number, target: { vin: string | null; reportId: string | null }, now = Date.now()): PassportRecord | null {
    const rows = target.vin
      ? this.db.prepare(`SELECT p.*, ${COUNT_SQL} FROM passports p WHERE p.user_id = ? AND p.vin = ? ORDER BY p.created_at DESC`).all(userId, target.vin)
      : this.db
          .prepare(`SELECT p.*, ${COUNT_SQL} FROM passports p WHERE p.user_id = ? AND p.vin IS NULL AND p.report_id = ? ORDER BY p.created_at DESC`)
          .all(userId, target.reportId);
    return rows.map(fromRow).find((passport) => this.isLive(passport, now)) ?? null;
  }

  /**
   * The live link a printed QR code should open: one that shares this scan, or
   * the car it was taken from. Null when the owner shares neither.
   */
  liveForReport(userId: number, report: { id: string; vin: string | null }, now = Date.now()): PassportRecord | null {
    const rows = this.db
      .prepare(
        `SELECT p.*, ${COUNT_SQL} FROM passports p WHERE p.user_id = ?
           AND (p.report_id = ? OR (p.vin IS NOT NULL AND p.vin = ?)) ORDER BY p.created_at DESC`,
      )
      .all(userId, report.id, report.vin ?? null)
      .map(fromRow);
    return rows.find((passport) => this.isLive(passport, now)) ?? null;
  }

  setRevoked(userId: number, id: number, revoked: boolean, now = Date.now()): PassportRecord | null {
    this.db.prepare('UPDATE passports SET revoked_at = ? WHERE id = ? AND user_id = ?').run(revoked ? now : null, id, userId);
    return this.byId(userId, id);
  }

  delete(userId: number, id: number): boolean {
    return Number(this.db.prepare('DELETE FROM passports WHERE id = ? AND user_id = ?').run(id, userId).changes) > 0;
  }

  countViewed(userId: number, id: number): void {
    this.db.prepare('UPDATE passports SET views = views + 1, last_viewed_at = ? WHERE id = ? AND user_id = ?').run(Date.now(), id, userId);
  }

  /** Whether the link may be shown right now. */
  isLive(passport: PassportRecord, now = Date.now()): boolean {
    return passport.revokedAt === null && (passport.expiresAt === null || passport.expiresAt > now);
  }
}
