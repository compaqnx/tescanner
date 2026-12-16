/**
 * Stellantis e-CMP electric cars: Peugeot e-208 / e-2008, Opel / Vauxhall
 * Corsa-e / Mokka-e, Citroën ë-C4, DS 3 E-Tense (and others on the same
 * platform, e.g. Jeep Avenger, Fiat 600e, which OBDb has not checked).
 *
 * Battery controller (BMS) at 0x6B4 → 0x694, UDS service 0x22, with explicit
 * flow control. Identifiers and scaling from the OBDb Peugeot-e-208
 * (verified 2020 and 2022) and VauxhallOpel-Corsa-e (verified 2020) signal
 * sets. Source: https://github.com/OBDb, CC BY-SA 4.0.
 *
 *   D860 state of health        u16 / 16 %, one byte after the DID echo
 *   D810 / D410 state of charge u16 / 512 % (raw / calibrated)
 *   D815 pack voltage           u16 / 16 V
 *   D86F / D870 cell min / max  u16 mV
 *   D865 energy                 u16 / 64 kWh
 */
import type { BatteryInfo } from '../../shared/report';
import type { EcuAddress } from '../obd/elm327';
import { assignDefined, Bytes, scale } from './bytes';
import { readDtcs, readStandardObd, readVin } from './obd2';
import type { ScanContext, VehicleDriver } from './types';
import { inRange, readDid, setReference } from './uds';

export const ECMP_BMS: EcuAddress = { tx: 0x6b4, rx: 0x694 };

export function decodeEcmp(did: number, payload: Uint8Array): Partial<BatteryInfo> {
  const b = new Bytes(payload);
  switch (did) {
    case 0xd860: {
      const soh = inRange(scale(b.u16(4), 1 / 16), 30, 115);
      return { sohPct: soh, sohSource: soh !== undefined ? 'bms' : undefined };
    }
    case 0xd810:
      return { socBmsPct: inRange(scale(b.u16(3), 1 / 512), 0, 100) };
    case 0xd410:
      return { socDisplayPct: inRange(scale(b.u16(3), 1 / 512), 0, 100) };
    case 0xd815:
      return { packVoltageV: inRange(scale(b.u16(3), 1 / 16), 150, 450) };
    case 0xd86f:
      return { cellVoltageMinV: inRange(scale(b.u16(3), 1 / 1000), 2, 4.5) };
    case 0xd870:
      return { cellVoltageMaxV: inRange(scale(b.u16(3), 1 / 1000), 2, 4.5) };
    case 0xd865:
      return { energyRemainingKwh: inRange(scale(b.u16(3), 1 / 64), 0, 60) };
    default:
      return {};
  }
}

const MAKES: Array<[string, string]> = [
  ['VR3', 'Peugeot'],
  ['VF3', 'Peugeot'],
  ['VXK', 'Opel / Vauxhall'],
  ['W0V', 'Opel / Vauxhall'],
  ['VR7', 'Citroën'],
  ['VF7', 'Citroën'],
  ['VR1', 'DS'],
];

export const stellantisDriver: VehicleDriver = {
  id: 'stellantis-ecmp',
  steps: ['identify', 'obd', 'battery', 'dtc'],
  async run(ctx: ScanContext) {
    const { report } = ctx;
    await ctx.elm.setProtocol('6');

    ctx.step('identify');
    const vin = report.vehicle.vin ?? (await readVin(ctx));
    report.vehicle.make = MAKES.find(([wmi]) => vin?.startsWith(wmi))?.[1] ?? 'Stellantis';
    report.vehicle.model = 'e-CMP (e-208, e-2008, Corsa-e, Mokka-e, ë-C4, DS 3)';
    report.vehicle.chemistry = 'NMC (Li-ion)';
    ctx.update();

    ctx.step('obd');
    await readStandardObd(ctx);

    ctx.step('battery');
    let answered = 0;
    for (const did of [0xd860, 0xd810, 0xd410, 0xd815, 0xd86f, 0xd870, 0xd865]) {
      const payload = await readDid(ctx, ECMP_BMS, did, did === 0xd860 ? 5000 : 3000);
      if (!payload) continue;
      answered += 1;
      assignDefined(report.battery, decodeEcmp(did, payload));
      ctx.update();
    }
    const { battery } = report;
    if (!answered) {
      ctx.note('Stellantis e-CMP: the battery controller (0x6B4) did not answer. Switch the car on (READY) and scan again.');
    } else if (battery.energyRemainingKwh !== undefined && battery.socBmsPct !== undefined && battery.socBmsPct < 5) {
      // The energy value is only meaningful with some charge in the pack.
      delete battery.energyRemainingKwh;
    }
    // 50 kWh pack until 2023, 54 kWh after; the BMS gives the SOH itself.
    setReference(ctx, undefined);

    ctx.step('dtc');
    await readDtcs(ctx);
    report.meta.experimental = true;
  },
};
