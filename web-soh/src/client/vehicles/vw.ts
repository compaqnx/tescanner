/**
 * Volkswagen group electric cars, one driver that finds out which battery
 * controller it is talking to instead of trusting VIN model codes:
 *
 * MEB (ID.3, ID.4, ID.5, ID.7, ID.Buzz, Skoda Enyaq / Elroq, Cupra Born,
 * Audi Q4 e-tron): battery controller (diagnostic address 8C) on 29-bit CAN,
 * 0x17FC007B → 0x17FE007B; gateway data (odometer, VIN) on 0x17FC0076, the
 * "maximum energy content" on the 11-bit gateway 0x710 → 0x77A.
 *
 * e-up! / Skoda Citigo-e iV / Seat Mii electric and e-Golf: battery controller
 * on 11-bit CAN, 0x7E5 → 0x7ED. Same identifiers as MEB, different scales.
 *
 * Offsets count from the response SID (0x62 = offset 0, data from offset 3),
 * converted from OVMS vehicle_vweup (vweup_obd.cpp, which strips SID + DID),
 * evDash CarVWID3.cpp / CarVWUpMii.cpp, codingABI id3esp32obd2 (raw CAN
 * traces), EVNotify and the WiCAN / OBDb vehicle profiles; every value was
 * found in at least two of them unless noted.
 *
 * Neither platform has a "state of health %" in the battery controller that
 * any open source decodes, except the e-up (DID 74CB, OVMS). On MEB the health
 * figure is the gateway's maximum energy content compared with the pack's
 * usable energy when new — the same value VCDS / OBDeleven show in ECU 19.
 *
 * Audi e-tron (GE) and e-tron GT / Taycan answer some of these identifiers
 * with other scales; the voltage plausibility checks reject them rather than
 * misreading them.
 */
import type { BatteryInfo, Counters } from '../../shared/report';
import { vinModelYear } from '../../shared/vin';
import { ObdError, type EcuAddress } from '../obd/elm327';
import { assignDefined, Bytes } from './bytes';
import { readDtcs, readStandardObd, readVin } from './obd2';
import type { ScanContext, VehicleDriver } from './types';

export const MEB_BMS: EcuAddress = { tx: 0x17fc007b, rx: 0x17fe007b, idBits: 29 };
export const MEB_GATEWAY_29: EcuAddress = { tx: 0x17fc0076, rx: 0x17fe0076, idBits: 29 };
export const VW_GATEWAY: EcuAddress = { tx: 0x710, rx: 0x77a };
export const VW_CLASSIC_BMS: EcuAddress = { tx: 0x7e5, rx: 0x7ed };

const hex4 = (did: number) => did.toString(16).toUpperCase().padStart(4, '0');
const s32 = (value: number | undefined) => (value === undefined ? undefined : value >= 0x80000000 ? value - 0x100000000 : value);
const inRange = (value: number | undefined, min: number, max: number) =>
  value !== undefined && Number.isFinite(value) && value >= min && value <= max ? value : undefined;
const round = (value: number, digits = 3) => Math.round(value * 10 ** digits) / 10 ** digits;

// ---------------------------------------------------------------- decoders

/** 1E3B: pack voltage, u16 / 4 V (MEB, e-up, e-Golf). */
export function decodeVwVoltage(payload: Uint8Array): number | undefined {
  const raw = new Bytes(payload).u16(3);
  return raw === undefined ? undefined : raw / 4;
}

/**
 * 1E3D: pack current. MEB: u32, (raw − 150000) / 100 A; e-up / e-Golf: u16,
 * (raw − 2044) / 4 A. Both count discharge as negative; the report counts it
 * as positive.
 */
export function decodeVwCurrent(payload: Uint8Array, platform: 'meb' | 'classic'): number | undefined {
  const b = new Bytes(payload);
  const amps = platform === 'meb' ? ((b.u32(3) ?? NaN) - 150_000) / 100 : ((b.u16(3) ?? NaN) - 2044) / 4;
  if (!Number.isFinite(amps)) return undefined;
  return amps === 0 ? 0 : -round(amps, 2);
}

/** 028C: state of charge as the battery controller sees it, u8 / 2.5 %. */
export function decodeVwSoc(payload: Uint8Array): number | undefined {
  const raw = new Bytes(payload).u8(3);
  return inRange(raw === undefined ? undefined : raw / 2.5, 0, 100);
}

