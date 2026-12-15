/**
 * Hyundai / Kia / Genesis BEVs (Kona Electric, e-Niro, e-Soul, Ioniq 5/6, EV6,
 * GV60). Battery management system at 0x7E4 → 0x7EC, UDS ReadDataByIdentifier.
 *
 * Byte offsets count from the positive response SID (0x62 = offset 0) and were
 * cross-checked between EVNotiPi (kona_ev.py), JejuSoul OBD-PIDs-for-HKMC-EVs
 * (Torque CSVs) and OVMS (vehicle_kianiroev, vehicle_hyundai_ioniq5).
 * Where sources disagree the majority / most plausible reading is used and noted.
 *
 * Older packs (Ioniq 28 kWh, Soul EV 27/30 kWh) answer only KWP service 0x21
 * ("2101" → "61 01 …"): the data is the same, one header byte shorter, so the
 * reply is padded by one byte and decoded with the same offsets (OVMS
 * vehicle_hyundai_ioniqvfl, JejuSoul Ioniq 28 / Soul EV PIDs).
 */
import type { BatteryInfo, Counters } from '../../shared/report';
import { ObdError, type EcuAddress } from '../obd/elm327';
import { assignDefined, Bytes, scale } from './bytes';
import { readDtcs, readStandardObd, readVin, decodeVin, findVin } from './obd2';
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
  // The BMS reports both power limits as 0 when the car is not in READY
  // (parked, charging or only the 12 V side awake): that is "not reported",
  // not a battery that can deliver nothing.
  const maxCharge = scale(b.u16(8), 0.01);
  const maxDischarge = scale(b.u16(10), 0.01);
  const limitsLive = Boolean(maxCharge || maxDischarge);
  return {
    battery: {
      socBmsPct: scale(b.u8(7), 0.5),
      maxChargePowerKw: limitsLive ? maxCharge : undefined,
      maxDischargePowerKw: limitsLive ? maxDischarge : undefined,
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

/**
 * PID 0x0105: SOH, deterioration, displayed SOC.
 *
 * Bytes 28-29 are the pack's State of Health. Byte 30 is only the NUMBER of
 * the most deteriorated cell: no source (JejuSoul Torque CSV, OVMS
 * kn_can_poll.cpp, EVNotiPi kona_ev.py) has a "maximum deterioration %" field.
 * Bytes 31-32 are a separate "minimum deterioration %" whose meaning is not
 * documented, so it is shown as the BMS reports it and never combined with
 * the SOH into a spread (doing so turned 96.2 % and 2.0 % into a 94 % "bad"
 * spread on a healthy Kona).
 */
export function decode0105(payload: Uint8Array): Decoded0105 {
  const b = new Bytes(payload);
  const raw = scale(b.u16(28), 0.1);
  const soh = raw !== undefined && raw >= 50 && raw <= 110 ? raw : undefined;
  const minDeterioration = scale(b.u16(31), 0.1);
  const cellNo = (value: number | undefined) => (value !== undefined && value >= 1 && value <= 192 ? value : undefined);
  return {
    battery: {
      sohPct: soh,
      sohSource: soh !== undefined ? 'bms' : undefined,
      deteriorationMaxCellNo: cellNo(b.u8(30)),
      deteriorationMinPct: minDeterioration !== undefined && minDeterioration <= 100 ? minDeterioration : undefined,
      deteriorationMinCellNo: cellNo(b.u8(33)),
      socDisplayPct: scale(b.u8(34), 0.5),
    },
    extraCells: [b.u8(37), b.u8(38)].filter((v): v is number => v !== undefined && v > 0).map((v) => v / 50),
  };
}

/** Instrument cluster: odometer (UDS 22 B002). */
export const CLUSTER: EcuAddress = { tx: 0x7c6, rx: 0x7ce };
/** Vehicle control unit: VIN (KWP 1A 80, as OVMS vehicle_kianiroev reads it). */
export const VMCU: EcuAddress = { tx: 0x7e2, rx: 0x7ea };

/** Odometer candidates: offsets 9-11 (EVNotiPi kona_ev.py, OVMS Niro) and 12-14 (OVMS Kona branch). */
const ODOMETER_OFFSETS = [9, 12] as const;

/**
 * Odometer from the cluster's 22B002 reply, in km. The sources disagree on
 * where the 24-bit value sits, so both places are read and a value is only
 * accepted when it is plausible: not empty, not a fill value, and — when the
 * battery's lifetime discharged energy is known — matching an EV's real
 * consumption (60-400 Wh/km including losses and the 12 V side). When both
 * places pass, the one most sources use (9-11) wins.
 */
export function decodeOdometer(payload: Uint8Array, dischargedKwh?: number): number | undefined {
  const b = new Bytes(payload);
  const plausible = ODOMETER_OFFSETS.map((offset) => {
    const hi = b.u8(offset);
    const lo = b.u16(offset + 1);
    return hi === undefined || lo === undefined ? undefined : hi * 65536 + lo;
  }).filter((km): km is number => {
    if (km === undefined || km <= 0 || km >= 0xffffff || km > 1_500_000) return false;
    if (dischargedKwh === undefined || dischargedKwh < 50) return true;
    const whPerKm = (dischargedKwh * 1000) / km;
    return whPerKm >= 60 && whPerKm <= 400;
  });
  return plausible[0];
}

/** World manufacturer identifiers of Hyundai Motor Group plants (Korea, Czechia, Turkey, USA, India). */
const HMG_WMI = /^(KM[A-Z]|KN[A-Z]|TMA|NLH|5NP|5NM|5NT|5XY|U5Y|U6Y|MAL|MZB)/;

/** Cells per page; a page that does not answer keeps its place with zeros (= not available). */
const CELLS_PER_PAGE = 32;

const KIA_WMI = ['KNA', 'KNC', 'KND', 'KNE', 'U5Y', 'U6Y', '5XY'];

/** UDS "22 01 xx", or KWP "21 xx" padded to the UDS offsets on older packs. */
async function readPid(ctx: ScanContext, kwp: boolean, did: number): Promise<Uint8Array> {
  const hex = did.toString(16).toUpperCase().padStart(2, '0');
  if (!kwp) return ctx.elm.request(BMS, `2201${hex}`);
  const reply = await ctx.elm.request(BMS, `21${hex}`);
  return Uint8Array.of(0x62, ...reply);
}

async function optional(
  ctx: ScanContext,
  pid: string | (() => Promise<Uint8Array>),
  label = typeof pid === 'string' ? pid : 'BMS',
): Promise<Uint8Array | undefined> {
  try {
    return typeof pid === 'string' ? await ctx.elm.request(BMS, pid) : await pid();
  } catch (error) {
    if (error instanceof ObdError && (error.code === 'aborted' || error.code === 'disconnected')) throw error;
    ctx.log(`${label}: ${(error as Error).message}`);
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
      // Kona / Niro do not answer OBD mode 09 on every model year; the VMCU
      // gives the VIN through KWP 1A 80 (OVMS vehicle_kianiroev), and most
      // HMG control units also answer UDS 22 F190.
      const vmcu = await optional(ctx, () => ctx.elm.request(VMCU, '1A80'), 'VIN (VMCU 1A80)');
      vin = vmcu ? findVin(vmcu.subarray(2), HMG_WMI) : undefined;
      if (!vin) {
        const payload = await optional(ctx, '22F190');
        vin = payload ? decodeVin(payload, 3) : undefined;
      }
      if (vin) report.vehicle.vin = vin;
    }
    if (vin) report.vehicle.make = KIA_WMI.some((w) => vin!.startsWith(w)) ? 'Kia' : vin.startsWith('KMT') ? 'Genesis' : 'Hyundai';
    ctx.update();

    ctx.step('obd');
    await readStandardObd(ctx);

    ctx.step('battery');
    let kwp = false;
    let p0101: Uint8Array;
    try {
      p0101 = await readPid(ctx, false, 0x01);
    } catch (error) {
      if (error instanceof ObdError && (error.code === 'aborted' || error.code === 'disconnected')) throw error;
      ctx.log(`220101: ${(error as Error).message}; trying KWP 2101 (Ioniq 28 kWh, Soul EV).`);
      kwp = true;
      p0101 = await readPid(ctx, true, 0x01);
    }
    const d0101 = decode0101(p0101);
    assignDefined(report.battery, d0101.battery);
    assignDefined(report.counters, d0101.counters);
    report.moduleTempsC = d0101.moduleTempsC;
    ctx.update();

    const p0105 = await optional(ctx, () => readPid(ctx, kwp, 0x05));
    const d0105 = p0105 ? decode0105(p0105) : undefined;
    if (d0105) assignDefined(report.battery, d0105.battery);
    ctx.update();

    // The odometer is not in the standard OBD set on these cars (PID A6 is
    // not answered): the instrument cluster has it, while it is awake.
    if (report.vehicle.odometerKm === undefined) {
      const cluster = await optional(ctx, () => ctx.elm.request(CLUSTER, '22B002'), 'Odometer (cluster 22B002)');
      const km = cluster ? decodeOdometer(cluster, report.counters.dischargedKwh) : undefined;
      if (km !== undefined) {
        report.vehicle.odometerKm = km;
        ctx.update();
      } else if (cluster) {
        ctx.log('Odometer (cluster 22B002): reply did not hold a plausible distance.');
      }
    }

    ctx.step('cells');
    // Cell numbers must not shift when a page is lost: zeros keep its place.
    const cells: number[] = [];
    let missingPages = 0;
    const addPage = (page: Uint8Array | undefined) => {
      const decoded = page ? decodeCellPage(page) : [];
      if (decoded.length === 0) missingPages += 1;
      cells.push(...decoded, ...new Array<number>(Math.max(0, CELLS_PER_PAGE - decoded.length)).fill(0));
    };
    const publish = () => {
      const trimmed = [...cells];
      while (trimmed.length && trimmed[trimmed.length - 1] === 0) trimmed.pop();
      report.cellVoltages = trimmed;
    };
    for (const did of [0x02, 0x03, 0x04]) {
      addPage(await optional(ctx, () => readPid(ctx, kwp, did)));
      publish();
      ctx.update();
    }
    // E-GMP packs (Ioniq 5/6, EV6, GV60) have up to 192 cells on three more pages.
    const egmp = kwp ? undefined : await optional(ctx, '22010A');
    if (egmp) {
      addPage(egmp);
      for (const pid of ['22010B', '22010C']) addPage(await optional(ctx, pid));
    } else if (d0105?.extraCells.length) {
      // Cells 97 and 98 (Kona / Niro 64 kWh) follow cell 96.
      cells.length = 3 * CELLS_PER_PAGE;
      cells.push(...d0105.extraCells);
    }
    publish();
    report.vehicle.chemistry = 'NMC (Li-ion)';
    const read = report.cellVoltages.filter((v) => v > 0).length;
    if (missingPages > 0 && read > 0) report.battery.cellCountExpected = report.cellVoltages.length;
    // The original capacity is not inferred from the cell count: the same count
    // covers several packs (144 cells = 58 or 63 kWh, 192 = 77.4 or 84 kWh).
    // The BMS reports SOH itself; the operator's choice only feeds the cycle count.
    if (ctx.options.userCapacityKwh) {
      report.vehicle.nominalCapacityKwh = ctx.options.userCapacityKwh;
      report.vehicle.nominalCapacitySource = 'user';
    }
    ctx.log(`${read} cells read${missingPages ? ` (${missingPages} page(s) not available)` : ''}.`);
    ctx.update();

    ctx.step('dtc');
    await readDtcs(ctx);
    report.meta.experimental = true;
  },
};
