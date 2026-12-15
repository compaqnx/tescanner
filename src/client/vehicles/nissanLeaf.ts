/**
 * Nissan Leaf / e-NV200 (ZE0, AZE0, ZE1: 24/30/40/62 kWh).
 *
 * Li-ion battery controller (LBC) at 0x79B → 0x7BB, KWP2000 service 0x21;
 * vehicle control module (VCM) at 0x797 → 0x79A for charge counters.
 * Offsets count from the response SID (0x61 / 0x62 = offset 0), converted from
 * OVMS vehicle_nissanleaf.cpp (which strips the 2-byte header) and checked
 * against dalathegreat/leaf_can_bus_messages.
 */
import type { BatteryInfo } from '../../shared/report';
import type { CanFrame } from '../can/types';
import { ObdError, type EcuAddress } from '../obd/elm327';
import { assignDefined, Bytes } from './bytes';
import { readDtcs, readStandardObd, readVin } from './obd2';
import type { ScanContext, VehicleDriver } from './types';

export const LBC: EcuAddress = { tx: 0x79b, rx: 0x7bb };
export const VCM: EcuAddress = { tx: 0x797, rx: 0x79a };

export type LeafGeneration = '24' | '30' | 'ze1';

export interface Decoded2101 {
  generation: LeafGeneration | null;
  battery: Partial<BatteryInfo>;
}

/** Group 1: Hx and Ah capacity; on ZE1 also the BMS SOC. Generation from length. */
export function decode2101(payload: Uint8Array): Decoded2101 {
  const b = new Bytes(payload);
  // OVMS accepts 39 (24 kWh), 41 (30 kWh), 51 (ZE1) data bytes after the 2-byte header.
  const dataLength = payload.length - 2;
  const generation: LeafGeneration | null =
    dataLength === 39 ? '24' : dataLength === 41 ? '30' : dataLength >= 51 ? 'ze1' : null;
  // Unknown reply length: the offsets are unknown too, so nothing is guessed.
  if (generation === null) return { generation, battery: {} };
  if (generation === 'ze1') {
    const hx = b.u16(30);
    const ah = b.u24(37);
    const soc = b.u24(33);
    return {
      generation,
      battery: {
        hxPct: hx === undefined ? undefined : hx / 102.4,
        capacityAh: ah === undefined ? undefined : ah / 10000,
        socBmsPct: soc === undefined ? undefined : soc / 10000,
      },
    };
  }
  const hx = b.u16(28);
  const ah = b.u24(35);
  return {
    generation,
    battery: {
      hxPct: hx === undefined ? undefined : hx / 100,
      capacityAh: ah === undefined ? undefined : ah / 10000,
    },
  };
}

/** Group 2: 96 cell-pair voltages (mV, big-endian) and the pack voltage. */
export function decode2102(payload: Uint8Array): { cells: number[]; packVoltageV?: number } {
  const b = new Bytes(payload);
  const cells: number[] = [];
  for (let i = 0; i < 96; i += 1) {
    const mv = b.u16(2 + 2 * i);
    if (mv === undefined) break;
    cells.push(mv < 5000 ? mv / 1000 : 0);
  }
  const pack = b.u16(194);
  return { cells, packVoltageV: pack === undefined ? undefined : pack / 100 };
}

/** Group 4: up to four pack thermistors (raw → °C as in OVMS), °C byte as fallback. */
export function decode2104(payload: Uint8Array): number[] {
  const b = new Bytes(payload);
  const temps: number[] = [];
  for (let k = 0; k < 4; k += 1) {
    const raw = b.u16(2 + 3 * k);
    const celsius = b.s8(4 + 3 * k);
    if (raw !== undefined && raw !== 0xffff && raw !== 0) temps.push(Math.round(-0.102 * (raw - 710) * 10) / 10);
    else if (celsius !== undefined && celsius !== -1) temps.push(celsius);
  }
  return temps;
}

/** VCM 0x1203 (DC quick charges) / 0x1205 (AC L1/L2 charges): u16 after 62 xx xx. */
export function decodeChargeCount(payload: Uint8Array): number | undefined {
  const value = new Bytes(payload).u16(3);
  return value === undefined || value === 0xffff ? undefined : value;
}

/** Broadcast frames: 0x1DB pack current/voltage, 0x5BC SOH (pre-ZE1). */
export function decodeLeafFrame(frame: CanFrame, battery: Partial<BatteryInfo>, generation: LeafGeneration | null): void {
  const d = frame.data;
  if (frame.id === 0x1db && d.length >= 4) {
    let current = (d[0] << 3) | ((d[1] & 0xe0) >> 5);
    if (current & 0x0400) current -= 0x0800;
    const voltage = ((d[2] << 2) | ((d[3] & 0xc0) >> 6)) / 2;
    battery.packCurrentA = -current / 2;
    if (voltage < 511) battery.packVoltageV = voltage;
  } else if (frame.id === 0x5bc && d.length >= 5 && generation !== 'ze1') {
    const soh = d[4] >> 1;
    if (soh > 0 && soh <= 100) {
      battery.sohPct = soh;
      battery.sohSource = 'bms';
    }
  }
}

/** Nominal Ah of a new pack, for an Ah-based SOH when the BMS SOH is unavailable. */
const NEW_PACK_AH: Record<string, number> = { '24': 66.2, '30': 79, '40': 115, '62': 176 };
const NOMINAL_KWH: Record<string, number> = { '24': 24, '30': 30, '40': 40, '62': 62 };

