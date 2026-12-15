/**
 * Visitor analytics for the admin dashboard, without tracking individuals.
 *
 * A visitor is counted under a key that is an HMAC of (day, IP, user agent)
 * with the server secret. The key changes every day and cannot be turned back
 * into an IP address, so the table answers "how many humans vs bots came today,
 * from which traffic sources and cities/countries, on which device types, for how
 * long, and how many scanned" without holding personal data or tracking cookies.
 */
import { createHmac } from 'node:crypto';
import { cleanGeoLabel, normalizeCountryCode, parseCoord, type DeviceKind, type VisitorLocation } from '../utils/geo.js';
import type { BotKind, TrafficSourceCategory } from '../utils/traffic.js';
import type { Db } from './db.js';

export type VisitorKind = 'visitor' | 'user' | 'code';
export type TrafficFilter = 'all' | 'human' | 'bot';

export interface VisitRecordMeta {
  scan?: boolean;
  report?: boolean;
  country?: string | null;
  region?: string | null;
  city?: string | null;
  lat?: number | null;
  lon?: number | null;
  device?: DeviceKind;
  durationDeltaMs?: number;
  pageView?: boolean;
  isBot?: boolean;
  botKind?: BotKind | null;
  botLabel?: string | null;
  source?: string;
  sourceCategory?: TrafficSourceCategory;
}

export interface VisitLocationStat {
  country: string;
  region: string | null;
  city: string | null;
  lat: number | null;
  lon: number | null;
  visitors: number;
  scanned: number;
  reported: number;
  avgDurationSec: number;
  sharePct: number;
}

export interface VisitSourceStat {
  source: string;
  category: TrafficSourceCategory;
  visitors: number;
  humanVisitors: number;
  botVisitors: number;
  scanned: number;
  avgDurationSec: number;
  sharePct: number;
}

/** One visitor on one day, for the admin's visitor list. */
export interface VisitRow {
  day: string;
  /** Short form of the daily, non-reversible visitor key (no IP is stored). */
  visitorId: string;
  kind: VisitorKind;
  firstAt: number;
  lastAt: number;
  durationSec: number;
  pageViews: number;
  scans: number;
  reports: number;
  isBot: boolean;
  botKind: BotKind | null;
  botLabel: string | null;
  source: string;
  sourceCategory: TrafficSourceCategory;
  device: DeviceKind;
  country: string | null;
  region: string | null;
  city: string | null;
}

export interface VisitListQuery {
  /** One day (YYYY-MM-DD); otherwise the last `days` days. */
  day?: string;
  days?: number;
  filter?: TrafficFilter;
  limit?: number;
  offset?: number;
}

export interface VisitBotStat {
  label: string;
  kind: BotKind;
  visitors: number;
  avgDurationSec: number;
  sharePct: number;
}

export interface VisitStats {
  filter: TrafficFilter;
  perDay: Array<{
    date: string;
    visitors: number;
    humanVisitors: number;
    botVisitors: number;
    scanned: number;
    reported: number;
    avgDurationSec: number;
  }>;
  totals: {
    visitors: number;
    humanVisitors: number;
    botVisitors: number;
    scanned: number;
    reported: number;
    signedIn: number;
    totalDurationSec: number;
    avgDurationSec: number;
    avgPageViews: number;
  };
  /** Overall human vs bot counts regardless of active filter. */
  breakdown: {
    allVisitors: number;
    humanVisitors: number;
    botVisitors: number;
  };
  /** Share of visitors who completed a scan, and who then kept the report. */
  conversion: { scanned: number | null; reported: number | null };
  countries: Array<{
    country: string;
    visitors: number;
    scanned: number;
    reported: number;
    avgDurationSec: number;
    sharePct: number;
  }>;
  locations: VisitLocationStat[];
  sources: VisitSourceStat[];
  bots: VisitBotStat[];
  devices: Array<{
    device: DeviceKind;
    visitors: number;
    avgDurationSec: number;
    sharePct: number;
  }>;
  kinds: { visitor: number; user: number; code: number };
}

export const visitorDay = (now = Date.now()): string => new Date(now).toISOString().slice(0, 10);