/** 1E33 / 1E34: highest / lowest cell, u16 / 4096 V, then the cell number. */
export function decodeVwCellExtreme(payload: Uint8Array): { volts?: number; cellNo?: number } {
  const b = new Bytes(payload);
  const raw = b.u16(3);
  const no = b.u16(5);
  return {
    volts: inRange(raw === undefined ? undefined : round(raw / 4096), 2, 4.6),
    cellNo: no !== undefined && no >= 1 && no <= 400 ? no : undefined,
  };
}

/**
 * One cell (1E40 + n). MEB: raw / 1000 + 1 V, 0x0FFE = no cell in this slot.
 * e-up: raw / 4096 V. e-Golf: the sources disagree between the two, but only
 * one of them gives a cell voltage (the other is ~0.7 V or ~16 V), so the
 * plausible one is taken.
 */
export function decodeVwCell(payload: Uint8Array, platform: 'meb' | 'classic'): number | undefined {
  const raw = new Bytes(payload).u16(3);
  if (raw === undefined || raw === 0x0ffe || raw === 0xffff) return undefined;
  const candidates = platform === 'meb' ? [raw / 1000 + 1] : [raw / 4096, raw / 1000 + 1];
  const volts = candidates.find((v) => v >= 2 && v <= 4.6);
  return volts === undefined ? undefined : round(volts);
}

/** Signed 16-bit / 64 °C at `offset` (1E0E / 1E0F, 189D, e-up module temperatures). */
export function decodeVwTemp64(payload: Uint8Array, offset = 3): number | undefined {
  const raw = new Bytes(payload).s16(offset);
  return inRange(raw === undefined ? undefined : round(raw / 64, 1), -40, 85);
}

/** MEB module temperatures (1EAE…1EBD, 7425…742D): u16 / 8 − 40 °C. */
export function decodeMebModuleTemp(payload: Uint8Array): number | undefined {
  const raw = new Bytes(payload).u16(3);
  return inRange(raw === undefined ? undefined : round(raw / 8 - 40, 1), -40, 85);
}

/** 1E32: lifetime Ah and kWh in and out (four 32-bit values; out is negative). */
export function decodeVwCounters(payload: Uint8Array): Partial<Counters> {
  const b = new Bytes(payload);
  const ah = (v: number | undefined) => (v === undefined ? undefined : round(Math.abs(v) * 0.0018204441, 0));
  const kwh = (v: number | undefined) => (v === undefined ? undefined : round(Math.abs(v) / 8583.07123641215, 1));
  return {
    chargedAh: ah(b.u32(3)),
    dischargedAh: ah(s32(b.u32(7))),
    chargedKwh: kwh(b.u32(11)),
    dischargedKwh: kwh(s32(b.u32(15))),
  };
}

/** Gateway 2AB2 "maximum energy content": u16 × 50 Wh (MEB, e-Golf ≤ MY2016) or × 2 Wh (e-Golf MY2017+). */
export function decodeVwMaxEnergy(payload: Uint8Array, whPerCount: number): number | undefined {
  const raw = new Bytes(payload).u16(3);
  return inRange(raw === undefined ? undefined : round((raw * whPerCount) / 1000, 2), 5, 120);
}

/** Odometer: MEB gateway 295A (u24 at offset 3) or battery controller 02BD (u24 at offset 4), km. */
export function decodeVwOdometer(payload: Uint8Array, offset: 3 | 4): number | undefined {
  return inRange(new Bytes(payload).u24(offset), 1, 2_000_000);
}

/** e-up 74CB: pack capacity (u16 / 100 Ah) and cell count (u16). */
export function decodeVw74cb(payload: Uint8Array): { capacityAh?: number; cellCount?: number } {
  const b = new Bytes(payload);
  const raw = b.u16(3);
  return { capacityAh: inRange(raw === undefined ? undefined : raw / 100, 5, 200), cellCount: b.u16(5) };
}

/** e-up SOH from 74CB: capacity over the nominal 120 Ah (84 cells, 2020+) or 50 Ah (102 cells). */
export function eUpSoh(capacityAh: number | undefined, cellCount: number | undefined): number | undefined {
  if (capacityAh === undefined) return undefined;
  const nominalAh = cellCount === 84 ? 120 : cellCount === 102 ? 50 : undefined;
  return nominalAh === undefined ? undefined : round((capacityAh / nominalAh) * 100, 1);
}