/**
 * ZE1 40 vs 62 kWh. With the BMS SOH, the capacity when new (Ah / SOH) is
 * matched to the nearer pack; without it, 122 Ah separates them (a 40 kWh pack
 * stays below ~121 Ah, a 62 kWh pack at 70 % still has ~123 Ah). A plain
 * "> 140 Ah" test classed a 62 kWh pack below 80 % as 40 kWh.
 */
export function ze1PackClass(capacityAh?: number, sohPct?: number): '40' | '62' {
  if (!capacityAh) return '40';
  if (sohPct && sohPct >= 30) {
    const newAh = capacityAh / (sohPct / 100);
    return Math.abs(newAh - NEW_PACK_AH['62']!) < Math.abs(newAh - NEW_PACK_AH['40']!) ? '62' : '40';
  }
  return capacityAh > 122 ? '62' : '40';
}

async function optional(ctx: ScanContext, ecu: EcuAddress, request: string): Promise<Uint8Array | undefined> {
  try {
    return await ctx.elm.request(ecu, request, 5000);
  } catch (error) {
    if (error instanceof ObdError && (error.code === 'aborted' || error.code === 'disconnected')) throw error;
    ctx.log(`${request}: ${(error as Error).message}`);
    return undefined;
  }
}

export const nissanLeafDriver: VehicleDriver = {
  id: 'nissan-leaf',
  steps: ['identify', 'obd', 'battery', 'cells', 'counters', 'dtc'],
  async run(ctx) {
    const { report } = ctx;
    await ctx.elm.setProtocol('6');

    ctx.step('identify');
    if (!report.vehicle.vin) await readVin(ctx);
    report.vehicle.make = 'Nissan';
    report.vehicle.chemistry = 'LMO/NMC (Li-ion)';
    ctx.update();

    ctx.step('obd');
    await readStandardObd(ctx);

    ctx.step('battery');
    const g1 = decode2101(await ctx.elm.request(LBC, '2101', 5000));
    assignDefined(report.battery, g1.battery);
    if (g1.generation === 'ze1') {
      const p = await optional(ctx, LBC, '2161');
      const soh = p ? new Bytes(p).u16(4) : undefined;
      if (soh !== undefined && soh >= 3000 && soh <= 11000) {
        report.battery.sohPct = soh / 100;
        report.battery.sohSource = 'bms';
      }
    }
    const packClass = g1.generation === 'ze1' ? ze1PackClass(report.battery.capacityAh, report.battery.sohPct) : g1.generation ?? undefined;
    if (g1.generation === null) ctx.note('Unknown Leaf battery controller reply: Hx and Ah were not decoded.');
    const temps = await optional(ctx, LBC, '2104');
    if (temps) {
      report.moduleTempsC = decode2104(temps);
      if (report.moduleTempsC.length) {
        report.battery.tempMaxC = Math.max(...report.moduleTempsC);
        report.battery.tempMinC = Math.min(...report.moduleTempsC);
      }
    }
    ctx.update();

    // Broadcast frames for live current/voltage and (pre-ZE1) the BMS SOH.
    try {
      await ctx.elm.monitor([0x1db, 0x5bc], (frame) => decodeLeafFrame(frame, report.battery, g1.generation), {
        dwellMs: 300,
        rounds: 2,
      });
    } catch (error) {
      if (error instanceof ObdError && (error.code === 'aborted' || error.code === 'disconnected')) throw error;
      ctx.log(`Broadcast frames not visible on this port: ${(error as Error).message}`);
    }
    ctx.update();

    ctx.step('cells');
    const g2 = await optional(ctx, LBC, '2102');
    if (g2) {
      const { cells, packVoltageV } = decode2102(g2);
      report.cellVoltages = cells;
      if (report.battery.packVoltageV === undefined && packVoltageV) report.battery.packVoltageV = packVoltageV;
    }
    ctx.update();

    ctx.step('counters');
    const qc = await optional(ctx, VCM, '221203');
    const l1l2 = await optional(ctx, VCM, '221205');
    assignDefined(report.counters, {
      dcChargeCount: qc ? decodeChargeCount(qc) : undefined,
      acChargeCount: l1l2 ? decodeChargeCount(l1l2) : undefined,
    });
    ctx.update();

    // Capacity reference and an Ah-based SOH fallback (what LeafSpy calls "SOH" ≈ Ah / new Ah).
    if (ctx.options.userCapacityKwh) {
      report.vehicle.nominalCapacityKwh = ctx.options.userCapacityKwh;
      report.vehicle.nominalCapacitySource = 'user';
    } else if (packClass) {
      report.vehicle.nominalCapacityKwh = NOMINAL_KWH[packClass];
      report.vehicle.nominalCapacitySource = 'profile';
    }
    const ahSoh = report.battery.capacityAh && packClass ? (report.battery.capacityAh / NEW_PACK_AH[packClass]) * 100 : undefined;
    if (report.battery.sohPct === undefined && ahSoh !== undefined) {
      report.battery.sohPct = Math.min(110, ahSoh);
      report.battery.sohSource = 'capacity';
      ctx.note(`SOH computed from capacity: ${report.battery.capacityAh!.toFixed(2)} Ah of ${NEW_PACK_AH[packClass!]} Ah when new.`);
    } else if (report.battery.sohPct !== undefined && ahSoh !== undefined && Math.abs(report.battery.sohPct - ahSoh) > 10) {
      ctx.note(
        `The BMS SOH (${report.battery.sohPct.toFixed(1)} %) and the capacity-based SOH (${ahSoh.toFixed(1)} %) differ by more than 10 points: treat the result with caution and check the pack size.`,
      );
    }

    ctx.step('dtc');
    await readDtcs(ctx);
    report.meta.experimental = true;
  },
};
