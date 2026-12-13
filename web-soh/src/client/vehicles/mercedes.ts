/**
 * Mercedes-Benz group electric cars.
 *
 * smart EQ fortwo / forfour (C453 / W453, 2017-2024, 17.6 kWh, 96 cells):
 *   battery controller (Renault-type "LBC") at 0x79B → 0x7BB, KWP service 0x21,
 *   body controller at 0x745 → 0x765 for the VIN.
 * smart fortwo electric drive (451, 2012-2016, 17.6 kWh, 93 cells):
 *   battery controller at 0x7E7 → 0x7EF, UDS service 0x22.
 * Mercedes EQA / EQB (243) and EQV (447): "battery module" at 0x7E5 → 0x7ED,
 *   UDS service 0x22. These cars give state of charge, voltage and coolant
 *   temperature to a generic adapter, but no state of health or cell data
 *   (only the dealer tool reads those), so their report has live values only.
 *
 * Offsets count from the response SID (0x61 / 0x62 = offset 0), converted from
 * OVMS vehicle_smarteq (eq_can_poll.cpp, which strips SID + local id) and
 * vehicle_smarted (ed_can_poll.cpp, which strips SID + DID), cross-checked
 * against the OBDb smart-fortwo and Mercedes-Benz-EQA/EQB signal sets.
 *
 * EQC (N293) and EQE / EQS (EVA2) are not covered: their diagnostics need a
 * Mercedes certificate and generic adapters get no answer.
 */
import type { BatteryInfo, Counters } from '../../shared/report';
import { ObdError, type EcuAddress } from '../obd/elm327';
import { assignDefined, Bytes, scale } from './bytes';
import { decodeVin, findVin, readDtcs, readStandardObd, readVin } from './obd2';
import type { ScanContext, VehicleDriver } from './types';

export const SMART_EQ_LBC: EcuAddress = { tx: 0x79b, rx: 0x7bb };
export const SMART_EQ_BCM: EcuAddress = { tx: 0x745, rx: 0x765 };
export const SMART_ED_BMS: EcuAddress = { tx: 0x7e7, rx: 0x7ef };
export const MERCEDES_EQ_BATTERY: EcuAddress = { tx: 0x7e5, rx: 0x7ed };

const isFatal = (error: unknown) =>
  error instanceof ObdError && (error.code === 'aborted' || error.code === 'disconnected');

async function optional(ctx: ScanContext, ecu: EcuAddress, request: string, timeoutMs = 5000): Promise<Uint8Array | undefined> {
  try {
    const reply = await ctx.elm.request(ecu, request, timeoutMs);
    // A reply to another identifier (late answer, other ECU) is not this one.
    const echo = request.slice(2).toUpperCase();
    const got = Array.from(reply.subarray(1, 1 + echo.length / 2), (v) => v.toString(16).padStart(2, '0'))
      .join('')
      .toUpperCase();
    if (got !== echo) {
      ctx.log(`${request}: reply for ${got} ignored`);
      return undefined;
    }
    return reply;
  } catch (error) {
    if (isFatal(error)) throw error;
    ctx.log(`${request}: ${(error as Error).message}`);
    return undefined;
  }
}

const inRange = (value: number | undefined, min: number, max: number) =>
  value !== undefined && Number.isFinite(value) && value >= min && value <= max ? value : undefined;

// ------------------------------------------------------------ smart EQ (453)

/** 21 61 "battery health": usable capacity, SOH, the battery's own odometer. */
export function decodeSmartEq2161(payload: Uint8Array): { battery: Partial<BatteryInfo>; counters: Partial<Counters> } {
  const b = new Bytes(payload);
  const soh = inRange(scale(b.u8(10), 0.5), 50, 110);
  return {
    battery: {
      // int16 × 10 / 3600 (OVMS: CAN_UINT(6) * 10.0f / 3600).
      capacityAh: inRange(scale(b.s16(8), 1 / 360), 1, 100),
      sohPct: soh,
      sohSource: soh !== undefined ? 'bms' : undefined,
    },
    counters: { batteryOdometerKm: inRange(b.u32(11), 1, 2_000_000) },
  };
}

