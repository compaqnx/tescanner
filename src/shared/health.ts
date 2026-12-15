/**
 * Battery health assessment, computed from a ScanReport.
 *
 * Shared by the browser (live results) and the report service (PDF), so the
 * verdict on screen and on paper always match. Ported and extended from the
 * mobile app's src/lib/systems/batteryHealth.ts.
 *
 * SOH (the number) is capacity retention, the industry definition. The car's
 * own BMS figure is preferred; otherwise usable energy / original energy.
 * The verdict also weighs signs of uneven ageing that a capacity number hides
 * (cell imbalance, one weak cell, a wide deterioration spread), and safety
 * faults (isolation, HV interlock) override it.
 */
import type { MessageKey } from './i18n/en.js';
import type { ScanReport } from './report.js';

export type Verdict = 'excellent' | 'good' | 'fair' | 'poor' | 'check' | 'unknown';
export type FactorState = 'good' | 'watch' | 'bad' | 'info';
export type SohSource = 'bms' | 'capacity' | 'obd';

export interface Factor {
  id: 'capacity' | 'balance' | 'weakest' | 'deterioration' | 'temperature' | 'isolation' | 'usage' | 'fastCharge';
  state: FactorState;
  value: number;
  unit: '%' | 'mV' | '°C' | 'kΩ' | 'cycles';
  /** 1-based cell number the value refers to, when relevant. */
  cellNo?: number;
}

export interface CellStats {
  count: number;
  minV: number;
  maxV: number;
  avgV: number;
  stdMv: number;
  deltaMv: number;
  minNo: number;
  maxNo: number;
  /**
   * Every cell reads the same value. Common on BMSs that report cells in
   * coarse steps (20 mV on Hyundai / Kia): the pack is balanced within one
   * step, and no single cell is "the lowest" or "the highest".
   */
  uniform: boolean;
}

export interface Assessment {
  sohPct: number | null;
  sohSource: SohSource | null;
  verdict: Verdict;
  verdictReason: MessageKey | null;
  referenceKwh: number | null;
  cells: CellStats | null;
  equivalentCycles: number | null;
  factors: Factor[];
}

/** Cells reading below this are absent slots (SNA / unpopulated), not real cells. */
const MIN_REAL_CELL_V = 1.5;

export function cellStats(report: ScanReport): CellStats | null {
  const cells = report.cellVoltages
    .map((value, index) => ({ value, no: index + 1 }))
    .filter((cell) => cell.value >= MIN_REAL_CELL_V && cell.value < 5);
  if (cells.length < 2) return null;
  let min = cells[0];
  let max = cells[0];
  let sum = 0;
  for (const cell of cells) {
    if (cell.value < min.value) min = cell;
    if (cell.value > max.value) max = cell;
    sum += cell.value;
  }
  const avg = sum / cells.length;
  const variance = cells.reduce((acc, cell) => acc + (cell.value - avg) ** 2, 0) / cells.length;
  return {
    count: cells.length,
    minV: min.value,
    maxV: max.value,
    avgV: avg,
    stdMv: Math.sqrt(variance) * 1000,
    deltaMv: (max.value - min.value) * 1000,
    minNo: min.no,
    maxNo: max.no,
    uniform: max.value - min.value < 0.0005,
  };
}

function baseVerdict(soh: number): Verdict {
  if (soh >= 90) return 'excellent';
  if (soh >= 80) return 'good';
  if (soh >= 70) return 'fair';
  return 'poor';
}

const ORDER: Verdict[] = ['excellent', 'good', 'fair', 'poor'];
function downgrade(verdict: Verdict): Verdict {
  const i = ORDER.indexOf(verdict);
  return i >= 0 && i < ORDER.length - 1 ? ORDER[i + 1] : verdict;
}

/** BMS-reported SOH outside this range is treated as a decoding error. */
const SOH_MIN = 30;
const SOH_MAX = 115;
/** Current / original capacity outside this range means a wrong reference (or value). */
const CAPACITY_RATIO_MIN = 50;
const CAPACITY_RATIO_MAX = 110;

