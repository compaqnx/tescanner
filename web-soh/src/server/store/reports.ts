/** History of generated PDF reports, kept according to the "reportStorage" setting. */
import { assess, type Verdict } from '../../shared/health.js';
import { ScanReportSchema, type ScanReport } from '../../shared/report.js';
import type { Db } from './db.js';
import type { ReportStorage } from './settings.js';

export interface ReportRecord {
  id: string;
  /** When the server stored it. */
  ts: number;
  /** When the car was read; what every screen shows. */
  scannedAt: number;
  /** The account this scan belongs to, if it was made while signed in. */
  userId: number | null;
  codeId: number | null;
  codeLabel: string | null;
  make: string | null;
  model: string | null;
  year: number | null;
  /** Full VIN with "full" storage, "…" + last 6 with "summary". */
  vin: string | null;
  soh: number | null;
  verdict: Verdict;
  profile: string;
  transport: string;
  locale: string;
  /** Whether the full report is stored (the PDF can be downloaded again). */
  stored: boolean;
}

export interface ReportQuery {
  q?: string;
  verdict?: string;
  userId?: number;
  limit?: number;
  offset?: number;
}

function fromRow(row: Record<string, unknown>): ReportRecord {
  return {
    id: String(row.id),
    ts: Number(row.ts),
    scannedAt: Number(row.scanned_at ?? row.ts),
    userId: row.user_id === null || row.user_id === undefined ? null : Number(row.user_id),
    codeId: row.code_id === null ? null : Number(row.code_id),
    codeLabel: (row.code_label as string | null) ?? null,
    make: (row.make as string | null) ?? null,
    model: (row.model as string | null) ?? null,
    year: row.year === null ? null : Number(row.year),
    vin: (row.vin as string | null) ?? null,
    soh: row.soh === null ? null : Number(row.soh),
    verdict: row.verdict as Verdict,
    profile: String(row.profile),
    transport: String(row.transport),
    locale: String(row.locale),
    stored: Boolean(row.stored),
  };
}

const COLUMNS = 'id, ts, scanned_at, user_id, code_id, code_label, make, model, year, vin, soh, verdict, profile, transport, locale, report_json IS NOT NULL AS stored';

/**
 * When the car was read, from the report itself. A client could send any
 * date, so it is only accepted within a sane window; otherwise the time the
 * server received it stands in.
 */
function scanTime(report: ScanReport, now: number): number {
  const stated = Date.parse(report.meta.createdAt);
  if (!Number.isFinite(stated)) return now;
  const tooOld = stated < Date.UTC(2010, 0, 1);
  const tooNew = stated > now + 86_400_000;
  return tooOld || tooNew ? now : stated;
}

/** SOH shown in the history: the car's own value, else the capacity-based estimate. */
function historySoh(report: ScanReport): number | null {
  const soh = assess(report).sohPct;
  return soh === null || soh === undefined ? null : Math.round(soh * 10) / 10;
}

export class ReportLog {
  constructor(private readonly db: Db) {
    this.backfillSoh();
  }

  /** Rows saved before the estimate was kept: fill the SOH from the stored report. */
  private backfillSoh(): void {
    const rows = this.db.prepare('SELECT id, report_json FROM reports WHERE soh IS NULL AND report_json IS NOT NULL').all() as Array<{
      id: string;
      report_json: string;
    }>;
    const update = this.db.prepare('UPDATE reports SET soh = ? WHERE id = ?');
    for (const row of rows) {
      const parsed = ScanReportSchema.safeParse(JSON.parse(row.report_json));
      const soh = parsed.success ? historySoh(parsed.data) : null;
      if (soh !== null) update.run(soh, row.id);
    }
  }

  /**
   * Saves a scan, or updates it when the same scan is saved again (operator
   * added the VIN, PDF downloaded). The first save time is kept, and only the
   * access code that created the row may update it. Returns false when the id
   * belongs to another access code.
   */
  add(
    entry: { id: string; report: ScanReport; verdict: Verdict; codeId: number | null; codeLabel: string | null; userId?: number | null },
    storage: ReportStorage,
    now = Date.now(),
  ): boolean {
    // A scan made while signed in belongs to that person: it is always kept in
    // full, so their history and passport work, whatever the service keeps of
    // anonymous scans. They can delete it themselves at any time.
    const owned = entry.userId != null;
    if (storage === 'off' && !owned) return true;
    const effective: ReportStorage = owned ? 'full' : storage;
    const { report } = entry;
    const vin = report.vehicle.vin ? (effective === 'full' ? report.vehicle.vin : `…${report.vehicle.vin.slice(-6)}`) : null;
    const result = this.db
      .prepare(
        `INSERT INTO reports (id, ts, scanned_at, user_id, code_id, code_label, make, model, year, vin, soh, verdict, profile, transport, locale, report_json)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (id) DO UPDATE SET
           scanned_at = excluded.scanned_at, user_id = excluded.user_id, make = excluded.make, model = excluded.model,
           year = excluded.year, vin = excluded.vin, soh = excluded.soh, verdict = excluded.verdict, locale = excluded.locale,
           report_json = excluded.report_json
         WHERE reports.code_id IS excluded.code_id AND reports.user_id IS excluded.user_id`,
      )
      .run(
        entry.id,
        now,
        scanTime(report, now),
        entry.userId ?? null,
        entry.codeId,
        entry.codeLabel,
        report.vehicle.make ?? null,
        report.vehicle.model ?? null,
        report.vehicle.year ?? null,
        vin,
        historySoh(report),
        entry.verdict,
        report.meta.profileId,
        report.meta.adapter.transport,
        report.meta.locale,
        effective === 'full' ? JSON.stringify(report) : null,
      );
    return Number(result.changes) > 0;
  }

