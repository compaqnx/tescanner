/**
 * Ford electric cars: Mustang Mach-E (2021+) and F-150 Lightning (2022+).
 *
 * Battery energy control module (BECM) at 0x7E4 → 0x7EC, UDS service 0x22.
 * From the OBDb Ford-Mustang-Mach-E (verified 2021–2024 and 2026) and
 * Ford-F-150-Lightning signal sets. Source: https://github.com/OBDb,
 * CC BY-SA 4.0.
 *
 *   490C state of health        u8 / 2 %
 *   4801 state of charge        u16 / 500 %   (4845 displayed: u8 / 2 %)
 *   480D pack voltage           u16 / 100 V
 *   4848 energy                 u16 / 500 kWh
 *   485C capacity               u16 / 10 Ah
 *   4808 temperatures           max, min (bytes 0, 1), average (byte 3); − 50 °C
 */
import type { BatteryInfo } from '../../shared/report';
import type { EcuAddress } from '../obd/elm327';
import { Bytes, assignDefined, scale } from './bytes';
import { readDtcs, readStandardObd, readVin } from './obd2';
import type { ScanContext, VehicleDriver } from './types';
import { inRange, readDid, setReference } from './uds';

export const FORD_BECM: EcuAddress = { tx: 0x7e4, rx: 0x7ec };

export function decodeFord(did: number, payload: Uint8Array): Partial<BatteryInfo> {
  const b = new Bytes(payload);
  switch (did) {
    case 0x490c: {
      const soh = inRange(scale(b.u8(3), 1 / 2), 30, 115);
      return { sohPct: soh, sohSource: soh !== undefined ? 'bms' : undefined };
    }
    case 0x4801:
      return { socBmsPct: inRange(scale(b.u16(3), 1 / 500), 0, 100) };
    case 0x4845:
      return { socDisplayPct: inRange(scale(b.u8(3), 1 / 2), 0, 100) };
    case 0x480d:
      return { packVoltageV: inRange(scale(b.u16(3), 1 / 100), 150, 500) };
    case 0x4848:
      return { energyRemainingKwh: inRange(scale(b.u16(3), 1 / 500), 0, 131) };
    case 0x485c:
      return { capacityAh: inRange(scale(b.u16(3), 1 / 10), 50, 400) };
    case 0x4808:
      return {
        tempMaxC: inRange(scale(b.u8(3), 1, -50), -40, 80),
        tempMinC: inRange(scale(b.u8(4), 1, -50), -40, 80),
      };
    default:
      return {};
  }
}

export const fordDriver: VehicleDriver = {
  id: 'ford-ev',
  steps: ['identify', 'obd', 'battery', 'dtc'],
  async run(ctx: ScanContext) {
    const { report } = ctx;
    await ctx.elm.setProtocol('6');

    ctx.step('identify');
    const vin = report.vehicle.vin ?? (await readVin(ctx));
    report.vehicle.make = 'Ford';
    report.vehicle.model = vin?.startsWith('1FTVW') ? 'F-150 Lightning' : vin?.startsWith('3FMTK') ? 'Mustang Mach-E' : 'Mustang Mach-E / F-150 Lightning';
    report.vehicle.chemistry = 'NMC (Li-ion)';
    ctx.update();

    ctx.step('obd');
    await readStandardObd(ctx);

    ctx.step('battery');
    let answered = 0;
    for (const did of [0x490c, 0x4801, 0x4845, 0x480d, 0x4848, 0x485c, 0x4808]) {
      const payload = await readDid(ctx, FORD_BECM, did, did === 0x490c ? 5000 : 3000);
      if (!payload) continue;
      answered += 1;
      assignDefined(report.battery, decodeFord(did, payload));
      ctx.update();
    }
    if (!answered) ctx.note('Ford: the battery controller (BECM, 0x7E4) did not answer. Switch the car on and scan again.');
    setReference(ctx, undefined);

    ctx.step('dtc');
    await readDtcs(ctx);
    report.meta.experimental = true;
  },
};