/** Score 0..100 → state. */
function stateOf(score: number): FactorState {
  return score >= 80 ? 'good' : score >= 55 ? 'watch' : 'bad';
}

export function assess(report: ScanReport): Assessment {
  const { battery, counters, vehicle } = report;
  const factors: Factor[] = [];

  // 1. SOH and capacity retention.
  const referenceKwh = vehicle.nominalCapacityKwh ?? null;
  // Values outside the plausible range point to a decoding or reference
  // error rather than a battery that bad (or that good): no rating then.
  // Readings slightly above 100 % (new packs, BMS rounding) count as 100 %.
  let sohPct: number | null = null;
  let sohSource: SohSource | null = null;
  let implausible = false;
  if (battery.sohPct !== undefined) {
    if (battery.sohPct >= SOH_MIN && battery.sohPct <= SOH_MAX) {
      sohPct = Math.min(100, battery.sohPct);
      sohSource = battery.sohSource ?? 'bms';
    } else implausible = true;
  } else if (battery.nominalFullKwh !== undefined && referenceKwh) {
    const ratio = (battery.nominalFullKwh / referenceKwh) * 100;
    if (ratio >= CAPACITY_RATIO_MIN && ratio <= CAPACITY_RATIO_MAX) {
      sohPct = Math.min(100, ratio);
      sohSource = 'capacity';
    } else implausible = true;
  }
  if (sohPct !== null) {
    factors.push({
      id: 'capacity',
      value: sohPct,
      unit: '%',
      state: sohPct >= 80 ? 'good' : sohPct >= 70 ? 'watch' : 'bad',
    });
  }

  // 2. Cell balance: spread between highest and lowest cell.
  //    <= 15 mV ideal; ~50 mV balancing struggles; >= 150 mV bad.
  const cells = cellStats(report);
  const spreadMv =
    cells?.deltaMv ??
    (battery.cellVoltageMaxV !== undefined && battery.cellVoltageMinV !== undefined
      ? (battery.cellVoltageMaxV - battery.cellVoltageMinV) * 1000
      : null);
  let balanceScore: number | null = null;
  if (spreadMv !== null) {
    balanceScore =
      spreadMv <= 15
        ? 100
        : spreadMv <= 50
          ? 100 - ((spreadMv - 15) / 35) * 40
          : Math.max(0, 60 - ((spreadMv - 50) / 100) * 60);
    factors.push({ id: 'balance', value: spreadMv, unit: 'mV', state: stateOf(balanceScore) });
  }

  // 3. Weakest cell below the pack average (a lone weak cell limits the pack).
  let weakestScore: number | null = null;
  if (cells && cells.count >= 8) {
    const sagMv = (cells.avgV - cells.minV) * 1000;
    weakestScore = sagMv <= 10 ? 100 : Math.max(0, 100 - ((sagMv - 10) / 50) * 100);
    factors.push({ id: 'weakest', value: sagMv, unit: 'mV', state: stateOf(weakestScore), cellNo: cells.uniform ? undefined : cells.minNo });
  }

  // 4. Deterioration spread reported by the BMS (Hyundai/Kia).
  let deteriorationBad = false;
  if (battery.deteriorationMaxPct !== undefined && battery.deteriorationMinPct !== undefined) {
    const spread = Math.max(0, battery.deteriorationMaxPct - battery.deteriorationMinPct);
    const state: FactorState = spread <= 3 ? 'good' : spread <= 6 ? 'watch' : 'bad';
    deteriorationBad = state === 'bad';
    factors.push({ id: 'deterioration', value: spread, unit: '%', state, cellNo: battery.deteriorationMaxCellNo });
  }

  // 5. Module temperature spread (uneven cooling ages modules unevenly).
  //    The per-module list is finer than the BMS summary (often 0.5 °C steps).
  const temps = report.moduleTempsC;
  const tMax = temps.length >= 2 ? Math.max(...temps) : battery.tempMaxC;
  const tMin = temps.length >= 2 ? Math.min(...temps) : battery.tempMinC;
  if (tMax !== undefined && tMin !== undefined) {
    const spread = tMax - tMin;
    factors.push({
      id: 'temperature',
      value: spread,
      unit: '°C',
      state: spread <= 5 ? 'good' : spread <= 10 ? 'watch' : 'bad',
    });
  }

  // 6. Isolation resistance. UN ECE R100 requires >= 100 Ω/V for DC circuits
  //    (500 Ω/V when AC parts are connected). Below 100 Ω/V is a safety fault.
  let isolationBad = false;
  if (battery.isolationKohm !== undefined) {
    const volts = battery.packVoltageV && battery.packVoltageV > 50 ? battery.packVoltageV : 400;
    const ohmPerVolt = (battery.isolationKohm * 1000) / volts;
    const state: FactorState = ohmPerVolt < 100 ? 'bad' : ohmPerVolt < 500 ? 'watch' : 'good';
    isolationBad = state === 'bad';
    factors.push({ id: 'isolation', value: battery.isolationKohm, unit: 'kΩ', state });
  }

  // 7. Usage: equivalent full cycles (context only).
  //    AC + DC when both are known: the total-charged counter also counts
  //    regenerative braking, which overstates cycles by 10-25 %.
  const charged =
    counters.acChargedKwh !== undefined && counters.dcChargedKwh !== undefined
      ? counters.acChargedKwh + counters.dcChargedKwh
      : counters.chargedKwh ?? (counters.acChargedKwh ?? counters.dcChargedKwh);
  const cycleBase = referenceKwh ?? battery.nominalFullKwh;
  const equivalentCycles = charged !== undefined && cycleBase ? charged / cycleBase : null;
  if (equivalentCycles !== null) {
    factors.push({ id: 'usage', value: equivalentCycles, unit: 'cycles', state: 'info' });
  }

  // 8. DC fast-charging share (by sessions, else by energy). Context, flagged when dominant.
  let dcShare: number | null = null;
  if (counters.acChargeCount !== undefined && counters.dcChargeCount !== undefined) {
    const total = counters.acChargeCount + counters.dcChargeCount;
    if (total > 0) dcShare = (counters.dcChargeCount / total) * 100;
  } else if (counters.acChargedKwh !== undefined && counters.dcChargedKwh !== undefined) {
    const total = counters.acChargedKwh + counters.dcChargedKwh;
    if (total > 0) dcShare = (counters.dcChargedKwh / total) * 100;
  }
  if (dcShare !== null) {
    factors.push({ id: 'fastCharge', value: dcShare, unit: '%', state: dcShare > 70 ? 'watch' : 'info' });
  }

  // Verdict.
  let verdict: Verdict = sohPct === null ? 'unknown' : baseVerdict(sohPct);
  let verdictReason: MessageKey | null = null;
  if (implausible) verdictReason = 'verdict.reason.implausible';
  else if (sohPct === null && battery.nominalFullKwh !== undefined && !referenceKwh) verdictReason = 'verdict.reason.noReference';
  if (isolationBad || battery.hvilFault) {
    verdict = 'check';
    verdictReason = 'verdict.reason.safety';
  } else if (sohPct !== null) {
    const uneven =
      [balanceScore, weakestScore].some((score) => score !== null && score < 55) || deteriorationBad;
    if (uneven) {
      const lowered = downgrade(verdict);
      if (lowered !== verdict) {
        verdict = lowered;
        verdictReason = 'verdict.reason.uneven';
      }
    }
  }

  return { sohPct, sohSource, verdict, verdictReason, referenceKwh, cells, equivalentCycles, factors };
}

/**
 * Energy charged other than from AC, when the car reports only the total and
 * the AC part: total − AC = DC charging + regenerative braking (the BMS counts
 * both as charge), so it is not a DC figure and is not used for the DC share.
 */
export function nonAcChargedKwh(report: ScanReport): number | null {
  const { chargedKwh, acChargedKwh, dcChargedKwh } = report.counters;
  if (dcChargedKwh !== undefined || chargedKwh === undefined || acChargedKwh === undefined) return null;
  return chargedKwh >= acChargedKwh ? chargedKwh - acChargedKwh : null;
}