/**
 * Usable energy of an MEB pack when new, where the readings leave no doubt.
 * The same cell count covers several packs (96 cells: 52, 77 or 79 kWh;
 * 108 cells: 58 or 59 kWh), so a reference is only inferred for packs built
 * before the 2024 refresh, and a 96-cell pack only when it still holds more
 * than a 52 kWh pack ever could. Skoda (WMI TMB) never fitted the 79 kWh pack
 * to the Enyaq 80 / 85 or Elroq 85, so a large 96-cell Skoda pack is 77 kWh in
 * every year, and a 108-cell one is 58 kWh up to 2023 and 59 kWh after (the
 * Enyaq RS of 2024+ is the exception the operator corrects, see the note).
 * Anything else is left to the operator, who picks the size on the results
 * screen.
 */
export function mebReferenceKwh(
  cellCount: number,
  maxEnergyKwh: number | undefined,
  modelYear: number | undefined,
  wmi?: string,
): number | undefined {
  const large96 = cellCount === 96 && maxEnergyKwh !== undefined && maxEnergyKwh > 60;
  if (wmi === 'TMB' && modelYear !== undefined) {
    if (large96) return 77;
    if (cellCount === 108) return modelYear > 2023 ? 59 : 58;
    return undefined;
  }
  if (modelYear === undefined || modelYear > 2023) return undefined;
  if (cellCount === 108) return 58;
  if (large96) return 77;
  return undefined;
}

// ---------------------------------------------------------------- reading

const isFatal = (error: unknown) =>
  error instanceof ObdError && (error.code === 'aborted' || error.code === 'disconnected');

async function read(ctx: ScanContext, ecu: EcuAddress, did: number, timeoutMs = 3000): Promise<Uint8Array | undefined> {
  const request = `22${hex4(did)}`;
  try {
    const reply = await ctx.elm.request(ecu, request, timeoutMs);
    // A reply for another identifier (late answer) is not this one.
    if (reply[0] !== 0x62 || ((reply[1] << 8) | reply[2]) !== did) return undefined;
    return reply;
  } catch (error) {
    if (isFatal(error)) throw error;
    ctx.log(`${request}: ${(error as Error).message}`);
    return undefined;
  }
}

/** Switches protocol for an address: 29-bit ids need ATSP7, 11-bit ATSP6. */
async function on(ctx: ScanContext, ecu: EcuAddress): Promise<EcuAddress> {
  await ctx.elm.setProtocol(ecu.idBits === 29 ? '7' : '6');
  return ecu;
}

function setTemps(battery: Partial<BatteryInfo>, report: ScanContext['report'], temps: number[]): void {
  if (!temps.length) return;
  report.moduleTempsC = temps;
  battery.tempMinC = Math.min(...temps);
  battery.tempMaxC = Math.max(...temps);
}

async function readCells(
  ctx: ScanContext,
  ecu: EcuAddress,
  platform: 'meb' | 'classic',
  slots: number,
): Promise<number> {
  const { report } = ctx;
  const cells: number[] = [];
  let missing = 0;
  for (let i = 0; i < slots; i += 1) {
    const payload = await read(ctx, ecu, 0x1e40 + i, 2000);
    const volts = payload ? decodeVwCell(payload, platform) : undefined;
    // Keep the slot so later cell numbers do not shift; 0 = not available.
    cells.push(volts ?? 0);
    if (volts === undefined) missing += 1;
    // Several empty slots in a row past the populated ones: the pack ends here.
    if (missing >= 12 && cells.slice(-12).every((v) => v === 0)) break;
    if (i % 8 === 7) {
      report.cellVoltages = trimZeros(cells);
      ctx.update();
    }
  }
  report.cellVoltages = trimZeros(cells);
  ctx.update();
  return report.cellVoltages.filter((v) => v > 0).length;
}

function trimZeros(cells: number[]): number[] {
  const trimmed = [...cells];
  while (trimmed.length && trimmed[trimmed.length - 1] === 0) trimmed.pop();
  return trimmed;
}