/** 21 07 "battery state": cell min/max, pack voltage and current, 12 V. */
export function decodeSmartEq2107(payload: Uint8Array): Partial<BatteryInfo> {
  const b = new Bytes(payload);
  const current = scale(b.s16(12), 1 / 32);
  return {
    cellVoltageMinV: inRange(scale(b.u16(2), 1 / 1024), 2, 4.5),
    cellVoltageMaxV: inRange(scale(b.u16(4), 1 / 1024), 2, 4.5),
    packVoltageV: inRange(scale(b.u16(10), 1 / 64), 150, 450),
    // The controller counts charging as positive; the report counts discharge.
    packCurrentA: current === undefined ? undefined : current === 0 ? 0 : -current,
    auxBatteryV: inRange(scale(b.u8(24), 1 / 8), 6, 16),
  };
}

/** 21 08: state of charge as the battery controller computes it. */
export function decodeSmartEq2108(payload: Uint8Array): Partial<BatteryInfo> {
  return { socBmsPct: inRange(scale(new Bytes(payload).u16(8), 1 / 16), 0, 100) };
}

/** 21 25: displayed state of charge. */
export function decodeSmartEq2125(payload: Uint8Array): Partial<BatteryInfo> {
  return { socDisplayPct: inRange(scale(new Bytes(payload).u16(3), 1 / 16), 0, 100) };
}

/** 21 41 / 21 42: 48 cell voltages each, u16 / 1024 V. */
export function decodeSmartEqCells(payload: Uint8Array): number[] {
  const b = new Bytes(payload);
  const cells: number[] = [];
  for (let i = 0; i < 48; i += 1) {
    const raw = b.u16(2 + 2 * i);
    if (raw === undefined) break;
    cells.push(raw / 1024);
  }
  return cells;
}

/**
 * 21 04: temperatures as int16 / 64 °C — min, max, average, then 27 sensors.
 * When the max word has its top bit set, OVMS takes 40 °C (0x0A00) off every
 * sensor word; that is copied here. Values outside -40…85 °C are dropped.
 */
export function decodeSmartEq2104(payload: Uint8Array): number[] {
  const b = new Bytes(payload);
  const shifted = ((b.u16(4) ?? 0) & 0x8000) !== 0;
  const temps: number[] = [];
  for (let word = 3; word < 30; word += 1) {
    const raw = b.s16(2 + 2 * word);
    if (raw === undefined) break;
    const celsius = (shifted ? raw - 0x0a00 : raw) / 64;
    if (celsius >= -40 && celsius <= 85) temps.push(Math.round(celsius * 10) / 10);
  }
  return temps;
}

/** 21 02: high-voltage contactor cycles left / allowed (the controller locks the car at zero). */
export function decodeSmartEq2102(payload: Uint8Array): { left: number; max: number } | undefined {
  const b = new Bytes(payload);
  const left = b.u32(2);
  const max = b.u32(6);
  return left !== undefined && max !== undefined && max > 0 && left <= max ? { left, max } : undefined;
}

// ------------------------------------------------------- smart ED (451)

/** 22 0310: battery capacity block (≥ 430 bytes); byte 13 is the SOH in %. */
export function decodeSmartEd0310(payload: Uint8Array): Partial<BatteryInfo> {
  const soh = inRange(new Bytes(payload).u8(13), 50, 110);
  return { sohPct: soh, sohSource: soh !== undefined ? 'bms' : undefined };
}

/** 22 0204: pack voltage at bytes 11-12, / 64 V. */
export function decodeSmartEd0204(payload: Uint8Array): Partial<BatteryInfo> {
  return { packVoltageV: inRange(scale(new Bytes(payload).u16(11), 1 / 64), 150, 450) };
}

