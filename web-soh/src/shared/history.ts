/**
 * Battery history of one car: the figures of each saved scan, and what changed
 * between the first and the newest. Pure functions, shared by the service
 * (which builds the points) and the account page (which draws them).
 */
import { assess, type SohSource, type Verdict } from './health.js';
import type { ScanReport } from './report.js';

export interface HistoryPoint {
  id: string;
  /** When the car was read (ms). */
  scannedAt: number;
  /** Measurement origin: direct OBD scan vs user charging-session manual estimation. */
  sourceKind?: 'obd' | 'manual';
  sohPct: number | null;
  sohSource: SohSource | null;
  verdict: Verdict;
  usableKwh: number | null;
  /** The pack's energy when new, as this scan knew it. */
  referenceKwh: number | null;
  odometerKm: number | null;
  cellDeltaMv: number | null;
  cellMinV: number | null;
  cellMaxV: number | null;
  tempMaxC: number | null;
  chargedKwh: number | null;
  dischargedKwh: number | null;
  dtcCount: number;
  confidenceLowPct?: number | null;
  confidenceHighPct?: number | null;
  marginPct?: number | null;
  sessionCount?: number | null;
}

const value = (n: number | undefined | null): number | null => (n === undefined || n === null || !Number.isFinite(n) ? null : n);

/** One saved scan as a history point. `fallback` is the summary row, when the full report was not kept. */
export function historyPoint(
  id: string,
  scannedAt: number,
  report: ScanReport | null,
  fallback: { soh: number | null; verdict: string } = { soh: null, verdict: 'unknown' },
): HistoryPoint {
  if (!report) {
    return {
      id,
      scannedAt,
      sourceKind: 'obd',
      sohPct: fallback.soh,
      sohSource: null,
      verdict: fallback.verdict as Verdict,
      usableKwh: null,
      referenceKwh: null,
      odometerKm: null,
      cellDeltaMv: null,
      cellMinV: null,
      cellMaxV: null,
      tempMaxC: null,
      chargedKwh: null,
      dischargedKwh: null,
      dtcCount: 0,
    };
  }
  const health = assess(report);
  const temps = report.moduleTempsC.filter((t) => Number.isFinite(t));
  return {
    id,
    scannedAt,
    sourceKind: 'obd',
    sohPct: health.sohPct === null ? null : Math.round(health.sohPct * 10) / 10,
    sohSource: health.sohSource,
    verdict: health.verdict,
    usableKwh: value(report.battery.nominalFullKwh),
    referenceKwh: value(health.referenceKwh ?? report.vehicle.nominalCapacityKwh),
    odometerKm: value(report.vehicle.odometerKm),
    cellDeltaMv: health.cells ? Math.round(health.cells.deltaMv) : null,
    cellMinV: health.cells ? health.cells.minV : value(report.battery.cellVoltageMinV),
    cellMaxV: health.cells ? health.cells.maxV : value(report.battery.cellVoltageMaxV),
    tempMaxC: value(report.battery.tempMaxC) ?? (temps.length ? Math.max(...temps) : null),
    chargedKwh: value(report.counters.chargedKwh),
    dischargedKwh: value(report.counters.dischargedKwh),
    dtcCount: report.dtcs.length,
  };
}

/** One saved manual SOH measurement as a history point. */
export function manualHistoryPoint(entry: {
  id: string;
  measuredAt: number;
  sohPct: number | null;
  verdict: Verdict;
  usableKwh: number | null;
  originalUsableKwh: number;
  odometerKm: number | null;
  confidenceLowPct: number | null;
  confidenceHighPct: number | null;
  marginPct: number | null;
  sessionCount: number;
}): HistoryPoint {
  return {
    id: `manual:${entry.id}`,
    scannedAt: entry.measuredAt,
    sourceKind: 'manual',
    sohPct: entry.sohPct,
    sohSource: null,
    verdict: entry.verdict,
    usableKwh: entry.usableKwh,
    referenceKwh: entry.originalUsableKwh,
    odometerKm: entry.odometerKm,
    cellDeltaMv: null,
    cellMinV: null,
    cellMaxV: null,
    tempMaxC: null,
    chargedKwh: null,
    dischargedKwh: null,
    dtcCount: 0,
    confidenceLowPct: entry.confidenceLowPct,
    confidenceHighPct: entry.confidenceHighPct,
    marginPct: entry.marginPct,
    sessionCount: entry.sessionCount,
  };
}

