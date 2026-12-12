/** History of generated PDF reports, kept according to the "reportStorage" setting. */
import { assess, type Verdict } from '../../shared/health.js';
import { ScanReportSchema, type ScanReport } from '../../shared/report.js';
import type { Db } from './db.js';
import type { ReportStorage } from './settings.js';

export interface ReportRecord {
  id: string;
  ts: number;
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
  limit?: number;
  offset?: number;
}

function fromRow(row: Record<string, unknown>): ReportRecord {
  return {
    id: String(row.id),
    ts: Number(row.ts),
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

const COLUMNS = 'id, ts, code_id, code_label, make, model, year, vin, soh, verdict, profile, transport, locale, report_json IS NOT NULL AS stored';

/** SOH shown in the history: the car's own value, else the capacity-based estimate. */
function historySoh(report: ScanReport): number | null {
  const soh = report.battery.sohPct ?? assess(report).sohPct;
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
    entry: { id: string; report: ScanReport; verdict: Verdict; codeId: number | null; codeLabel: string | null },
    storage: ReportStorage,
    now = Date.now(),
  ): boolean {
    if (storage === 'off') return true;
    const { report } = entry;
    const vin = report.vehicle.vin ? (storage === 'full' ? report.vehicle.vin : `…${report.vehicle.vin.slice(-6)}`) : null;
    const result = this.db
      .prepare(
        `INSERT INTO reports (id, ts, code_id, code_label, make, model, year, vin, soh, verdict, profile, transport, locale, report_json)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (id) DO UPDATE SET
           make = excluded.make, model = excluded.model, year = excluded.year, vin = excluded.vin, soh = excluded.soh,
           verdict = excluded.verdict, locale = excluded.locale, report_json = excluded.report_json
         WHERE reports.code_id IS excluded.code_id`,
      )
      .run(
        entry.id,
        now,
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
        storage === 'full' ? JSON.stringify(report) : null,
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
    const clause = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const limit = Math.min(Math.max(query.limit ?? 50, 1), 1000);
    const offset = Math.max(query.offset ?? 0, 0);
    const total = Number((this.db.prepare(`SELECT COUNT(*) AS n FROM reports ${clause}`).get(...params) as { n: number }).n);
    const items = this.db
      .prepare(`SELECT ${COLUMNS} FROM reports ${clause} ORDER BY ts DESC LIMIT ${limit} OFFSET ${offset}`)
      .all(...params)
      .map(fromRow);
    return { items, total };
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

  purge(olderThan: number): number {
    return Number(this.db.prepare('DELETE FROM reports WHERE ts < ?').run(olderThan).changes);
  }

  /** When storage is lowered to "summary" or "off": drop stored full reports and full VINs. */
  reduceTo(storage: ReportStorage): void {
    if (storage === 'full') return;
    // Existing history stays until the retention period ends, without full VINs or stored reports.
    this.db.exec("UPDATE reports SET report_json = NULL, vin = '…' || substr(vin, -6) WHERE vin IS NOT NULL AND vin NOT LIKE '…%'");
    this.db.exec('UPDATE reports SET report_json = NULL');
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
    [r.id, new Date(r.ts).toISOString(), r.codeLabel, r.make, r.model, r.year, r.vin, r.soh, r.verdict, r.profile, r.transport, r.locale].map(quote).join(','),
  );
  return `﻿${[header.join(','), ...lines].join('\r\n')}\r\n`;
}