/** Not reversible and different every day; also different for every deployment. */
export function visitorKey(secret: string, day: string, ip: string, userAgent: string): string {
  return createHmac('sha256', secret).update(`${day}\u0000${ip}\u0000${userAgent.slice(0, 200)}`).digest('base64url').slice(0, 22);
}

const VALID_DEVICES = new Set<DeviceKind>(['desktop', 'mobile', 'tablet', 'unknown']);
const VALID_BOT_KINDS = new Set<BotKind>(['search_crawler', 'ai_crawler', 'preview_bot', 'monitor_seo', 'headless', 'script', 'bot']);
const VALID_SOURCE_CATEGORIES = new Set<TrafficSourceCategory>(['search', 'ai', 'social', 'referral', 'paid', 'direct', 'bot']);
const MAX_DAILY_DURATION_MS = 12 * 3_600_000;

export class VisitLog {
  constructor(private readonly db: Db) {}

  /**
   * Records that this visitor was seen, and what they did. Counting is
   * idempotent per day: the same visitor on the same day stays one row.
   */
  record(key: string, kind: VisitorKind, action: VisitRecordMeta = {}, now = Date.now()): void {
    const day = visitorDay(now);
    const country = normalizeCountryCode(action.country ?? null);
    const region = cleanGeoLabel(action.region ?? null);
    const city = cleanGeoLabel(action.city ?? null);
    const lat = parseCoord(action.lat ?? null, -90, 90);
    const lon = parseCoord(action.lon ?? null, -180, 180);
    const hasCoords = lat !== null && lon !== null && !(lat === 0 && lon === 0);
    const device: DeviceKind = action.device && VALID_DEVICES.has(action.device) ? action.device : 'unknown';
    const deltaMs = Math.min(Math.max(0, Math.round(action.durationDeltaMs ?? 0)), 120_000);
    const pageViews = action.pageView ? 1 : 0;
    const isBot = action.isBot ? 1 : 0;
    const botKind = action.isBot && action.botKind && VALID_BOT_KINDS.has(action.botKind) ? action.botKind : action.isBot ? 'bot' : null;
    const botLabel = action.isBot && action.botLabel ? action.botLabel.trim().slice(0, 48) : null;
    const source = (action.source ?? (isBot ? botLabel || 'Bot Crawler' : 'Direct')).trim().slice(0, 64) || 'Direct';
    const sourceCategory: TrafficSourceCategory =
      action.sourceCategory && VALID_SOURCE_CATEGORIES.has(action.sourceCategory)
        ? action.sourceCategory
        : isBot
          ? 'bot'
          : 'direct';

    this.db
      .prepare(
        `INSERT INTO visits (day, visitor, kind, first_at, last_at, scans, reports, duration_ms, country, region, city, lat, lon, device, page_views, is_bot, bot_kind, bot_label, source, source_category)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (day, visitor) DO UPDATE SET
           last_at = MAX(visits.last_at, excluded.last_at),
           -- An account or a code outranks "visitor" once seen on the same day.
           kind = CASE WHEN visits.kind = 'visitor' THEN excluded.kind ELSE visits.kind END,
           scans = visits.scans + excluded.scans,
           reports = visits.reports + excluded.reports,
           duration_ms = MIN(${MAX_DAILY_DURATION_MS}, visits.duration_ms + excluded.duration_ms),
           country = COALESCE(visits.country, excluded.country),
           region = COALESCE(visits.region, excluded.region),
           city = COALESCE(visits.city, excluded.city),
           lat = COALESCE(visits.lat, excluded.lat),
           lon = COALESCE(visits.lon, excluded.lon),
           device = CASE WHEN visits.device = 'unknown' THEN excluded.device ELSE visits.device END,
           page_views = MIN(500, visits.page_views + excluded.page_views),
           is_bot = MAX(visits.is_bot, excluded.is_bot),
           bot_kind = COALESCE(visits.bot_kind, excluded.bot_kind),
           bot_label = COALESCE(visits.bot_label, excluded.bot_label),
           source = CASE
             WHEN visits.source_category IN ('direct', 'bot') AND excluded.source_category NOT IN ('direct', 'bot') THEN excluded.source
             ELSE visits.source
           END,
           source_category = CASE
             WHEN visits.source_category IN ('direct', 'bot') AND excluded.source_category NOT IN ('direct', 'bot') THEN excluded.source_category
             ELSE visits.source_category
           END`,
      )
      .run(
        day,
        key,
        kind,
        now,
        now,
        action.scan ? 1 : 0,
        action.report ? 1 : 0,
        deltaMs,
        country,
        region,
        city,
        hasCoords ? lat : null,
        hasCoords ? lon : null,
        device,
        Math.max(1, pageViews),
        isBot,
        botKind,
        botLabel,
        source,
        sourceCategory,
      );
  }

