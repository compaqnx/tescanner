/**
 * Hyundai / Kia / Genesis BEVs (Kona Electric, e-Niro, e-Soul, Ioniq 5/6, EV6,
 * GV60). Battery management system at 0x7E4 → 0x7EC, UDS ReadDataByIdentifier.
 *
 * Byte offsets count from the positive response SID (0x62 = offset 0) and were
 * cross-checked between EVNotiPi (kona_ev.py), JejuSoul OBD-PIDs-for-HKMC-EVs
 * (Torque CSVs) and OVMS (vehicle_kianiroev, vehicle_hyundai_ioniq5).
 * Where sources disagree the majority / most plausible reading is used and noted.
 */
import type { BatteryInfo, Counters } from '../../shared/report';
import { ObdError, type EcuAddress } from '../obd/elm327';
import { assignDefined, Bytes, scale } from './bytes';
import { readDtcs, readStandardObd, readVin, decodeVin } from './obd2';
import type { ScanContext, VehicleDriver } from './types';

export const BMS: EcuAddress = { tx: 0x7e4, rx: 0x7ec };

export interface Decoded0101 {
  battery: Partial<BatteryInfo>;
  counters: Partial<Counters>;
  moduleTempsC: number[];
}

/** PID 0x0101: SOC, pack V/A, temps, power limits, cumulative counters, isolation. */
export function decode0101(payload: Uint8Array): Decoded0101 {
  const b = new Bytes(payload);
  const moduleTempsC = [19, 20, 21, 22].map((o) => b.s8(o)).filter((v): v is number => v !== undefined);
  const operatingSeconds = b.u32(49);
  const isolation = b.u16(60);
  return {
    battery: {
      socBmsPct: scale(b.u8(7), 0.5),
      maxChargePowerKw: scale(b.u16(8), 0.01),
      maxDischargePowerKw: scale(b.u16(10), 0.01),
      packCurrentA: scale(b.s16(13), 0.1),
      packVoltageV: scale(b.u16(15), 0.1),
      // Signed per Torque/EVNotiPi (OVMS reads unsigned; sub-zero packs prove signed).
      tempMaxC: b.s8(17),
      tempMinC: b.s8(18),
      tempInletC: b.s8(25),
      cellVoltageMaxV: scale(b.u8(26), 0.02),
      cellVoltageMaxNo: b.u8(27) || undefined,
      cellVoltageMinV: scale(b.u8(28), 0.02),
      cellVoltageMinNo: b.u8(29) || undefined,
      auxBatteryV: scale(b.u8(32), 0.1),
      // 0 and 0xFFFF are "not available"; the BMS caps healthy readings at ~1000 kΩ.
      isolationKohm: isolation !== undefined && isolation > 0 && isolation < 0xffff ? isolation : undefined,
    },
    counters: {
      chargedAh: scale(b.u32(33), 0.1),
      dischargedAh: scale(b.u32(37), 0.1),
      chargedKwh: scale(b.u32(41), 0.1),
      dischargedKwh: scale(b.u32(45), 0.1),
      operatingHours: operatingSeconds === undefined ? undefined : operatingSeconds / 3600,
    },
    moduleTempsC,
  };
}

/** PIDs 0x0102-0x0104 and (E-GMP) 0x010A-0x010C: 32 cell voltages each, /50 V. */
export function decodeCellPage(payload: Uint8Array): number[] {
  const b = new Bytes(payload);
  const cells: number[] = [];
  for (let i = 0; i < 32; i += 1) {
    const raw = b.u8(7 + i);
    if (raw === undefined) break;
    cells.push(raw / 50);
  }
  return cells;
}

export interface Decoded0105 {
  battery: Partial<BatteryInfo>;
  /** Cells 97 and 98 on 98-cell packs (Kona / Niro 64 kWh). */
  extraCells: number[];
}