async function readCommon(ctx: ScanContext, ecu: EcuAddress, platform: 'meb' | 'classic'): Promise<void> {
  const { battery, counters } = ctx.report;
  const max = await read(ctx, ecu, 0x1e33);
  const min = await read(ctx, ecu, 0x1e34);
  if (max) {
    const d = decodeVwCellExtreme(max);
    assignDefined(battery, { cellVoltageMaxV: d.volts, cellVoltageMaxNo: d.cellNo });
  }
  if (min) {
    const d = decodeVwCellExtreme(min);
    assignDefined(battery, { cellVoltageMinV: d.volts, cellVoltageMinNo: d.cellNo });
  }
  const current = await read(ctx, ecu, 0x1e3d);
  if (current) battery.packCurrentA = decodeVwCurrent(current, platform);
  const totals = await read(ctx, ecu, 0x1e32, 4000);
  if (totals) assignDefined(counters, decodeVwCounters(totals));
  ctx.update();
}

// ---------------------------------------------------------------- MEB

async function scanMeb(ctx: ScanContext, voltage: number, soc: number | undefined): Promise<void> {
  const { report } = ctx;
  const { battery } = report;
  report.vehicle.make ??= 'Volkswagen group';
  report.vehicle.model = 'MEB (ID. family, Enyaq, Born, Q4 e-tron)';
  report.vehicle.chemistry = 'NMC (Li-ion)';
  battery.packVoltageV = voltage;
  if (soc !== undefined) battery.socBmsPct = soc;
  const bms = await on(ctx, MEB_BMS);
  await readCommon(ctx, bms, 'meb');

  const temps: number[] = [];
  for (const did of [...Array.from({ length: 16 }, (_, i) => 0x1eae + i), 0x7425, 0x7426, 0x7428, 0x7429, 0x742a, 0x742b, 0x742c, 0x742d]) {
    const payload = await read(ctx, bms, did, 2000);
    const t = payload ? decodeMebModuleTemp(payload) : undefined;
    if (t !== undefined) temps.push(t);
  }
  setTemps(battery, report, temps);
  if (!temps.length) {
    const hi = await read(ctx, bms, 0x1e0e);
    const lo = await read(ctx, bms, 0x1e0f);
    assignDefined(battery, { tempMaxC: hi ? decodeVwTemp64(hi) : undefined, tempMinC: lo ? decodeVwTemp64(lo) : undefined });
  }
  const coolant = await read(ctx, bms, 0x189d);
  if (coolant) battery.tempInletC = decodeVwTemp64(coolant, 5);
  const mode = await read(ctx, bms, 0x7448);
  const modeValue = mode ? new Bytes(mode).u8(3) : undefined;
  if (modeValue !== undefined) battery.charging = modeValue === 4 || modeValue === 6 ? 'charging' : 'idle';
  ctx.update();

  // Odometer and VIN from the 29-bit gateway address.
  const gw29 = await on(ctx, MEB_GATEWAY_29);
  if (report.vehicle.odometerKm === undefined) {
    const odo = await read(ctx, gw29, 0x295a);
    const km = odo ? decodeVwOdometer(odo, 3) : undefined;
    if (km !== undefined) report.vehicle.odometerKm = km;
  }
  if (!report.vehicle.vin) {
    const vinReply = await read(ctx, gw29, 0xf802, 4000);
    const vin = vinReply ? String.fromCharCode(...vinReply.subarray(3, 20)) : undefined;
    if (vin && /^[A-HJ-NPR-Z0-9]{17}$/.test(vin)) report.vehicle.vin = vin;
  }

  // Health: the gateway's maximum energy content (ECU 19, DID 2AB2).
  const gw = await on(ctx, VW_GATEWAY);
  const energy = await read(ctx, gw, 0x2ab2);
  const maxEnergy = energy ? decodeVwMaxEnergy(energy, 50) : undefined;
  if (maxEnergy !== undefined) battery.nominalFullKwh = maxEnergy;
  const current = await read(ctx, gw, 0x2ab8);
  const nowRaw = current ? new Bytes(current).u16(5) : undefined;
  const nowKwh = nowRaw === undefined ? undefined : round((nowRaw * 25) / 1000, 2);
  if (nowKwh !== undefined && (maxEnergy === undefined || nowKwh <= maxEnergy * 1.02)) battery.energyRemainingKwh = nowKwh;
  ctx.update();

  ctx.step('cells');
  const count = await readCells(ctx, await on(ctx, MEB_BMS), 'meb', 108);
  if (count && count !== 96 && count !== 108) battery.cellCountExpected = count > 96 ? 108 : 96;

  // Reference: the operator's choice, else only where the pack is unambiguous.
  if (ctx.options.userCapacityKwh) {
    report.vehicle.nominalCapacityKwh = ctx.options.userCapacityKwh;
    report.vehicle.nominalCapacitySource = 'user';
  } else {
    const year = report.vehicle.vin ? vinModelYear(report.vehicle.vin) : undefined;
    const wmi = report.vehicle.vin?.slice(0, 3);
    const reference = mebReferenceKwh(count, maxEnergy, year, wmi);
    if (reference) {
      report.vehicle.nominalCapacityKwh = reference;
      report.vehicle.nominalCapacitySource = 'profile';
      if (wmi === 'TMB' && reference === 77 && year !== undefined && year > 2023) {
        ctx.note('Original battery size taken as 77 kWh usable (Enyaq / Elroq 85). For an Enyaq RS built from 2024 (79 kWh), pick 79 kWh on the results screen.');
      }
    } else if (maxEnergy === undefined) {
      ctx.note(
        'The gateway (0x710) did not report the battery\'s maximum energy, so SOH cannot be calculated. Scan with the car in READY; if it still fails, the adapter may not reach the gateway.',
      );
    } else {
      ctx.note(
        'Pick the original battery size (usable kWh, e.g. 58 or 77) on the results screen: this pack layout is used for more than one size, so the state of health is not guessed.',
      );
    }
  }
}