  /** Enriches an existing visit row with async city/coordinates without storing any IP. */
  enrichLocation(day: string, key: string, loc: VisitorLocation): void {
    const country = normalizeCountryCode(loc.country);
    const region = cleanGeoLabel(loc.region);
    const city = cleanGeoLabel(loc.city);
    const lat = parseCoord(loc.lat, -90, 90);
    const lon = parseCoord(loc.lon, -180, 180);
    const hasCoords = lat !== null && lon !== null && !(lat === 0 && lon === 0);
    if (!country && !region && !city && !hasCoords) return;

    this.db
      .prepare(
        `UPDATE visits
         SET country = COALESCE(country, ?),
             region  = COALESCE(region, ?),
             city    = COALESCE(city, ?),
             lat     = COALESCE(lat, ?),
             lon     = COALESCE(lon, ?)
         WHERE day = ? AND visitor = ?`,
      )
      .run(country, region, city, hasCoords ? lat : null, hasCoords ? lon : null, day, key);
  }

  stats(days: number, filter: TrafficFilter = 'all', now = Date.now()): VisitStats {
    const from = new Date(now - (days - 1) * 86_400_000).toISOString().slice(0, 10);
    const activeFilter: TrafficFilter = filter === 'human' || filter === 'bot' ? filter : 'all';
    const filterSql = activeFilter === 'human' ? ' AND is_bot = 0' : activeFilter === 'bot' ? ' AND is_bot = 1' : '';

    const perDay = new Map<
      string,
      { date: string; visitors: number; humanVisitors: number; botVisitors: number; scanned: number; reported: number; avgDurationSec: number }
    >();
    for (let i = days - 1; i >= 0; i -= 1) {
      const date = new Date(now - i * 86_400_000).toISOString().slice(0, 10);
      perDay.set(date, { date, visitors: 0, humanVisitors: 0, botVisitors: 0, scanned: 0, reported: 0, avgDurationSec: 0 });
    }

    for (const row of this.db
      .prepare(
        `SELECT day,
                COUNT(*) AS visitors,
                SUM(is_bot = 0) AS humanVisitors,
                SUM(is_bot = 1) AS botVisitors,
                SUM(scans > 0) AS scanned,
                SUM(reports > 0) AS reported,
                AVG(duration_ms) AS avg_ms
         FROM visits WHERE day >= ?${filterSql} GROUP BY day`,
      )
      .all(from)) {
      const entry = perDay.get(String(row.day));
      if (!entry) continue;
      entry.visitors = Number(row.visitors ?? 0);
      entry.humanVisitors = Number(row.humanVisitors ?? 0);
      entry.botVisitors = Number(row.botVisitors ?? 0);
      entry.scanned = Number(row.scanned ?? 0);
      entry.reported = Number(row.reported ?? 0);
      entry.avgDurationSec = Math.round(Number(row.avg_ms ?? 0) / 1000);
    }

    const overallRow = this.db
      .prepare(
        `SELECT COUNT(*) AS allVisitors,
                SUM(is_bot = 0) AS humanVisitors,
                SUM(is_bot = 1) AS botVisitors
         FROM visits WHERE day >= ?`,
      )
      .get(from) as { allVisitors: number; humanVisitors: number | null; botVisitors: number | null };

    const totals = this.db
      .prepare(
        `SELECT COUNT(*) AS visitors,
                SUM(is_bot = 0) AS humanVisitors,
                SUM(is_bot = 1) AS botVisitors,
                SUM(scans > 0) AS scanned,
                SUM(reports > 0) AS reported,
                SUM(kind <> 'visitor') AS signedIn,
                SUM(kind = 'visitor') AS kindVisitor,
                SUM(kind = 'user') AS kindUser,
                SUM(kind = 'code') AS kindCode,
                SUM(duration_ms) AS totalMs,
                AVG(duration_ms) AS avgMs,
                AVG(page_views) AS avgPageViews
         FROM visits WHERE day >= ?${filterSql}`,
      )
      .get(from) as {
      visitors: number;
      humanVisitors: number | null;
      botVisitors: number | null;
      scanned: number | null;
      reported: number | null;
      signedIn: number | null;
      kindVisitor: number | null;
      kindUser: number | null;
      kindCode: number | null;
      totalMs: number | null;
      avgMs: number | null;
      avgPageViews: number | null;
    };

    const visitors = Number(totals.visitors ?? 0);
    const scanned = Number(totals.scanned ?? 0);
    const reported = Number(totals.reported ?? 0);
    const share = (part: number) => (visitors > 0 ? Math.round((part / visitors) * 1000) / 10 : null);
    const pct = (part: number) => (visitors > 0 ? Math.round((part / visitors) * 1000) / 10 : 0);

    const countries = (
      this.db
        .prepare(
          `SELECT COALESCE(country, 'UN') AS country,
                  COUNT(*) AS visitors,
                  SUM(scans > 0) AS scanned,
                  SUM(reports > 0) AS reported,
                  AVG(duration_ms) AS avg_ms
           FROM visits
           WHERE day >= ?${filterSql}
           GROUP BY COALESCE(country, 'UN')
           ORDER BY visitors DESC, scanned DESC`,
        )
        .all(from) as Array<{
        country: string;
        visitors: number;
        scanned: number | null;
        reported: number | null;
        avg_ms: number | null;
      }>
    ).map((row) => ({
      country: String(row.country),
      visitors: Number(row.visitors ?? 0),
      scanned: Number(row.scanned ?? 0),
      reported: Number(row.reported ?? 0),
      avgDurationSec: Math.round(Number(row.avg_ms ?? 0) / 1000),
      sharePct: pct(Number(row.visitors ?? 0)),
    }));

    const locations = (
      this.db
        .prepare(
          `SELECT COALESCE(country, 'UN') AS country,
                  NULLIF(TRIM(COALESCE(region, '')), '') AS region,
                  NULLIF(TRIM(COALESCE(city, '')), '') AS city,
                  AVG(lat) AS avg_lat,
                  AVG(lon) AS avg_lon,
                  COUNT(*) AS visitors,
                  SUM(scans > 0) AS scanned,
                  SUM(reports > 0) AS reported,
                  AVG(duration_ms) AS avg_ms
           FROM visits
           WHERE day >= ?${filterSql}
           GROUP BY COALESCE(country, 'UN'), COALESCE(city, ''), COALESCE(region, '')
           ORDER BY visitors DESC, scanned DESC, city IS NULL ASC`,
        )
        .all(from) as Array<{
        country: string;
        region: string | null;
        city: string | null;
        avg_lat: number | null;
        avg_lon: number | null;
        visitors: number;
        scanned: number | null;
        reported: number | null;
        avg_ms: number | null;
      }>
    ).map((row) => ({
      country: String(row.country),
      region: row.region ? String(row.region) : null,
      city: row.city ? String(row.city) : null,
      lat: row.avg_lat !== null && row.avg_lat !== undefined ? Math.round(Number(row.avg_lat) * 1000) / 1000 : null,
      lon: row.avg_lon !== null && row.avg_lon !== undefined ? Math.round(Number(row.avg_lon) * 1000) / 1000 : null,
      visitors: Number(row.visitors ?? 0),
      scanned: Number(row.scanned ?? 0),
      reported: Number(row.reported ?? 0),
      avgDurationSec: Math.round(Number(row.avg_ms ?? 0) / 1000),
      sharePct: pct(Number(row.visitors ?? 0)),
    }));

    const sources = (
      this.db
        .prepare(
          `SELECT COALESCE(NULLIF(TRIM(source), ''), 'Direct') AS source,
                  COALESCE(NULLIF(TRIM(source_category), ''), 'direct') AS category,
                  COUNT(*) AS visitors,
                  SUM(is_bot = 0) AS humanVisitors,
                  SUM(is_bot = 1) AS botVisitors,
                  SUM(scans > 0) AS scanned,
                  AVG(duration_ms) AS avg_ms
           FROM visits
           WHERE day >= ?${filterSql}
           GROUP BY COALESCE(NULLIF(TRIM(source), ''), 'Direct'), COALESCE(NULLIF(TRIM(source_category), ''), 'direct')
           ORDER BY visitors DESC, scanned DESC`,
        )
        .all(from) as Array<{
        source: string;
        category: string;
        visitors: number;
        humanVisitors: number | null;
        botVisitors: number | null;
        scanned: number | null;
        avg_ms: number | null;
      }>
    ).map((row) => ({
      source: String(row.source),
      category: VALID_SOURCE_CATEGORIES.has(row.category as TrafficSourceCategory) ? (row.category as TrafficSourceCategory) : 'direct',
      visitors: Number(row.visitors ?? 0),
      humanVisitors: Number(row.humanVisitors ?? 0),
      botVisitors: Number(row.botVisitors ?? 0),
      scanned: Number(row.scanned ?? 0),
      avgDurationSec: Math.round(Number(row.avg_ms ?? 0) / 1000),
      sharePct: pct(Number(row.visitors ?? 0)),
    }));

    const totalBotsInScope = Number(overallRow.botVisitors ?? 0);
    const botRows = (
      this.db
        .prepare(
          `SELECT COALESCE(NULLIF(TRIM(bot_label), ''), 'Automated Bot') AS label,
                  COALESCE(NULLIF(TRIM(bot_kind), ''), 'bot') AS kind,
                  COUNT(*) AS visitors,
                  AVG(duration_ms) AS avg_ms
           FROM visits
           WHERE day >= ? AND is_bot = 1
           GROUP BY COALESCE(NULLIF(TRIM(bot_label), ''), 'Automated Bot'), COALESCE(NULLIF(TRIM(bot_kind), ''), 'bot')
           ORDER BY visitors DESC`,
        )
        .all(from) as Array<{ label: string; kind: string; visitors: number; avg_ms: number | null }>
    ).map((row) => ({
      label: String(row.label),
      kind: VALID_BOT_KINDS.has(row.kind as BotKind) ? (row.kind as BotKind) : 'bot',
      visitors: Number(row.visitors ?? 0),
      avgDurationSec: Math.round(Number(row.avg_ms ?? 0) / 1000),
      sharePct: totalBotsInScope > 0 ? Math.round((Number(row.visitors ?? 0) / totalBotsInScope) * 1000) / 10 : 0,
    }));

    const devices = (
      this.db
        .prepare(
          `SELECT device,
                  COUNT(*) AS visitors,
                  AVG(duration_ms) AS avg_ms
           FROM visits
           WHERE day >= ?${filterSql}
           GROUP BY device
           ORDER BY visitors DESC`,
        )
        .all(from) as Array<{ device: string; visitors: number; avg_ms: number | null }>
    ).map((row) => {
      const device: DeviceKind = VALID_DEVICES.has(row.device as DeviceKind) ? (row.device as DeviceKind) : 'unknown';
      return {
        device,
        visitors: Number(row.visitors ?? 0),
        avgDurationSec: Math.round(Number(row.avg_ms ?? 0) / 1000),
        sharePct: pct(Number(row.visitors ?? 0)),
      };
    });

    return {
      filter: activeFilter,
      perDay: [...perDay.values()],
      totals: {
        visitors,
        humanVisitors: Number(totals.humanVisitors ?? 0),
        botVisitors: Number(totals.botVisitors ?? 0),
        scanned,
        reported,
        signedIn: Number(totals.signedIn ?? 0),
        totalDurationSec: Math.round(Number(totals.totalMs ?? 0) / 1000),
        avgDurationSec: Math.round(Number(totals.avgMs ?? 0) / 1000),
        avgPageViews: visitors > 0 ? Math.round(Number(totals.avgPageViews ?? 1) * 10) / 10 : 0,
      },
      breakdown: {
        allVisitors: Number(overallRow.allVisitors ?? 0),
        humanVisitors: Number(overallRow.humanVisitors ?? 0),
        botVisitors: Number(overallRow.botVisitors ?? 0),
      },
      conversion: { scanned: share(scanned), reported: share(reported) },
      countries,
      locations,
      sources,
      bots: botRows,
      devices,
      kinds: {
        visitor: Number(totals.kindVisitor ?? 0),
        user: Number(totals.kindUser ?? 0),
        code: Number(totals.kindCode ?? 0),
      },
    };
  }

