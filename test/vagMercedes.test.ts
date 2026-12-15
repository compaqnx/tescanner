import { describe, expect, it } from 'vitest';
import { simulatedMeb, simulatedSmartEq } from '../src/client/obd/simulator/cars';
import { SimulatedElm327 } from '../src/client/obd/simulator/simulatedElm';
import { ScanSession } from '../src/client/session/scanSession';
import {
  decodeMercedesEq,
  decodeSmartEq2102,
  decodeSmartEq2104,
  decodeSmartEq2107,
  decodeSmartEq2161,
  decodeSmartEqCells,
} from '../src/client/vehicles/mercedes';
import {
  decodeVwCell,
  decodeVwCellExtreme,
  decodeVwCounters,
  decodeVwCurrent,
  decodeVwMaxEnergy,
  decodeVwOdometer,
  decodeVwSoc,
  decodeVwVoltage,
  eUpSoh,
  mebReferenceKwh,
} from '../src/client/vehicles/vw';
import { assess } from '../src/shared/health';
import { profileForVin } from '../src/shared/profiles';
import { ScanReportSchema } from '../src/shared/report';

const bytes = (hex: string) => Uint8Array.from(hex.match(/.{2}/g)!, (pair) => Number.parseInt(pair, 16));

async function scan(car: ReturnType<typeof simulatedMeb>) {
  const session = new ScanSession(new SimulatedElm327(car, 0), { locale: 'en', profile: 'auto' });
  const report = await session.run();
  const state = session.getState();
  if (state.phase !== 'done') console.log(state.log.map((l) => l.text).join('\n'));
  return { report, state };
}

describe('Volkswagen group decoders', () => {
  // Raw replies quoted by the sources (id3esp32obd2 CAN traces, EVNotify, cheshirekow).
  it('decodes MEB replies captured on real cars', () => {
    expect(decodeVwSoc(bytes('62028C9A'))).toBeCloseTo(61.6, 5);
    expect(decodeVwMaxEnergy(bytes('622AB206150400'), 50)).toBeCloseTo(77.85, 5);
    expect(decodeVwOdometer(bytes('62295A0011D1'), 3)).toBe(4561);
  });

  it('decodes e-Golf replies captured on a real car', () => {
    expect(decodeVwSoc(bytes('62028CEF'))).toBeCloseTo(95.6, 5);
    expect(decodeVwVoltage(bytes('621E3B05A4'))).toBe(361);
    expect(decodeVwCurrent(bytes('621E3D07FC'), 'classic')).toBe(0);
    expect(decodeVwCellExtreme(bytes('621E3341BA0033'))).toEqual({ volts: 4.108, cellNo: 51 });
  });

  it('counts discharge as positive current on both platforms', () => {
    // MEB: raw 148766 = 150000 − 1234 → −12.34 A out of the pack → +12.34 discharge.
    expect(decodeVwCurrent(bytes('621E3D0002451E'), 'meb')).toBeCloseTo(12.34, 5);
    // e-up / e-Golf: raw 2004 = 2044 − 40 → −10 A (out of the pack) → +10 discharge.
    expect(decodeVwCurrent(bytes('621E3D07D4'), 'classic')).toBe(10);
  });

  it('tells empty MEB cell slots from cells, and resolves the e-Golf cell scale', () => {
    expect(decodeVwCell(bytes('621E400A8C'), 'meb')).toBeCloseTo(3.7, 5); // 2700 / 1000 + 1
    expect(decodeVwCell(bytes('621E400FFE'), 'meb')).toBeUndefined();
    expect(decodeVwCell(bytes('621E403B33'), 'classic')).toBeCloseTo(3.7, 3); // 15155 / 4096 (e-up)
    expect(decodeVwCell(bytes('621E400A8C'), 'classic')).toBeCloseTo(3.7, 5); // e-Golf, other scale
  });

  it('reads the lifetime energy counters', () => {
    const payload = new Uint8Array(19);
    payload.set([0x62, 0x1e, 0x32]);
    const view = new DataView(payload.buffer);
    view.setUint32(3, Math.round(1000 / 0.0018204441));
    view.setInt32(7, -Math.round(900 / 0.0018204441));
    view.setUint32(11, Math.round(12_345 * 8583.07123641215));
    view.setInt32(15, -Math.round(11_000 * 8583.07123641215));
    expect(decodeVwCounters(payload)).toEqual({ chargedAh: 1000, dischargedAh: 900, chargedKwh: 12_345, dischargedKwh: 11_000 });
  });

  it('only infers an MEB pack size when nothing else fits', () => {
    expect(mebReferenceKwh(108, 55, 2022)).toBe(58);
    expect(mebReferenceKwh(96, 71.25, 2021)).toBe(77);
    // A 52 kWh pack, or a 77 kWh pack at 65 %: the operator has to say which.
    expect(mebReferenceKwh(96, 50, 2022)).toBeUndefined();
    // From the 2024 refresh, 77 and 79 kWh packs share a layout.
    expect(mebReferenceKwh(96, 74, 2024)).toBeUndefined();
    expect(mebReferenceKwh(96, 74, undefined)).toBeUndefined();
  });

  it('computes the e-up SOH from the controller capacity (OVMS)', () => {
    expect(eUpSoh(110.4, 84)).toBe(92);
    expect(eUpSoh(40, 102)).toBe(80);
    expect(eUpSoh(80, 88)).toBeUndefined(); // e-Golf: no nominal Ah
  });
});