/** 22 0201: seven temperature words, int16 / 64 °C. */
export function decodeSmartEd0201(payload: Uint8Array): number[] {
  const b = new Bytes(payload);
  const temps: number[] = [];
  for (let i = 0; i < 7; i += 1) {
    const raw = b.s16(3 + 2 * i);
    if (raw === undefined) break;
    const celsius = raw / 64;
    if (celsius >= -40 && celsius <= 85) temps.push(Math.round(celsius * 10) / 10);
  }
  return temps;
}

// -------------------------------------------------- Mercedes EQA / EQB / EQV

/** 22 6050 / 6075 / 2526 / 2005 from the battery module: live values only. */
export function decodeMercedesEq(did: number, payload: Uint8Array): Partial<BatteryInfo> {
  const b = new Bytes(payload);
  switch (did) {
    case 0x6050:
      return { socBmsPct: inRange(scale(b.u16(3), 0.01), 0, 100) };
    case 0x6075:
      return { packVoltageV: inRange(scale(b.u16(3), 0.025), 150, 900) };
    case 0x2526:
      return { tempInletC: inRange(scale(b.s16(3), 0.125), -40, 85) };
    case 0x2005:
      return { auxBatteryV: inRange(scale(b.u8(3), 25.9 / 255), 6, 16) };
    default:
      return {};
  }
}

// ---------------------------------------------------------------- drivers

function setTemps(report: ScanContext['report'], temps: number[]): void {
  if (!temps.length) return;
  report.moduleTempsC = temps;
  report.battery.tempMinC = Math.min(...temps);
  report.battery.tempMaxC = Math.max(...temps);
}

async function scanSmartEq(ctx: ScanContext, p2161: Uint8Array): Promise<void> {
  const { report } = ctx;
  report.vehicle.model = 'EQ fortwo / forfour (453)';
  const health = decodeSmartEq2161(p2161);
  assignDefined(report.battery, health.battery);
  assignDefined(report.counters, health.counters);
  for (const [request, decode] of [
    ['2107', decodeSmartEq2107],
    ['2108', decodeSmartEq2108],
    ['2125', decodeSmartEq2125],
  ] as const) {
    const payload = await optional(ctx, SMART_EQ_LBC, request);
    if (payload) assignDefined(report.battery, decode(payload));
    ctx.update();
  }
  const temps = await optional(ctx, SMART_EQ_LBC, '2104', 6000);
  if (temps) setTemps(report, decodeSmartEq2104(temps));
  const contactor = await optional(ctx, SMART_EQ_LBC, '2102');
  const cycles = contactor ? decodeSmartEq2102(contactor) : undefined;
  if (cycles) {
    ctx.note(`High-voltage contactor: ${cycles.left.toLocaleString('en')} of ${cycles.max.toLocaleString('en')} switching cycles left.`);
  }
  ctx.update();

  ctx.step('cells');
  const cells: number[] = [];
  for (const request of ['2141', '2142']) {
    const payload = await optional(ctx, SMART_EQ_LBC, request, 6000);
    const page = payload ? decodeSmartEqCells(payload) : [];
    // A lost page keeps its 48 places so later cell numbers do not shift.
    cells.push(...page, ...new Array<number>(Math.max(0, 48 - page.length)).fill(0));
    report.cellVoltages = trimZeros(cells);
    ctx.update();
  }
  if (report.cellVoltages.filter((v) => v > 0).length < 96) report.battery.cellCountExpected = 96;
}

async function scanSmartEd(ctx: ScanContext, p0310: Uint8Array): Promise<void> {
  const { report } = ctx;
  report.vehicle.model = 'fortwo electric drive (451)';
  assignDefined(report.battery, decodeSmartEd0310(p0310));
  const voltage = await optional(ctx, SMART_ED_BMS, '220204');
  if (voltage) assignDefined(report.battery, decodeSmartEd0204(voltage));
  const temps = await optional(ctx, SMART_ED_BMS, '220201');
  if (temps) setTemps(report, decodeSmartEd0201(temps));
  // Cell voltages (22 0208) need an ADC offset correction that is not
  // documented well enough to trust, so they are not shown.
  ctx.note('smart ED: cell voltages are not read on this model.');
  ctx.update();
}

