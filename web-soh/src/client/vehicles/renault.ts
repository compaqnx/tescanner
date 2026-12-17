/**
 * Renault group electric cars with the 2019+ battery controller (LBC):
 * Renault ZOE phase 2 (ZE50, 2019+) and Dacia Spring.
 *
 * Battery controller at 29-bit 0x18DADBF1 → 0x18DAF1DB, UDS service 0x22.
 * Identifiers and scaling from the OBDb Renault-ZOE signal set (verified by
 * OBDb on a 2021 ZOE) and Dacia-Spring signal set (same identifiers, not yet
 * verified by OBDb). Source: https://github.com/OBDb, CC BY-SA 4.0.
 *
 *   9003 state of health    u16 / 100 %
 *   9002 state of charge    u16 / 100 %
 *   9005 pack voltage       u16 / 10 V
 *   9012 average temp       u16 / 16 − 40 °C (9013 / 9014 min / max, Spring)
 *   9021…9083               96 cell voltages, u16 / 1024 V (0x9040, 0x9060 and
 *                           0x9080 are skipped)
 *   91C8 available energy   u24 / 1000 kWh
 *   9243 / 9245             energy charged / discharged, u32 / 1000 kWh
 *
 * The older ZOE (ZE20 / ZE40, 2013–2019) has a different controller at 0x79B
 * and is not covered.
 */
import type { BatteryInfo, Counters } from '../../shared/report';
import type { EcuAddress } from '../obd/elm327';
import { assignDefined, Bytes, scale } from './bytes';
import { readDtcs, readStandardObd, readVin } from './obd2';
import type { ScanContext, VehicleDriver } from './types';
import { inRange, isFatal, readDid, setReference, trimZeros } from './uds';

export const RENAULT_LBC: EcuAddress = { tx: 0x18dadbf1, rx: 0x18daf1db, idBits: 29 };
export const RENAULT_EVC: EcuAddress = { tx: 0x18dadaf1, rx: 0x18daf1da, idBits: 29 };

/** DID of cell n (1-based): 9021… skipping 0x9040, 0x9060 and 0x9080. */
export function renaultCellDid(n: number): number {
  return 0x9021 + (n - 1) + Math.floor((n - 1) / 31);
}

/** Decodes one LBC reply into battery / counter fields. */
export function decodeRenaultLbc(did: number, payload: Uint8Array): { battery: Partial<BatteryInfo>; counters: Partial<Counters> } {
  const b = new Bytes(payload);
  const battery: Partial<BatteryInfo> = {};
  const counters: Partial<Counters> = {};
  switch (did) {
    case 0x9003: {
      const soh = inRange(scale(b.u16(3), 1 / 100), 30, 115);
      assignDefined(battery, { sohPct: soh, sohSource: soh !== undefined ? 'bms' : undefined });
      break;
    }
    case 0x9002:
      battery.socBmsPct = inRange(scale(b.u16(3), 1 / 100), 0, 100);
      break;
    case 0x9005:
      battery.packVoltageV = inRange(scale(b.u16(3), 1 / 10), 100, 500);
      break;
    case 0x9007:
      battery.cellVoltageMaxV = inRange(scale(b.u16(3), 1 / 1024), 2, 4.5);
      break;
    case 0x9009:
      battery.cellVoltageMinV = inRange(scale(b.u16(3), 1 / 1024), 2, 4.5);
      break;
    case 0x9013:
      battery.tempMinC = inRange(scale(b.u16(3), 1 / 16, -40), -40, 80);
      break;
    case 0x9014:
      battery.tempMaxC = inRange(scale(b.u16(3), 1 / 16, -40), -40, 80);
      break;
    case 0x91c8:
      battery.energyRemainingKwh = inRange(scale(b.u24(3), 1 / 1000), 0, 80);
      break;
    case 0x9243:
      counters.chargedKwh = inRange(scale(b.u32(3), 1 / 1000), 0, 1_000_000);
      break;
    case 0x9245:
      counters.dischargedKwh = inRange(scale(b.u32(3), 1 / 1000), 0, 1_000_000);
      break;
  }
  return { battery, counters };
}