export type HistoryTrend = 'declining' | 'stable' | 'improved' | 'unknown';

export interface HistorySummary {
  first: HistoryPoint;
  last: HistoryPoint;
  scans: number;
  days: number;
  /** Distance driven between the first and the newest scan (needs both odometers). */
  km: number | null;
  /** Newest minus first, in percentage points. */
  sohChange: number | null;
  /** Change per year, when the scans are at least 60 days apart. */
  sohPerYear: number | null;
  /** Change per 10 000 km, when at least 1 000 km were driven. */
  sohPer10kKm: number | null;
  usableChangeKwh: number | null;
  cellDeltaChangeMv: number | null;
  chargedKwh: number | null;
  /** Energy charged in between, divided by the pack size: full charge cycles. */
  cycles: number | null;
  trend: HistoryTrend;
  /** The two SOH figures were worked out differently, so their difference is rough. */
  mixedSources: boolean;
  /** Lowest and highest SOH over all scans. */
  sohMin: number | null;
  sohMax: number | null;
}

/** Changes below this many points are within what one scan to the next can drift. */
export const STABLE_BAND_PCT = 1;

const DAY = 86_400_000;

const diff = (a: number | null, b: number | null): number | null => (a === null || b === null ? null : b - a);

/** Oldest first. Null with fewer than two scans. */
export function summarizeHistory(input: HistoryPoint[]): HistorySummary | null {
  const points = [...input].sort((a, b) => a.scannedAt - b.scannedAt);
  if (points.length < 2) return null;
  const first = points[0]!;
  const last = points[points.length - 1]!;
  const days = Math.max(0, (last.scannedAt - first.scannedAt) / DAY);
  const km = diff(first.odometerKm, last.odometerKm);
  const kmDriven = km !== null && km >= 0 ? km : null;
  const sohChange = diff(first.sohPct, last.sohPct);
  const sohs = points.map((p) => p.sohPct).filter((v): v is number => v !== null);
  const charged = diff(first.chargedKwh, last.chargedKwh);
  const chargedKwh = charged !== null && charged >= 0 ? charged : null;
  const pack = last.referenceKwh ?? first.referenceKwh;
  // Halves round away from zero, so a loss of 2.25 reads 2.3 like a gain would.
  const round = (n: number, digits: number) => (Math.sign(n) * Math.round(Math.abs(n) * 10 ** digits)) / 10 ** digits;

  let trend: HistoryTrend = 'unknown';
  if (sohChange !== null) trend = sohChange <= -STABLE_BAND_PCT ? 'declining' : sohChange >= STABLE_BAND_PCT ? 'improved' : 'stable';

  const hasObd = points.some((p) => (p.sourceKind ?? 'obd') === 'obd');
  const hasManual = points.some((p) => p.sourceKind === 'manual');
  const obdSources = new Set(points.filter((p) => (p.sourceKind ?? 'obd') === 'obd' && p.sohSource !== null).map((p) => p.sohSource));

  return {
    first,
    last,
    scans: points.length,
    days: Math.round(days),
    km: kmDriven,
    sohChange: sohChange === null ? null : round(sohChange, 1),
    sohPerYear: sohChange !== null && days >= 60 ? round((sohChange / days) * 365, 1) : null,
    sohPer10kKm: sohChange !== null && kmDriven !== null && kmDriven >= 1000 ? round((sohChange / kmDriven) * 10_000, 1) : null,
    usableChangeKwh: (() => {
      const change = diff(first.usableKwh, last.usableKwh);
      return change === null ? null : round(change, 1);
    })(),
    cellDeltaChangeMv: diff(first.cellDeltaMv, last.cellDeltaMv),
    chargedKwh: chargedKwh === null ? null : Math.round(chargedKwh),
    cycles: chargedKwh !== null && pack ? round(chargedKwh / pack, 1) : null,
    trend,
    mixedSources: (hasObd && hasManual) || obdSources.size > 1,
    sohMin: sohs.length ? Math.min(...sohs) : null,
    sohMax: sohs.length ? Math.max(...sohs) : null,
  };
}
