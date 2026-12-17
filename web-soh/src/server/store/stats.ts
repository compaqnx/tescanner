/** Aggregates for the admin dashboard. */
import type { Db } from './db.js';

export interface DayCount {
  date: string; // YYYY-MM-DD (UTC)
  reports: number;
  logins: number;
  scans: number;
  failures: number;
}

export interface Stats {
  days: number;
  totals: { reports: number; logins: number; failedLogins: number; scans: number; scanFailures: number; errors: number };
  allTime: { reports: number; finishedScans: number };
  avgSoh: number | null;
  perDay: DayCount[];
  verdicts: Record<string, number>;
  topModels: Array<{ make: string; model: string; count: number; avgSoh: number | null }>;
  byCode: Array<{ label: string; reports: number; logins: number }>;
  adapters: Array<{ transport: string; count: number }>;
}

export interface PublicModelStat {
  make: string;
  model: string;
  avgSoh: number | null;
}

const DAY = 86_400_000;

export function countFinishedScans(db: Db): number {
  const count = (sql: string) => Number((db.prepare(sql).get() as { n: number | null }).n ?? 0);
  const storedReports = count('SELECT COUNT(*) AS n FROM reports');
  const visitorScans = count("SELECT COUNT(*) AS n FROM events WHERE type = 'scan.visitor'");
  const completedScans = count("SELECT COUNT(*) AS n FROM events WHERE type = 'scan.completed'");
  const createdReports = count("SELECT COUNT(*) AS n FROM events WHERE type = 'report.created'");
  return Math.max(storedReports + visitorScans, completedScans, createdReports);
}

/**
 * Returns scanned vehicle models ordered by scan popularity descending,
 * intentionally omitting scan counts (car + average SOH only).
 */
export function computePublicModels(db: Db, limit = 50): PublicModelStat[] {
  const clampedLimit = Math.min(Math.max(Math.trunc(limit), 1), 200);
  return db
    .prepare(
      `SELECT TRIM(make) AS make, TRIM(model) AS model, COUNT(*) AS n, AVG(soh) AS a
       FROM reports
       WHERE TRIM(COALESCE(make, '')) != '' AND TRIM(COALESCE(model, '')) != ''
       GROUP BY LOWER(TRIM(make)), LOWER(TRIM(model))
       ORDER BY n DESC, MAX(ts) DESC
       LIMIT ?`,
    )
    .all(clampedLimit)
    .map((row) => ({
      make: String(row.make),
      model: String(row.model),
      avgSoh: row.a === null ? null : Math.round(Number(row.a) * 10) / 10,
    }));
}

export function computeStats(db: Db, days: number, now = Date.now()): Stats {
  const since = now - days * DAY;
  const count = (sql: string, ...params: Array<string | number>) => Number((db.prepare(sql).get(...params) as { n: number | null }).n ?? 0);

  const perDayMap = new Map<string, DayCount>();
  for (let i = days - 1; i >= 0; i--) {
    const date = new Date(now - i * DAY).toISOString().slice(0, 10);
    perDayMap.set(date, { date, reports: 0, logins: 0, scans: 0, failures: 0 });
  }
  const dayExpr = "strftime('%Y-%m-%d', ts / 1000, 'unixepoch')";
  for (const row of db.prepare(`SELECT ${dayExpr} AS d, COUNT(*) AS n FROM reports WHERE ts >= ? GROUP BY d`).all(since)) {
    const entry = perDayMap.get(String(row.d));
    if (entry) entry.reports = Number(row.n);
  }
  for (const row of db
    .prepare(
      `SELECT ${dayExpr} AS d,
              SUM(type = 'auth.login') AS logins,
              SUM(type = 'scan.completed') AS scans,
              SUM(type IN ('scan.failed', 'connect.failed')) AS failures,
              SUM(type = 'report.created') AS reports
       FROM events WHERE ts >= ? GROUP BY d`,
    )
    .all(since)) {
    const entry = perDayMap.get(String(row.d));
    if (!entry) continue;
    entry.logins = Number(row.logins ?? 0);
    entry.scans = Number(row.scans ?? 0);
    entry.failures = Number(row.failures ?? 0);
    // With report storage "off" the reports table is empty: fall back to the events.
    entry.reports = Math.max(entry.reports, Number(row.reports ?? 0));
  }

  const verdicts: Record<string, number> = {};
  for (const row of db.prepare('SELECT verdict, COUNT(*) AS n FROM reports WHERE ts >= ? GROUP BY verdict').all(since)) {
    verdicts[String(row.verdict)] = Number(row.n);
  }

  const avg = db.prepare('SELECT AVG(soh) AS a FROM reports WHERE ts >= ? AND soh IS NOT NULL').get(since) as { a: number | null };

  return {
    days,
    totals: {
      reports: count("SELECT COUNT(*) AS n FROM events WHERE ts >= ? AND type = 'report.created'", since),
      logins: count("SELECT COUNT(*) AS n FROM events WHERE ts >= ? AND type = 'auth.login'", since),
      failedLogins: count("SELECT COUNT(*) AS n FROM events WHERE ts >= ? AND type = 'auth.failed'", since),
      scans: count("SELECT COUNT(*) AS n FROM events WHERE ts >= ? AND type = 'scan.completed'", since),
      scanFailures: count("SELECT COUNT(*) AS n FROM events WHERE ts >= ? AND type IN ('scan.failed', 'connect.failed')", since),
      errors: count("SELECT COUNT(*) AS n FROM events WHERE ts >= ? AND level = 'error'", since),
    },
    allTime: { reports: count('SELECT COUNT(*) AS n FROM reports'), finishedScans: countFinishedScans(db) },
    avgSoh: avg.a === null ? null : Math.round(avg.a * 10) / 10,
    perDay: [...perDayMap.values()],
    verdicts,
    topModels: db
      .prepare(
        `SELECT COALESCE(make, '') AS make, COALESCE(model, '') AS model, COUNT(*) AS n, AVG(soh) AS a
         FROM reports WHERE ts >= ? GROUP BY make, model ORDER BY n DESC LIMIT 8`,
      )
      .all(since)
      .map((row) => ({ make: String(row.make), model: String(row.model), count: Number(row.n), avgSoh: row.a === null ? null : Math.round(Number(row.a) * 10) / 10 })),
    byCode: db
      .prepare(
        `SELECT label, SUM(reports) AS reports, SUM(logins) AS logins FROM (
           SELECT COALESCE(code_label, '—') AS label, COUNT(*) AS reports, 0 AS logins FROM reports WHERE ts >= ? GROUP BY label
           UNION ALL
           SELECT COALESCE(code_label, '—') AS label, 0, COUNT(*) FROM events WHERE ts >= ? AND type = 'auth.login' GROUP BY label
         ) GROUP BY label ORDER BY reports DESC, logins DESC LIMIT 10`,
      )
      .all(since, since)
      .map((row) => ({ label: String(row.label), reports: Number(row.reports), logins: Number(row.logins) })),
    adapters: db
      .prepare('SELECT transport, COUNT(*) AS n FROM reports WHERE ts >= ? GROUP BY transport ORDER BY n DESC')
      .all(since)
      .map((row) => ({ transport: String(row.transport), count: Number(row.n) })),
  };
}