  list(query: ReportQuery = {}): { items: ReportRecord[]; total: number } {
    const where: string[] = [];
    const params: Array<string | number> = [];
    if (query.q) {
      where.push('(make LIKE ? OR model LIKE ? OR vin LIKE ? OR code_label LIKE ? OR id LIKE ?)');
      const like = `%${query.q}%`;
      params.push(like, like, like, like, like);
    }
    if (query.verdict) {
      where.push('verdict = ?');
      params.push(query.verdict);
    }
    if (query.userId !== undefined) {
      where.push('user_id = ?');
      params.push(query.userId);
    }
    const clause = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const limit = Math.min(Math.max(query.limit ?? 50, 1), 1000);
    const offset = Math.max(query.offset ?? 0, 0);
    const total = Number((this.db.prepare(`SELECT COUNT(*) AS n FROM reports ${clause}`).get(...params) as { n: number }).n);
    const items = this.db
      .prepare(`SELECT ${COLUMNS} FROM reports ${clause} ORDER BY COALESCE(scanned_at, ts) DESC LIMIT ${limit} OFFSET ${offset}`)
      .all(...params)
      .map(fromRow);
    return { items, total };
  }

  /** One row, whoever it belongs to. */
  get(id: string): ReportRecord | null {
    const row = this.db.prepare(`SELECT ${COLUMNS} FROM reports WHERE id = ?`).get(id) as Record<string, unknown> | undefined;
    return row ? fromRow(row) : null;
  }

  /**
   * Every saved scan of the car one scan belongs to, oldest first: the same VIN,
   * or for a car without one the same make, model and year. Demo scans are left out.
   */
  carHistory(userId: number, reportId: string): ReportRecord[] {
    const anchor = this.get(reportId);
    if (!anchor || anchor.userId !== userId) return [];
    const rows = anchor.vin
      ? this.db
          .prepare(`SELECT ${COLUMNS} FROM reports WHERE user_id = ? AND vin = ? AND transport != 'simulator' ORDER BY COALESCE(scanned_at, ts) ASC LIMIT 500`)
          .all(userId, anchor.vin)
      : this.db
          .prepare(
            `SELECT ${COLUMNS} FROM reports WHERE user_id = ? AND vin IS NULL AND make IS ? AND model IS ? AND year IS ?
               AND transport != 'simulator' ORDER BY COALESCE(scanned_at, ts) ASC LIMIT 500`,
          )
          .all(userId, anchor.make, anchor.model, anchor.year);
    return rows.map(fromRow);
  }

  /** The scans a passport shows: one car of one account, newest first. */
  forPassport(userId: number, target: { vin: string | null; reportId: string | null }): ReportRecord[] {
    if (target.vin) {
      return this.db
        .prepare(`SELECT ${COLUMNS} FROM reports WHERE user_id = ? AND vin = ? AND transport != 'simulator' ORDER BY COALESCE(scanned_at, ts) DESC LIMIT 50`)
        .all(userId, target.vin)
        .map(fromRow);
    }
    if (!target.reportId) return [];
    return this.db
      .prepare(`SELECT ${COLUMNS} FROM reports WHERE user_id = ? AND id = ? AND transport != 'simulator'`)
      .all(userId, target.reportId)
      .map(fromRow);
  }