describe('Mercedes / smart decoders', () => {
  it('reads smart EQ health, state and cells', () => {
    const health = new Uint8Array(18);
    health.set([0x61, 0x61]);
    new DataView(health.buffer).setInt16(8, Math.round(50.2 * 360));
    health[10] = 187; // 93.5 %
    new DataView(health.buffer).setUint32(11, 41_230);
    expect(decodeSmartEq2161(health)).toEqual({
      battery: { capacityAh: 50.2, sohPct: 93.5, sohSource: 'bms' },
      counters: { batteryOdometerKm: 41_230 },
    });

    const state = new Uint8Array(26);
    state.set([0x61, 0x07]);
    const v = new DataView(state.buffer);
    v.setUint16(2, 3.85 * 1024);
    v.setUint16(4, 3.9 * 1024);
    v.setUint16(10, 370 * 64);
    v.setInt16(12, 5 * 32); // charging
    state[24] = 13 * 8;
    expect(decodeSmartEq2107(state)).toMatchObject({ packVoltageV: 370, packCurrentA: -5, auxBatteryV: 13 });

    const cells = new Uint8Array(98);
    cells.set([0x61, 0x41]);
    new DataView(cells.buffer).setUint16(2, 3.875 * 1024);
    expect(decodeSmartEqCells(cells)[0]).toBeCloseTo(3.875, 5);
    expect(decodeSmartEqCells(cells)).toHaveLength(48);

    const cycles = Uint8Array.from([0x61, 0x02, 0, 4, 0x88, 0x28, 0, 4, 0x93, 0xe0]);
    expect(decodeSmartEq2102(cycles)).toEqual({ left: 297_000, max: 300_000 });
  });

  it('applies the OVMS temperature shift and drops impossible values', () => {
    const payload = new Uint8Array(62);
    payload.set([0x61, 0x04]);
    const v = new DataView(payload.buffer);
    for (let w = 3; w < 30; w += 1) v.setInt16(2 + 2 * w, 20 * 64);
    expect(decodeSmartEq2104(payload)).toHaveLength(27);
    expect(decodeSmartEq2104(payload)[0]).toBe(20);
    v.setUint16(4, 0x8000); // flag: words carry +40 °C
    for (let w = 3; w < 30; w += 1) v.setInt16(2 + 2 * w, (20 + 40) * 64);
    expect(decodeSmartEq2104(payload)[0]).toBe(20);
  });

  it('decodes Mercedes EQA / EQB replies recorded by OBDb', () => {
    expect(decodeMercedesEq(0x6050, bytes('62605022AC')).socBmsPct).toBeCloseTo(88.76, 5);
    expect(decodeMercedesEq(0x6075, bytes('6260753564')).packVoltageV).toBeCloseTo(341.7, 5);
    expect(decodeMercedesEq(0x2526, bytes('622526006E')).tempInletC).toBeCloseTo(13.75, 5);
  });

  it('maps VINs to the new profiles', () => {
    expect(profileForVin('WVWZZZE1ZMP012345')).toBe('vw-ev');
    expect(profileForVin('TMBJC7NY5MF012345')).toBe('vw-ev');
    expect(profileForVin('WME4530421K123456')).toBe('smart');
    expect(profileForVin('W1N2437011J012345')).toBe('mercedes-eq');
    // Other Mercedes models are not claimed.
    expect(profileForVin('W1K2050421F012345')).toBeNull();
  });
});