// ------------------------------------------------------- e-up / e-Golf

async function scanClassic(ctx: ScanContext, voltage: number, soc: number | undefined): Promise<void> {
  const { report } = ctx;
  const { battery } = report;
  report.vehicle.make ??= 'Volkswagen group';
  report.vehicle.chemistry = 'NMC (Li-ion)';
  battery.packVoltageV = voltage;
  if (soc !== undefined) battery.socBmsPct = soc;
  const bms = await on(ctx, VW_CLASSIC_BMS);

  // The e-Golf answers cell data only in the extended diagnostic session.
  let extendedAt = 0;
  const keepSession = async () => {
    if (!extendedAt || Date.now() - extendedAt < 2000) return;
    await ctx.elm.request(bms, '3E00', 2000).catch((error) => {
      if (isFatal(error)) throw error;
    });
    extendedAt = Date.now();
  };
  if (!(await read(ctx, bms, 0x1e33))) {
    try {
      await ctx.elm.request(bms, '1003', 3000);
      extendedAt = Date.now();
      ctx.log('Battery controller: extended diagnostic session opened (e-Golf).');
    } catch (error) {
      if (isFatal(error)) throw error;
    }
  }
  await readCommon(ctx, bms, 'classic');

  const soh74cb = await read(ctx, bms, 0x74cb, 4000);
  const pack = soh74cb ? decodeVw74cb(soh74cb) : {};
  if (pack.capacityAh !== undefined) battery.capacityAh = pack.capacityAh;

  const odo = await read(ctx, bms, 0x02bd);
  const km = odo ? decodeVwOdometer(odo, 4) : undefined;
  if (km !== undefined && report.vehicle.odometerKm === undefined) report.vehicle.odometerKm = km;

  const hi = await read(ctx, bms, 0x1e0e);
  const lo = await read(ctx, bms, 0x1e0f);
  assignDefined(battery, { tempMaxC: hi ? decodeVwTemp64(hi) : undefined, tempMinC: lo ? decodeVwTemp64(lo) : undefined });
  ctx.update();

  ctx.step('cells');
  await keepSession();
  const cells: number[] = [];
  for (let i = 0; i < 102; i += 1) {
    if (i % 10 === 0) await keepSession();
    const payload = await read(ctx, bms, 0x1e40 + i, 2000);
    const volts = payload ? decodeVwCell(payload, 'classic') : undefined;
    cells.push(volts ?? 0);
    if (i >= 84 && cells.slice(-4).every((v) => v === 0)) break;
    if (i % 8 === 7) {
      report.cellVoltages = trimZeros(cells);
      ctx.update();
    }
  }
  report.cellVoltages = trimZeros(cells);
  const count = pack.cellCount ?? report.cellVoltages.filter((v) => v > 0).length;
  ctx.update();

  const year = report.vehicle.vin ? vinModelYear(report.vehicle.vin) : undefined;
  if (count === 84 || count === 102) {
    // e-up! family: the BMS's own capacity against the nominal Ah (OVMS).
    report.vehicle.model = count === 84 ? 'e-up! / Citigo-e iV / Mii electric (2020+)' : 'e-up! (2013-2019)';
    const soh = eUpSoh(pack.capacityAh, count);
    if (soh !== undefined && soh >= 30 && soh <= 115) {
      battery.sohPct = soh;
      battery.sohSource = 'bms';
    }
    report.vehicle.nominalCapacityKwh = ctx.options.userCapacityKwh ?? (count === 84 ? 32.3 : 16.4);
    report.vehicle.nominalCapacitySource = ctx.options.userCapacityKwh ? 'user' : 'profile';
  } else if (count === 88) {
    // e-Golf: no SOH in the battery controller; the gateway's maximum energy
    // content against the usable energy when new. Its scale changed with the
    // 35.8 kWh pack (OBDb: ×50 Wh up to MY2016, ×2 Wh after); a wrong guess
    // lands far outside the plausible range and is then not rated.
    report.vehicle.model = 'e-Golf';
    const big = year === undefined ? undefined : year >= 2017;
    const gw = await on(ctx, VW_GATEWAY);
    const energy = await read(ctx, gw, 0x2ab2);
    const maxEnergy = energy && big !== undefined ? decodeVwMaxEnergy(energy, big ? 2 : 50) : undefined;
    if (maxEnergy !== undefined) battery.nominalFullKwh = maxEnergy;
    const reference = ctx.options.userCapacityKwh ?? (big === undefined ? undefined : big ? 32 : 21.2);
    if (reference) {
      report.vehicle.nominalCapacityKwh = reference;
      report.vehicle.nominalCapacitySource = ctx.options.userCapacityKwh ? 'user' : 'profile';
    }
    ctx.note('e-Golf: state of health is estimated from the gateway\'s maximum energy content; no open source has verified it on every model year.');
  } else {
    ctx.note(`This Volkswagen group battery (${count || 'unknown'} cells) is not one the scanner knows; only live values are shown.`);
  }
}