  /** Individual visitor rows, newest activity first. */
  list(query: VisitListQuery = {}, now = Date.now()): { items: VisitRow[]; total: number } {
    const filter: TrafficFilter = query.filter === 'human' || query.filter === 'bot' ? query.filter : 'all';
    const limit = Math.min(Math.max(Math.trunc(query.limit ?? 100), 1), 500);
    const offset = Math.max(Math.trunc(query.offset ?? 0), 0);
    const where: string[] = [];
    const params: Array<string | number> = [];
    if (query.day && /^\d{4}-\d{2}-\d{2}$/.test(query.day)) {
      where.push('day = ?');
      params.push(query.day);
    } else {
      const days = Math.min(Math.max(Math.trunc(query.days ?? 30), 1), 365);
      where.push('day >= ?');
      params.push(new Date(now - (days - 1) * 86_400_000).toISOString().slice(0, 10));
    }
    if (filter !== 'all') where.push(filter === 'bot' ? 'is_bot = 1' : 'is_bot = 0');
    const clause = `WHERE ${where.join(' AND ')}`;

    const total = Number((this.db.prepare(`SELECT COUNT(*) AS n FROM visits ${clause}`).get(...params) as { n: number }).n ?? 0);
    const rows = this.db
      .prepare(
        `SELECT day, visitor, kind, first_at, last_at, duration_ms, page_views, scans, reports, is_bot, bot_kind, bot_label,
                source, source_category, device, country, region, city
         FROM visits ${clause}
         ORDER BY last_at DESC
         LIMIT ? OFFSET ?`,
      )
      .all(...params, limit, offset);

    const items = rows.map((row): VisitRow => {
      const isBot = Number(row.is_bot) === 1;
      const kind = String(row.kind);
      const device = String(row.device) as DeviceKind;
      const category = String(row.source_category) as TrafficSourceCategory;
      const botKind = row.bot_kind ? (String(row.bot_kind) as BotKind) : null;
      return {
        day: String(row.day),
        visitorId: String(row.visitor).slice(0, 8),
        kind: kind === 'user' || kind === 'code' ? kind : 'visitor',
        firstAt: Number(row.first_at),
        lastAt: Number(row.last_at),
        durationSec: Math.round(Number(row.duration_ms ?? 0) / 1000),
        pageViews: Number(row.page_views ?? 0),
        scans: Number(row.scans ?? 0),
        reports: Number(row.reports ?? 0),
        isBot,
        botKind: isBot ? (botKind && VALID_BOT_KINDS.has(botKind) ? botKind : 'bot') : null,
        botLabel: isBot && row.bot_label ? String(row.bot_label) : null,
        source: row.source ? String(row.source) : 'Direct',
        sourceCategory: VALID_SOURCE_CATEGORIES.has(category) ? category : 'direct',
        device: VALID_DEVICES.has(device) ? device : 'unknown',
        country: row.country ? String(row.country) : null,
        region: row.region ? String(row.region) : null,
        city: row.city ? String(row.city) : null,
      };
    });
    return { items, total };
  }

  purge(olderThanDay: string): number {
    return Number(this.db.prepare('DELETE FROM visits WHERE day < ?').run(olderThanDay).changes);
  }
}