/** PID 0x0105: SOH, deterioration, displayed SOC. */
export function decode0105(payload: Uint8Array): Decoded0105 {
  const b = new Bytes(payload);
  const soh = scale(b.u16(28), 0.1);
  return {
    battery: {
      sohPct: soh !== undefined && soh > 0 && soh <= 110 ? soh : undefined,
      sohSource: soh !== undefined && soh > 0 && soh <= 110 ? 'bms' : undefined,
      deteriorationMaxCellNo: b.u8(30) || undefined,
      deteriorationMinPct: scale(b.u16(31), 0.1),
      deteriorationMinCellNo: b.u8(33) || undefined,
      socDisplayPct: scale(b.u8(34), 0.5),
    },
    extraCells: [b.u8(37), b.u8(38)].filter((v): v is number => v !== undefined && v > 0).map((v) => v / 50),
  };
}

/** Original capacity by number of cells in series, where unambiguous. */
const CAPACITY_BY_CELLS: Record<number, number> = { 98: 64, 144: 58, 180: 72.6, 192: 77.4 };

const KIA_WMI = ['KNA', 'KNC', 'KND', 'KNE', 'U5Y', 'U6Y', '5XY'];

async function optional(ctx: ScanContext, pid: string): Promise<Uint8Array | undefined> {
  try {
    return await ctx.elm.request(BMS, pid);
  } catch (error) {
    if (error instanceof ObdError && (error.code === 'aborted' || error.code === 'disconnected')) throw error;
    ctx.log(`${pid}: ${(error as Error).message}`);
    return undefined;
  }
}

export const hyundaiKiaDriver: VehicleDriver = {
  id: 'hyundai-kia',
  steps: ['identify', 'obd', 'battery', 'cells', 'dtc'],
  async run(ctx) {
    const { report } = ctx;
    await ctx.elm.setProtocol('6');

    ctx.step('identify');
    let vin = report.vehicle.vin ?? (await readVin(ctx));
    if (!vin) {
      // Most HMG ECUs also answer UDS 22F190 (VIN).
      const payload = await optional(ctx, '22F190');
      vin = payload ? decodeVin(payload, 3) : undefined;
      if (vin) report.vehicle.vin = vin;
    }
    if (vin) report.vehicle.make = KIA_WMI.some((w) => vin!.startsWith(w)) ? 'Kia' : vin.startsWith('KMT') ? 'Genesis' : 'Hyundai';
    ctx.update();

    ctx.step('obd');
    await readStandardObd(ctx);

    ctx.step('battery');
    const p0101 = await ctx.elm.request(BMS, '220101');
    const d0101 = decode0101(p0101);
    assignDefined(report.battery, d0101.battery);
    assignDefined(report.counters, d0101.counters);
    report.moduleTempsC = d0101.moduleTempsC;
    ctx.update();

    const p0105 = await optional(ctx, '220105');
    const d0105 = p0105 ? decode0105(p0105) : undefined;
    if (d0105) assignDefined(report.battery, d0105.battery);
    ctx.update();

    ctx.step('cells');
    const cells: number[] = [];
    for (const pid of ['220102', '220103', '220104']) {
      const page = await optional(ctx, pid);
      if (page) cells.push(...decodeCellPage(page));
      report.cellVoltages = cells.filter((v) => v > 0);
      ctx.update();
    }
    // E-GMP packs (Ioniq 5/6, EV6, GV60) have up to 192 cells on three more pages.
    const egmp = await optional(ctx, '22010A');
    if (egmp) {
      cells.push(...decodeCellPage(egmp));
      for (const pid of ['22010B', '22010C']) {
        const page = await optional(ctx, pid);
        if (page) cells.push(...decodeCellPage(page));
      }
    } else if (d0105) {
      cells.push(...d0105.extraCells);
    }
    report.cellVoltages = cells.filter((v) => v > 0);
    report.vehicle.chemistry = 'NMC (Li-ion)';
    const series = report.cellVoltages.length;
    if (ctx.options.userCapacityKwh) {
      report.vehicle.nominalCapacityKwh = ctx.options.userCapacityKwh;
      report.vehicle.nominalCapacitySource = 'user';
    } else if (CAPACITY_BY_CELLS[series]) {
      report.vehicle.nominalCapacityKwh = CAPACITY_BY_CELLS[series];
      report.vehicle.nominalCapacitySource = 'profile';
    }
    ctx.log(`${series} cells read.`);
    ctx.update();

    ctx.step('dtc');
    await readDtcs(ctx);
    report.meta.experimental = true;
  },
};
