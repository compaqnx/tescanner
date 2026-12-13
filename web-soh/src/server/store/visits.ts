/**
 * Visitor counts for the admin dashboard, without tracking anyone.
 *
 * A visitor is counted under a key that is an HMAC of (day, IP, user agent)
 * with the server secret. The key changes every day and cannot be turned back
 * into an IP address, so the table answers "how many people came today and how
 * many of them scanned" without holding personal data. No cookie is set for
 * counting, and nothing is written for the admin area itself.
 */
import { createHmac } from 'node:crypto';
import type { Db } from './db.js';

export type VisitorKind = 'visitor' | 'user' | 'code';

export interface VisitStats {
  perDay: Array<{ date: string; visitors: number; scanned: number; reported: number }>;
  totals: { visitors: number; scanned: number; reported: number; signedIn: number };
  /** Share of visitors who completed a scan, and who then kept the report. */
  conversion: { scanned: number | null; reported: number | null };
}

export const visitorDay = (now = Date.now()): string => new Date(now).toISOString().slice(0, 10);

/** Not reversible and different every day; also different for every deployment. */
export function visitorKey(secret: string, day: string, ip: string, userAgent: string): string {
  return createHmac('sha256', secret).update(`${day}\u0000${ip}\u0000${userAgent.slice(0, 200)}`).digest('base64url').slice(0, 22);
}

export class VisitLog {
  constructor(private readonly db: Db) {}

  /**
   * Records that this visitor was seen, and what they did. Counting is
   * idempotent per day: the same visitor on the same day stays one row.
   */
  record(key: string, kind: VisitorKind, action: { scan?: boolean; report?: boolean } = {}, now = Date.now()): void {
    const day = visitorDay(now);
    this.db
      .prepare(
        `INSERT INTO visits (day, visitor, kind, first_at, last_at, scans, reports) VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (day, visitor) DO UPDATE SET
           last_at = excluded.last_at,
           -- An account or a code outranks "visitor" once seen on the same day.
           kind = CASE WHEN visits.kind = 'visitor' THEN excluded.kind ELSE visits.kind END,
           scans = visits.scans + excluded.scans,
           reports = visits.reports + excluded.reports`,
      )
      .run(day, key, kind, now, now, action.scan ? 1 : 0, action.report ? 1 : 0);
  }

  stats(days: number, now = Date.now()): VisitStats {
    const from = new Date(now - (days - 1) * 86_400_000).toISOString().slice(0, 10);
    const perDay = new Map<string, { date: string; visitors: number; scanned: number; reported: number }>();
    for (let i = days - 1; i >= 0; i -= 1) {
      const date = new Date(now - i * 86_400_000).toISOString().slice(0, 10);
      perDay.set(date, { date, visitors: 0, scanned: 0, reported: 0 });
    }
    for (const row of this.db
      .prepare(
        `SELECT day, COUNT(*) AS visitors, SUM(scans > 0) AS scanned, SUM(reports > 0) AS reported
         FROM visits WHERE day >= ? GROUP BY day`,
      )
      .all(from)) {
      const entry = perDay.get(String(row.day));
      if (!entry) continue;
      entry.visitors = Number(row.visitors ?? 0);
      entry.scanned = Number(row.scanned ?? 0);
      entry.reported = Number(row.reported ?? 0);
    }
    const totals = this.db
      .prepare(
        `SELECT COUNT(*) AS visitors, SUM(scans > 0) AS scanned, SUM(reports > 0) AS reported, SUM(kind <> 'visitor') AS signedIn
         FROM visits WHERE day >= ?`,
      )
      .get(from) as { visitors: number; scanned: number | null; reported: number | null; signedIn: number | null };
    const visitors = Number(totals.visitors ?? 0);
    const scanned = Number(totals.scanned ?? 0);
    const reported = Number(totals.reported ?? 0);
    const share = (part: number) => (visitors > 0 ? Math.round((part / visitors) * 1000) / 10 : null);
    return {
      perDay: [...perDay.values()],
      totals: { visitors, scanned, reported, signedIn: Number(totals.signedIn ?? 0) },
      conversion: { scanned: share(scanned), reported: share(reported) },
    };
  }

  purge(olderThanDay: string): number {
    return Number(this.db.prepare('DELETE FROM visits WHERE day < ?').run(olderThanDay).changes);
  }
}