function trimZeros(cells: number[]): number[] {
  const trimmed = [...cells];
  while (trimmed.length && trimmed[trimmed.length - 1] === 0) trimmed.pop();
  return trimmed;
}

export const smartDriver: VehicleDriver = {
  id: 'smart',
  steps: ['identify', 'obd', 'battery', 'cells', 'dtc'],
  async run(ctx) {
    const { report } = ctx;
    await ctx.elm.setProtocol('6');

    ctx.step('identify');
    let vin = report.vehicle.vin ?? (await readVin(ctx));
    if (!vin) {
      // Body controller, KWP 21 81 (OVMS PollReply_BCM_VIN).
      const bcm = await optional(ctx, SMART_EQ_BCM, '2181');
      vin = bcm ? findVin(bcm.subarray(2), /^WME/) : undefined;
      if (vin) report.vehicle.vin = vin;
    }
    report.vehicle.make = 'smart';
    report.vehicle.chemistry = 'Li-ion';
    report.vehicle.nominalCapacityKwh = ctx.options.userCapacityKwh ?? 17.6;
    report.vehicle.nominalCapacitySource = ctx.options.userCapacityKwh ? 'user' : 'profile';
    ctx.update();

    ctx.step('obd');
    await readStandardObd(ctx);

    ctx.step('battery');
    // The two generations have different controllers: ask the EQ (453) first.
    const p2161 = await optional(ctx, SMART_EQ_LBC, '2161');
    if (p2161) {
      await scanSmartEq(ctx, p2161);
    } else {
      const p0310 = await optional(ctx, SMART_ED_BMS, '220310', 10_000);
      if (p0310) {
        await scanSmartEd(ctx, p0310);
      } else {
        ctx.note('No smart high-voltage battery controller answered: switch the car on (READY), or this may be a petrol model.');
      }
    }
    ctx.update();

    ctx.step('dtc');
    await readDtcs(ctx);
    report.meta.experimental = true;
  },
};

export const mercedesEqDriver: VehicleDriver = {
  id: 'mercedes-eq',
  steps: ['identify', 'obd', 'battery', 'dtc'],
  async run(ctx) {
    const { report } = ctx;
    await ctx.elm.setProtocol('6');

    ctx.step('identify');
    let vin = report.vehicle.vin ?? (await readVin(ctx));
    if (!vin) {
      const payload = await optional(ctx, MERCEDES_EQ_BATTERY, '22F190');
      vin = payload ? decodeVin(payload, 3) : undefined;
      if (vin) report.vehicle.vin = vin;
    }
    report.vehicle.make = 'Mercedes-Benz';
    report.vehicle.chemistry = 'NMC (Li-ion)';
    if (ctx.options.userCapacityKwh) {
      report.vehicle.nominalCapacityKwh = ctx.options.userCapacityKwh;
      report.vehicle.nominalCapacitySource = 'user';
    }
    ctx.update();

    ctx.step('obd');
    await readStandardObd(ctx);

    ctx.step('battery');
    let answered = 0;
    for (const did of [0x6050, 0x6075, 0x2526, 0x2005]) {
      const payload = await optional(ctx, MERCEDES_EQ_BATTERY, `22${did.toString(16).toUpperCase().padStart(4, '0')}`);
      if (!payload) continue;
      answered += 1;
      assignDefined(report.battery, decodeMercedesEq(did, payload));
      ctx.update();
    }
    ctx.note(
      answered
        ? 'Mercedes EQ: the car does not give battery health or cell data to OBD adapters (only the dealer tool reads them). This report holds live values only.'
        : 'Mercedes EQ: the battery module did not answer. EQC, EQE and EQS need a dealer tool; EQA / EQB / EQV must be switched on.',
    );

    ctx.step('dtc');
    await readDtcs(ctx);
    report.meta.experimental = true;
  },
};