export function decodeRenaultAvgTemp(payload: Uint8Array): number | undefined {
  return inRange(scale(new Bytes(payload).u16(3), 1 / 16, -40), -40, 80);
}

export function decodeRenaultCell(payload: Uint8Array): number | undefined {
  return inRange(scale(new Bytes(payload).u16(3), 1 / 1024), 1.5, 4.5);
}

/**
 * Standard mode-01 percentage PIDs sent to the 29-bit functional address:
 * 0x5B (EV battery remaining, i.e. charge level) and 0xB2 (battery state of
 * health), both A × 100 / 255. A real 2023 Dacia Spring left the battery
 * controller's own address silent; these are what the open-source
 * springwatch-elm327-evcc reads from a Spring. Exported for tests.
 */
export function decodeObdPercent(payload: Uint8Array, pid: number): number | undefined {
  if (payload[0] !== 0x41 || payload[1] !== pid || payload.length < 3) return undefined;
  return Math.round((payload[2]! * 1000) / 255) / 10;
}

async function readObd29(ctx: ScanContext): Promise<{ socPct?: number; sohPct?: number }> {
  const out: { socPct?: number; sohPct?: number } = {};
  for (const [pid, key] of [
    [0x5b, 'socPct'],
    [0xb2, 'sohPct'],
  ] as const) {
    const cmd = `01${pid.toString(16).toUpperCase()}`;
    try {
      const value = decodeObdPercent(await ctx.elm.obdRequest(cmd, 3000, 29), pid);
      if (value !== undefined) out[key] = value;
    } catch (error) {
      if (isFatal(error)) throw error;
      ctx.log(`${cmd} (29-bit): ${(error as Error).message}`);
    }
  }
  return out;
}

function makeFromVin(vin: string | undefined): string {
  if (vin?.startsWith('UU1')) return 'Dacia';
  if (vin?.startsWith('VF1')) return 'Renault';
  return 'Renault group';
}

