/**
 * FIAT 500e (2020+, type 332, 23.8 / 42 kWh).
 *
 * Battery pack control module at 29-bit 0x18DA44F1 → 0x18DAF144, UDS 0x22.
 * From the OBDb FIAT-500e signal set (not yet verified by OBDb, hence
 * experimental). Source: https://github.com/OBDb, CC BY-SA 4.0.
 *
 *   A029 state of health   u16 / 655.35 % (0xFFFF = 100 %), then nominal and
 *                          present capacity, u16 / 10 Ah (3 and 5 bytes after the SOH)
 *   A009 cell extremes     max / min cell no. (u8), max / min mV (u16),
 *                          max / min temperature (u16 − 32768 °C, offsets 8 / 10)
 *   A010 state of charge   byte 3, × 20 / 51 %
 *   A011 cell sum voltage  u16 / 10 V
 *
 * The state of health is cross-checked against present / nominal capacity,
 * which the same reply carries: if the two disagree it is not used.
 */
import type { BatteryInfo } from '../../shared/report';
import type { EcuAddress } from '../obd/elm327';
import { assignDefined, Bytes, scale } from './bytes';
import { readDtcs, readStandardObd, readVin } from './obd2';
import type { ScanContext, VehicleDriver } from './types';
import { inRange, readDid, setReference } from './uds';

export const FIAT_BPCM: EcuAddress = { tx: 0x18da44f1, rx: 0x18daf144, idBits: 29 };

export interface FiatHealth {
  sohPct?: number;
  nominalAh?: number;
  capacityAh?: number;
  /** True when SOH and capacity ratio differ by more than 5 points. */
  inconsistent: boolean;
}

export function decodeFiatA029(payload: Uint8Array): FiatHealth {
  const b = new Bytes(payload);
  const sohPct = inRange(scale(b.u16(3), 1 / 655.35), 30, 101);
  const nominalAh = inRange(scale(b.u16(6), 1 / 10), 30, 200);
  const capacityAh = inRange(scale(b.u16(8), 1 / 10), 15, 210);
  const ratio = nominalAh && capacityAh ? (capacityAh / nominalAh) * 100 : undefined;
  const inconsistent = sohPct !== undefined && ratio !== undefined && Math.abs(sohPct - ratio) > 5;
  return { sohPct, nominalAh, capacityAh, inconsistent };
}

export function decodeFiat(did: number, payload: Uint8Array): Partial<BatteryInfo> {
  const b = new Bytes(payload);
  switch (did) {
    case 0xa009: {
      const maxNo = b.u8(3);
      const minNo = b.u8(4);
      return {
        cellVoltageMaxNo: maxNo ? maxNo : undefined,
        cellVoltageMinNo: minNo ? minNo : undefined,
        cellVoltageMaxV: inRange(scale(b.u16(5), 1 / 1000), 2, 4.5),
        cellVoltageMinV: inRange(scale(b.u16(7), 1 / 1000), 2, 4.5),
        tempMaxC: inRange(scale(b.u16(11), 1, -32768), -40, 80),
        tempMinC: inRange(scale(b.u16(13), 1, -32768), -40, 80),
      };
    }
    case 0xa010:
      return { socBmsPct: inRange(scale(b.u8(6), 20 / 51), 0, 100) };
    case 0xa011:
      return { packVoltageV: inRange(scale(b.u16(3), 1 / 10), 150, 450) };
    default:
      return {};
  }
}

export const fiatDriver: VehicleDriver = {
  id: 'fiat-500e',
  steps: ['identify', 'obd', 'battery', 'dtc'],
  async run(ctx: ScanContext) {
    const { report } = ctx;
    await ctx.elm.setProtocol('6');

    ctx.step('identify');
    if (!report.vehicle.vin) await readVin(ctx);
    report.vehicle.make = 'FIAT';
    report.vehicle.model = '500e (2020+)';
    report.vehicle.chemistry = 'NMC (Li-ion)';
    ctx.update();

    ctx.step('obd');
    await readStandardObd(ctx);

    ctx.step('battery');
    await ctx.elm.setProtocol('7');
    let answered = 0;
    const health = await readDid(ctx, FIAT_BPCM, 0xa029, 5000);
    if (health) {
      answered += 1;
      const h = decodeFiatA029(health);
      if (h.capacityAh !== undefined) report.battery.capacityAh = h.capacityAh;
      if (h.inconsistent) {
        ctx.note(
          `FIAT 500e: the reported state of health (${h.sohPct?.toFixed(1)} %) does not match the reported capacity (${h.capacityAh} of ${h.nominalAh} Ah), so neither is rated.`,
        );
      } else if (h.sohPct !== undefined) {
        report.battery.sohPct = h.sohPct;
        report.battery.sohSource = 'bms';
      }
    }
    for (const did of [0xa009, 0xa010, 0xa011]) {
      const payload = await readDid(ctx, FIAT_BPCM, did);
      if (!payload) continue;
      answered += 1;
      assignDefined(report.battery, decodeFiat(did, payload));
      ctx.update();
    }
    if (!answered) ctx.note('FIAT 500e: the battery controller did not answer. Switch the car on and scan again. The older 500e (2013–2019, USA) is not covered.');
    setReference(ctx, undefined);

    ctx.step('dtc');
    await ctx.elm.setProtocol('6');
    await readDtcs(ctx);
    report.meta.experimental = true;
  },
};
