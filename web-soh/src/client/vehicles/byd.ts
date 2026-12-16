/**
 * BYD electric cars (Atto 3, Dolphin, Seal, Sealion 6 and others on the
 * e-Platform 3.0): live values only.
 *
 * Battery management system at 0x7E7 → 0x7EF, UDS service 0x22, with
 * little-endian 16/24-bit values. From the OBDb BYD, BYD-Atto-3 and
 * BYD-Sealion-6 signal sets (not yet verified by OBDb).
 * Source: https://github.com/OBDb, CC BY-SA 4.0.
 *
 *   0005 state of charge            u8 %
 *   0008 pack voltage               u16 LE V
 *   002A / 002B lowest cell no. / V  u8 + 1, u16 LE / 1000 V
 *   002C / 002D highest cell no. / V
 *   002F / 0031 lowest / highest temperature, u8 − 40 °C
 *   000F / 0010 charge / discharge throughput, u24 LE Ah
 *   0011 / 0012 charge / discharge throughput, u16 LE kWh
 *
 * BYD gives no state of health to a generic adapter (none is known in open
 * sources), so this profile does not rate the battery.
 */
import type { BatteryInfo, Counters } from '../../shared/report';
import type { EcuAddress } from '../obd/elm327';
import { assignDefined } from './bytes';
import { readDtcs, readStandardObd, readVin } from './obd2';
import type { ScanContext, VehicleDriver } from './types';
import { inRange, readDid, setReference } from './uds';

export const BYD_BMS: EcuAddress = { tx: 0x7e7, rx: 0x7ef };

const le16 = (p: Uint8Array, o: number) => (o + 2 <= p.length ? p[o] | (p[o + 1] << 8) : undefined);
const le24 = (p: Uint8Array, o: number) => (o + 3 <= p.length ? p[o] | (p[o + 1] << 8) | (p[o + 2] << 16) : undefined);
const u8 = (p: Uint8Array, o: number) => (o < p.length ? p[o] : undefined);
const opt = (v: number | undefined, f: (x: number) => number) => (v === undefined ? undefined : f(v));

export function decodeByd(did: number, p: Uint8Array): { battery: Partial<BatteryInfo>; counters: Partial<Counters> } {
  const battery: Partial<BatteryInfo> = {};
  const counters: Partial<Counters> = {};
  switch (did) {
    case 0x0005:
      battery.socBmsPct = inRange(u8(p, 3), 0, 100);
      break;
    case 0x0008:
      battery.packVoltageV = inRange(le16(p, 3), 150, 900);
      break;
    case 0x002a:
      battery.cellVoltageMinNo = opt(u8(p, 3), (v) => v + 1);
      break;
    case 0x002b:
      battery.cellVoltageMinV = inRange(opt(le16(p, 3), (v) => v / 1000), 2, 4.5);
      break;
    case 0x002c:
      battery.cellVoltageMaxNo = opt(u8(p, 3), (v) => v + 1);
      break;
    case 0x002d:
      battery.cellVoltageMaxV = inRange(opt(le16(p, 3), (v) => v / 1000), 2, 4.5);
      break;
    case 0x002f:
      battery.tempMinC = inRange(opt(u8(p, 3), (v) => v - 40), -40, 80);
      break;
    case 0x0031:
      battery.tempMaxC = inRange(opt(u8(p, 3), (v) => v - 40), -40, 80);
      break;
    case 0x000f:
      counters.chargedAh = inRange(le24(p, 3), 0, 10_000_000);
      break;
    case 0x0010:
      counters.dischargedAh = inRange(le24(p, 3), 0, 10_000_000);
      break;
    case 0x0011:
      counters.chargedKwh = inRange(le16(p, 3), 0, 65_534);
      break;
    case 0x0012:
      counters.dischargedKwh = inRange(le16(p, 3), 0, 65_534);
      break;
  }
  return { battery, counters };
}

export const bydDriver: VehicleDriver = {
  id: 'byd',
  steps: ['identify', 'obd', 'battery', 'counters', 'dtc'],
  async run(ctx: ScanContext) {
    const { report } = ctx;
    await ctx.elm.setProtocol('6');

    ctx.step('identify');
    if (!report.vehicle.vin) await readVin(ctx);
    report.vehicle.make = 'BYD';
    report.vehicle.model = 'Atto 3 / Dolphin / Seal / Sealion';
    report.vehicle.chemistry = 'LFP (Blade)';
    ctx.update();

    ctx.step('obd');
    await readStandardObd(ctx);

    ctx.step('battery');
    let answered = 0;
    const apply = (did: number, payload: Uint8Array) => {
      const d = decodeByd(did, payload);
      assignDefined(report.battery, d.battery);
      assignDefined(report.counters, d.counters);
    };
    for (const did of [0x0005, 0x0008, 0x002a, 0x002b, 0x002c, 0x002d, 0x002f, 0x0031]) {
      const payload = await readDid(ctx, BYD_BMS, did);
      if (!payload) continue;
      answered += 1;
      apply(did, payload);
      ctx.update();
    }

    ctx.step('counters');
    for (const did of [0x000f, 0x0010, 0x0011, 0x0012]) {
      const payload = await readDid(ctx, BYD_BMS, did);
      if (payload) apply(did, payload);
    }
    ctx.note(
      answered
        ? 'BYD: the car does not give a state of health to OBD adapters, so the battery is not rated. This report holds live values and lifetime counters.'
        : 'BYD: the battery controller (0x7E7) did not answer. Switch the car on and scan again.',
    );
    setReference(ctx, undefined);
    ctx.update();

    ctx.step('dtc');
    await readDtcs(ctx);
    report.meta.experimental = true;
  },
};