  /** The cars of one account: VIN (or make/model) with how many scans each has and baseline metadata for suggestions. */
  carsOf(userId: number): Array<{
    vin: string | null;
    make: string | null;
    model: string | null;
    year: number | null;
    scans: number;
    lastAt: number;
    soh: number | null;
    latestReportId: string;
    profileId: string | null;
    nominalCapacityKwh: number | null;
    odometerKm: number | null;
    chemistry: string | null;
  }> {
    // A car without a VIN is told apart by make, model and year.
    const same = `x.transport != 'simulator' AND x.user_id = r.user_id AND x.vin IS r.vin AND (r.vin IS NOT NULL OR (x.make IS r.make AND x.model IS r.model AND x.year IS r.year))`;
    return this.db
      .prepare(
        `SELECT vin, make, model, year, COUNT(*) AS scans, MAX(COALESCE(scanned_at, ts)) AS last_at,
                (SELECT soh FROM reports x WHERE ${same} ORDER BY COALESCE(x.scanned_at, x.ts) DESC LIMIT 1) AS soh,
                (SELECT id FROM reports x WHERE ${same} ORDER BY COALESCE(x.scanned_at, x.ts) DESC LIMIT 1) AS latest_id,
                (SELECT profile FROM reports x WHERE ${same} ORDER BY COALESCE(x.scanned_at, x.ts) DESC LIMIT 1) AS profile,
                (SELECT report_json FROM reports x WHERE ${same} ORDER BY COALESCE(x.scanned_at, x.ts) DESC LIMIT 1) AS latest_json
         FROM reports r WHERE user_id = ? AND transport != 'simulator' GROUP BY vin, make, model, year ORDER BY last_at DESC`,
      )
      .all(userId)
      .map((row) => {
        let nominalCapacityKwh: number | null = null;
        let odometerKm: number | null = null;
        let chemistry: string | null = null;
        if (typeof row.latest_json === 'string') {
          try {
            const parsed = JSON.parse(row.latest_json) as {
              vehicle?: { nominalCapacityKwh?: number; odometerKm?: number; chemistry?: string };
            };
            if (typeof parsed.vehicle?.nominalCapacityKwh === 'number') nominalCapacityKwh = parsed.vehicle.nominalCapacityKwh;
            if (typeof parsed.vehicle?.odometerKm === 'number') odometerKm = parsed.vehicle.odometerKm;
            if (typeof parsed.vehicle?.chemistry === 'string') chemistry = parsed.vehicle.chemistry;
          } catch {
            // ignore malformed JSON
          }
        }
        return {
          vin: (row.vin as string | null) ?? null,
          make: (row.make as string | null) ?? null,
          model: (row.model as string | null) ?? null,
          year: row.year === null ? null : Number(row.year),
          scans: Number(row.scans),
          lastAt: Number(row.last_at),
          soh: row.soh === null ? null : Number(row.soh),
          latestReportId: String(row.latest_id),
          profileId: (row.profile as string | null) ?? null,
          nominalCapacityKwh,
          odometerKm,
          chemistry,
        };
      });
  }

  /** Deletes a scan of this account (and nothing else). */
  deleteOwned(userId: number, id: string): boolean {
    return Number(this.db.prepare('DELETE FROM reports WHERE id = ? AND user_id = ?').run(id, userId).changes) > 0;
  }

  /** The stored full report, re-validated (null when only a summary was kept). */
  getReport(id: string): ScanReport | null {
    const row = this.db.prepare('SELECT report_json FROM reports WHERE id = ?').get(id) as { report_json: string | null } | undefined;
    if (!row?.report_json) return null;
    const parsed = ScanReportSchema.safeParse(JSON.parse(row.report_json));
    return parsed.success ? parsed.data : null;
  }

  delete(id: string): boolean {
    return Number(this.db.prepare('DELETE FROM reports WHERE id = ?').run(id).changes) > 0;
  }

  /** Retention applies to anonymous and workshop scans; accounts keep their own. */
  purge(olderThan: number): number {
    return Number(this.db.prepare('DELETE FROM reports WHERE ts < ? AND user_id IS NULL').run(olderThan).changes);
  }

  /** When storage is lowered to "summary" or "off": drop stored full reports and full VINs. */
  reduceTo(storage: ReportStorage): void {
    if (storage === 'full') return;
    // Existing history stays until the retention period ends, without full VINs or stored reports.
    this.db.exec("UPDATE reports SET report_json = NULL, vin = '…' || substr(vin, -6) WHERE user_id IS NULL AND vin IS NOT NULL AND vin NOT LIKE '…%'");
    this.db.exec('UPDATE reports SET report_json = NULL WHERE user_id IS NULL');
  }
}

/** CSV export (Excel-friendly: UTF-8 BOM, ";"-safe quoting). */
export function reportsToCsv(items: ReportRecord[]): string {
  const header = ['id', 'date', 'access_code', 'make', 'model', 'year', 'vin', 'soh_pct', 'verdict', 'profile', 'adapter', 'language'];
  const quote = (value: unknown) => {
    const text = value === null || value === undefined ? '' : String(value);
    // Neutralise spreadsheet formulas.
    const safe = /^[=+\-@]/.test(text) ? `'${text}` : text;
    return /[",;\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
  };
  const lines = items.map((r) =>
    [r.id, new Date(r.scannedAt).toISOString(), r.codeLabel, r.make, r.model, r.year, r.vin, r.soh, r.verdict, r.profile, r.transport, r.locale].map(quote).join(','),
  );
  return `﻿${[header.join(','), ...lines].join('\r\n')}\r\n`;
}