// ---------------------------------------------------------------- driver

export const vwDriver: VehicleDriver = {
  id: 'vw-ev',
  steps: ['identify', 'obd', 'battery', 'cells', 'dtc'],
  async run(ctx) {
    const { report } = ctx;
    await ctx.elm.setProtocol('6');

    ctx.step('identify');
    if (!report.vehicle.vin) await readVin(ctx);
    const wmi = report.vehicle.vin?.slice(0, 3);
    report.vehicle.make =
      wmi === 'TMB' ? 'Skoda' : wmi === 'VSS' ? 'Cupra / Seat' : wmi === 'WAU' || wmi === 'WA1' ? 'Audi' : 'Volkswagen';
    ctx.update();

    ctx.step('obd');
    await readStandardObd(ctx);

    ctx.step('battery');
    // MEB first: its controller is only reachable with 29-bit identifiers.
    const meb = await on(ctx, MEB_BMS);
    const mebVoltageReply = await read(ctx, meb, 0x1e3b);
    const mebVoltage = mebVoltageReply ? decodeVwVoltage(mebVoltageReply) : undefined;
    if (mebVoltage !== undefined && mebVoltage >= 250 && mebVoltage <= 480) {
      const socReply = await read(ctx, meb, 0x028c);
      await scanMeb(ctx, mebVoltage, socReply ? decodeVwSoc(socReply) : undefined);
    } else {
      if (mebVoltage !== undefined) {
        ctx.log(`29-bit battery controller reports ${mebVoltage} V with MEB scaling: not an MEB car (Audi e-tron?).`);
      }
      const classic = await on(ctx, VW_CLASSIC_BMS);
      const voltageReply = await read(ctx, classic, 0x1e3b);
      const voltage = voltageReply ? decodeVwVoltage(voltageReply) : undefined;
      if (voltage !== undefined && voltage >= 150 && voltage <= 450) {
        const socReply = await read(ctx, classic, 0x028c);
        await scanClassic(ctx, voltage, socReply ? decodeVwSoc(socReply) : undefined);
      } else {
        ctx.note(
          'No Volkswagen group battery controller the scanner knows answered: switch the car on (READY), or this is not an electric model. Audi e-tron (GE), e-tron GT and Porsche Taycan are not supported yet.',
        );
      }
    }
    ctx.update();

    ctx.step('dtc');
    await ctx.elm.setProtocol('6');
    await readDtcs(ctx);
    report.meta.experimental = true;
  },
};