export const renaultDriver: VehicleDriver = {
  id: 'renault-ev',
  steps: ['identify', 'obd', 'battery', 'cells', 'counters', 'dtc'],
  async run(ctx: ScanContext) {
    const { report } = ctx;
    await ctx.elm.setProtocol('6');

    ctx.step('identify');
    const vin = report.vehicle.vin ?? (await readVin(ctx));
    report.vehicle.make = makeFromVin(vin);
    report.vehicle.chemistry = 'NMC (Li-ion)';
    ctx.update();

    ctx.step('obd');
    await readStandardObd(ctx);

    ctx.step('battery');
    await ctx.elm.setProtocol('7');
    const read = (did: number, timeoutMs?: number) => readDid(ctx, RENAULT_LBC, did, timeoutMs);
    const obd = await readObd29(ctx);
    if (obd.socPct !== undefined || obd.sohPct !== undefined) {
      ctx.log(`29-bit OBD: charge ${obd.socPct ?? '—'} %, SOH ${obd.sohPct ?? '—'} %`);
    }
    // The controller may be slow to wake (the adapter's default 200 ms gave
    // NO DATA on a real Spring), and some answer only in the extended session.
    await ctx.elm.setResponseTimeout(1000);
    let soh = await read(0x9003, 5000);
    if (!soh) {
      try {
        await ctx.elm.request(RENAULT_LBC, '1003', 3000);
        ctx.log('LBC: extended diagnostic session opened, retrying');
        soh = await read(0x9003, 5000);
      } catch (error) {
        if (isFatal(error)) throw error;
        ctx.log(`LBC 1003: ${(error as Error).message}`);
      }
    }
    await ctx.elm.setResponseTimeout();
    const modelName = () =>
      report.vehicle.make === 'Dacia' ? 'Spring' : report.vehicle.make === 'Renault' ? 'ZOE (2019+)' : 'ZOE (2019+) / Spring';
    const reference = () => (report.vehicle.make === 'Dacia' ? 26.8 : report.vehicle.make === 'Renault' ? 52 : undefined);
    if (!soh) {
      if (obd.sohPct !== undefined || obd.socPct !== undefined) {
        // Only the standard OBD values: SOH and charge level in 0.4 % steps.
        const sohPct = inRange(obd.sohPct, 30, 100);
        assignDefined(report.battery, {
          sohPct,
          sohSource: sohPct !== undefined ? 'bms' : undefined,
          socDisplayPct: inRange(obd.socPct, 0, 100),
        });
        report.vehicle.model = modelName();
        setReference(ctx, reference());
        ctx.note(
          'The battery controller did not answer its diagnostic address; SOH and charge level come from the standard OBD readings. Cell voltages, temperatures and counters are not available.',
        );
      } else {
        ctx.note(
          'Renault: the battery controller did not answer. Switch the car on (dashboard lit), and note that the ZOE built before 2019 (ZE20 / ZE40) is not supported yet.',
        );
      }
      ctx.update();
      ctx.step('dtc');
      await ctx.elm.setProtocol('6');
      await readDtcs(ctx);
      report.meta.experimental = true;
      return;
    }
    assignDefined(report.battery, decodeRenaultLbc(0x9003, soh).battery);
    for (const did of [0x9002, 0x9005, 0x9007, 0x9009, 0x9013, 0x9014, 0x91c8]) {
      const payload = await read(did);
      if (payload) assignDefined(report.battery, decodeRenaultLbc(did, payload).battery);
    }
    if (report.battery.tempMaxC === undefined) {
      const avg = await read(0x9012);
      const t = avg ? decodeRenaultAvgTemp(avg) : undefined;
      if (t !== undefined) report.battery.tempMaxC = t;
    }
    // The vehicle controller's charge level is the one the dashboard shows.
    const evc = await readDid(ctx, RENAULT_EVC, 0x2002);
    const display = evc ? inRange(scale(new Bytes(evc).u16(3), 1 / 50), 0, 100) : undefined;
    const displayPct = display ?? inRange(obd.socPct, 0, 100);
    if (displayPct !== undefined) report.battery.socDisplayPct = displayPct;
    ctx.update();

    ctx.step('cells');
    const cells: number[] = [];
    let missing = 0;
    for (let n = 1; n <= 96; n += 1) {
      const payload = await read(renaultCellDid(n), 2000);
      const volts = payload ? decodeRenaultCell(payload) : undefined;
      cells.push(volts ?? 0);
      if (volts === undefined) missing += 1;
      if (missing >= 8 && cells.slice(-8).every((v) => v === 0)) break;
      if (n % 12 === 0) {
        report.cellVoltages = trimZeros(cells);
        ctx.update();
      }
    }
    report.cellVoltages = trimZeros(cells);
    const read96 = report.cellVoltages.filter((v) => v > 0).length;
    if (read96 && read96 < 96 && report.cellVoltages.length > 72) report.battery.cellCountExpected = 96;
    ctx.update();

    ctx.step('counters');
    for (const did of [0x9243, 0x9245]) {
      const payload = await read(did);
      if (payload) assignDefined(report.counters, decodeRenaultLbc(did, payload).counters);
    }

    // The controller reports SOH itself; the capacity is only for the report.
    report.vehicle.model = modelName();
    setReference(ctx, reference());
    ctx.update();

    ctx.step('dtc');
    await ctx.elm.setProtocol('6');
    await readDtcs(ctx);
    // OBDb has verified these identifiers on the ZOE only.
    report.meta.experimental = report.vehicle.make !== 'Renault';
  },
};