describe('full scans', () => {
  it('reads a simulated ID.3 (MEB, 29-bit) and rates it from the energy content', async () => {
    const { report, state } = await scan(simulatedMeb());
    expect(state.phase).toBe('done');
    expect(report.meta.profileId).toBe('vw-ev');
    expect(report.vehicle.make).toBe('Volkswagen');
    expect(report.vehicle.odometerKm).toBe(38_412);
    expect(report.battery.socBmsPct).toBeCloseTo(61.6, 5);
    expect(report.battery.packVoltageV).toBe(371.5); // 0.25 V steps
    expect(report.battery.packCurrentA).toBeCloseTo(12.34, 5);
    expect(report.battery.nominalFullKwh).toBeCloseTo(72, 5);
    expect(report.battery.energyRemainingKwh).toBeCloseTo(44, 5);
    expect(report.cellVoltages).toHaveLength(96);
    expect(report.moduleTempsC).toHaveLength(16);
    expect(report.battery.tempInletC).toBe(13);
    expect(report.counters.chargedKwh).toBeCloseTo(22_500, 0);
    // 96 cells, 72 kWh, model year 2021: the 77 kWh pack.
    expect(report.vehicle.nominalCapacityKwh).toBe(77);
    expect(ScanReportSchema.safeParse(report).success).toBe(true);

    const health = assess(report);
    expect(health.sohSource).toBe('capacity');
    expect(health.sohPct).toBeCloseTo((72 / 77) * 100, 3);
    expect(health.cells?.minNo).toBe(42);
  }, 30_000);

  it('reads a simulated smart EQ fortwo', async () => {
    const { report, state } = await scan(simulatedSmartEq());
    expect(state.phase).toBe('done');
    expect(report.meta.profileId).toBe('smart');
    expect(report.vehicle.model).toBe('EQ fortwo / forfour (453)');
    expect(report.battery.sohPct).toBe(93.5);
    expect(report.battery.capacityAh).toBeCloseTo(50.2, 5);
    expect(report.battery.socBmsPct).toBeCloseTo(76.4, 1); // 1/16 % steps
    expect(report.battery.socDisplayPct).toBe(78);
    expect(report.battery.packCurrentA).toBeCloseTo(-3.5, 5);
    expect(report.counters.batteryOdometerKm).toBe(41_230);
    expect(report.cellVoltages).toHaveLength(96);
    expect(report.moduleTempsC).toHaveLength(27);
    expect(report.notes.some((n) => n.includes('297,000 of 300,000'))).toBe(true);
    expect(ScanReportSchema.safeParse(report).success).toBe(true);

    const health = assess(report);
    expect(health.sohSource).toBe('bms');
    expect(health.cells?.minNo).toBe(64);
  }, 30_000);
});
