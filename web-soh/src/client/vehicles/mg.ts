/**
 * MG (SAIC) electric cars: MG4, MG ZS EV, MG5.
 *
 * Battery controller (BMS) at 0x7E5 → 0x7ED on 2021+ cars (MG4, MG5, ZS EV
 * facelift) and at 0x781 → 0x789 on the first ZS EV (2019–2021). Both use the
 * same identifiers and scaling. From the OBDb MG-ZS-EV (verified 2020–2022),
 * MG-MG5 (verified 2021–2023) and MG-MG4 signal sets.
 * Source: https://github.com/OBDb, CC BY-SA 4.0.
 *
 *   B061 state of health   u16 / 100 %
 *   B046 state of charge   u16 / 10 %
 *   B042 pack voltage      u16 / 4 V
 *   B056 battery temp      u8 / 2 − 40 °C
 *   B05C coolant temp      u8 / 2 − 40 °C
 *   B058 / B059 cell max / min   u16 / 1000 V
 */
import type { BatteryInfo } from '../../shared/report';
import type { EcuAddress } from '../obd/elm327';
import { assignDefined, Bytes, scale } from './bytes';
import { readDtcs, readStandardObd, readVin } from './obd2';
import type { ScanContext, VehicleDriver } from './types';
import { inRange, readDid, setReference } from './uds';

export const MG_BMS: EcuAddress = { tx: 0x7e5, rx: 0x7ed };
export const MG_BMS_GEN1: EcuAddress = { tx: 0x781, rx: 0x789 };

export function decodeMg(did: number, payload: Uint8Array): Partial<BatteryInfo> {
  const b = new Bytes(payload);
  switch (did) {
    case 0xb061: {
      const soh = inRange(scale(b.u16(3), 1 / 100), 30, 115);
      return { sohPct: soh, sohSource: soh !== undefined ? 'bms' : undefined };
    }
    case 0xb046:
      return { socBmsPct: inRange(scale(b.u16(3), 1 / 10), 0, 100) };
    case 0xb042:
      return { packVoltageV: inRange(scale(b.u16(3), 1 / 4), 150, 500) };
    case 0xb056:
      return { tempMaxC: inRange(scale(b.u8(3), 1 / 2, -40), -40, 80) };
    case 0xb05c:
      return { tempInletC: inRange(scale(b.u8(3), 1 / 2, -40), -40, 80) };
    case 0xb058:
      return { cellVoltageMaxV: inRange(scale(b.u16(3), 1 / 1000), 2, 4.5) };
    case 0xb059:
      return { cellVoltageMinV: inRange(scale(b.u16(3), 1 / 1000), 2, 4.5) };
    default:
      return {};
  }
}

export const mgDriver: VehicleDriver = {
  id: 'mg-ev',
  steps: ['identify', 'obd', 'battery', 'dtc'],
  async run(ctx: ScanContext) {
    const { report } = ctx;
    await ctx.elm.setProtocol('6');

    ctx.step('identify');
    if (!report.vehicle.vin) await readVin(ctx);
    report.vehicle.make = 'MG';
    report.vehicle.model = 'MG4 / ZS EV / MG5';
    report.vehicle.chemistry = 'Li-ion (NMC or LFP)';
    ctx.update();

    ctx.step('obd');
    await readStandardObd(ctx);

    ctx.step('battery');
    let bms = MG_BMS;
    let soh = await readDid(ctx, bms, 0xb061, 5000);
    if (!soh) {
      const old = await readDid(ctx, MG_BMS_GEN1, 0xb061, 5000);
      if (old) {
        bms = MG_BMS_GEN1;
        soh = old;
        report.vehicle.model = 'ZS EV (2019–2021)';
      }
    }
    let answered = soh ? 1 : 0;
    if (soh) assignDefined(report.battery, decodeMg(0xb061, soh));
    for (const did of [0xb046, 0xb042, 0xb056, 0xb05c, 0xb058, 0xb059]) {
      const payload = await readDid(ctx, bms, did);
      if (!payload) continue;
      answered += 1;
      assignDefined(report.battery, decodeMg(did, payload));
      ctx.update();
    }
    if (!answered) ctx.note('MG: the battery controller did not answer. Switch the car on (READY) and scan again.');
    setReference(ctx, undefined);

    ctx.step('dtc');
    await readDtcs(ctx);
    report.meta.experimental = true;
  },
};
