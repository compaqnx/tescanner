import { describe, expect, it } from 'vitest';
import {
  simulatedByd,
  simulatedEcmp,
  simulatedFiat500e,
  simulatedMachE,
  simulatedMg4,
  simulatedSpring,
} from '../src/client/obd/simulator/cars';
import { SimulatedElm327, type SimCar } from '../src/client/obd/simulator/simulatedElm';
import { ScanSession } from '../src/client/session/scanSession';
import { decodeByd } from '../src/client/vehicles/byd';
import { decodeFiat, decodeFiatA029 } from '../src/client/vehicles/fiat';
import { decodeFord } from '../src/client/vehicles/ford';
import { decodeMg } from '../src/client/vehicles/mg';
import { decodeObdPercent, decodeRenaultCell, decodeRenaultLbc, renaultCellDid } from '../src/client/vehicles/renault';
import { decodeEcmp } from '../src/client/vehicles/stellantis';
import { mebReferenceKwh } from '../src/client/vehicles/vw';
import { assess } from '../src/shared/health';
import { PROFILES, profileForVin, type ProfileId } from '../src/shared/profiles';
import { ScanReportSchema } from '../src/shared/report';
import { DRIVERS } from '../src/client/vehicles/registry';

const bytes = (hex: string) => Uint8Array.from(hex.match(/.{2}/g)!, (pair) => Number.parseInt(pair, 16));

async function scan(car: SimCar, profile: ProfileId | 'auto' = 'auto') {
  const session = new ScanSession(new SimulatedElm327(car, 0), { locale: 'en', profile });
  const report = await session.run();
  const state = session.getState();
  if (state.phase !== 'done') console.log(state.log.map((l) => l.text).join('\n'));
  return { report, state };
}

describe('decoders built from OBDb signal sets', () => {
  it('Renault / Dacia LBC: SOH, voltage, energy, cells (0x9040 / 0x9060 / 0x9080 skipped)', () => {
    expect(decodeRenaultLbc(0x9003, bytes('6290032476')).battery.sohPct).toBeCloseTo(93.34, 5);
    expect(decodeRenaultLbc(0x9005, bytes('6290050E10')).battery.packVoltageV).toBeCloseTo(360, 5);
    expect(decodeRenaultLbc(0x91c8, bytes('6291C8009C40')).battery.energyRemainingKwh).toBeCloseTo(40, 5);
    expect(decodeRenaultLbc(0x9013, bytes('6290130390')).battery.tempMinC).toBeCloseTo(17, 5);
    expect(decodeRenaultCell(bytes('6290210F00'))).toBeCloseTo(3.75, 5);
    expect(renaultCellDid(1)).toBe(0x9021);
    expect(renaultCellDid(31)).toBe(0x903f);
    expect(renaultCellDid(32)).toBe(0x9041);
    expect(renaultCellDid(62)).toBe(0x905f);
    expect(renaultCellDid(63)).toBe(0x9061);
    expect(renaultCellDid(96)).toBe(0x9083);
    // Fill values are not readings.
    expect(decodeRenaultLbc(0x9003, bytes('629003FFFF')).battery.sohPct).toBeUndefined();
  });

  it('Stellantis e-CMP: SOH sits one byte after the DID echo', () => {
    expect(decodeEcmp(0xd860, bytes('62D8600105E8')).sohPct).toBeCloseTo(94.5, 5);
    expect(decodeEcmp(0xd815, bytes('62D8151613')).packVoltageV).toBeCloseTo(353.1875, 4);
    expect(decodeEcmp(0xd86f, bytes('62D86F0E80')).cellVoltageMinV).toBeCloseTo(3.712, 5);
    expect(decodeEcmp(0xd810, bytes('62D810C800')).socBmsPct).toBeCloseTo(100, 5);
  });

  it('MG: SOH, SOC, voltage, temperatures', () => {
    expect(decodeMg(0xb061, bytes('62B06125A2')).sohPct).toBeCloseTo(96.34, 5);
    expect(decodeMg(0xb046, bytes('62B0460248')).socBmsPct).toBeCloseTo(58.4, 5);
    expect(decodeMg(0xb042, bytes('62B042061E')).packVoltageV).toBeCloseTo(391.5, 5);
    expect(decodeMg(0xb056, bytes('62B0567A')).tempMaxC).toBeCloseTo(21, 5);
  });

  it('Ford BECM: SOH in half percent, temperatures offset by 50', () => {
    expect(decodeFord(0x490c, bytes('62490CC2')).sohPct).toBe(97);
    expect(decodeFord(0x480d, bytes('62480D8FEA')).packVoltageV).toBeCloseTo(368.42, 5);
    expect(decodeFord(0x4848, bytes('6248486C98')).energyRemainingKwh).toBeCloseTo(55.6, 5);
    const temps = decodeFord(0x4808, bytes('624808484735'));
    expect(temps.tempMaxC).toBe(22);
    expect(temps.tempMinC).toBe(21);
  });

  it('FIAT 500e: SOH cross-checked against present / nominal capacity', () => {
    const ok = decodeFiatA029(bytes('62A029F3320004B004740000'));
    expect(ok.sohPct).toBeCloseTo(95, 1);
    expect(ok.nominalAh).toBe(120);
    expect(ok.capacityAh).toBe(114);
    expect(ok.inconsistent).toBe(false);
    // SOH 95 % but capacity 90 of 120 Ah (75 %): the values disagree.
    expect(decodeFiatA029(bytes('62A029F3320004B003840000')).inconsistent).toBe(true);
    const cells = decodeFiat(0xa009, bytes('62A0090C4D0EDD0ECE00008018801500'));
    expect(cells.cellVoltageMaxV).toBeCloseTo(3.805, 5);
    expect(cells.cellVoltageMinNo).toBe(77);
    expect(cells.tempMaxC).toBe(24);
  });

  it('BYD: little-endian values', () => {
    expect(decodeByd(0x0008, bytes('6200088E01')).battery.packVoltageV).toBe(398);
    expect(decodeByd(0x002b, bytes('62002BE50C')).battery.cellVoltageMinV).toBeCloseTo(3.301, 5);
    expect(decodeByd(0x002a, bytes('62002A27')).battery.cellVoltageMinNo).toBe(40);
    expect(decodeByd(0x000f, bytes('62000FA86100')).counters.chargedAh).toBe(25_000);
  });
});

describe('MEB reference energy', () => {
  it('infers the Skoda pack in every model year, other makes only up to 2023', () => {
    // Skoda Enyaq 85 (2025): 96 cells, 74 kWh max energy → 77 kWh.
    expect(mebReferenceKwh(96, 74, 2025, 'TMB')).toBe(77);
    expect(mebReferenceKwh(108, 56, 2025, 'TMB')).toBe(59);
    expect(mebReferenceKwh(108, 56, 2022, 'TMB')).toBe(58);
    // A small 96-cell pack (Enyaq 50, 52 kWh) is never guessed.
    expect(mebReferenceKwh(96, 50, 2025, 'TMB')).toBeUndefined();
    // VW 2024+: 77 or 79 kWh, left to the operator.
    expect(mebReferenceKwh(96, 74, 2024, 'WVW')).toBeUndefined();
    expect(mebReferenceKwh(96, 74, 2021, 'WVW')).toBe(77);
  });
});

describe('profiles and registry', () => {
  it('every profile has a driver and VIN prefixes map to the new profiles', () => {
    for (const profile of PROFILES) expect(DRIVERS[profile.id]?.id).toBe(profile.id);
    expect(profileForVin('VF1AG000X64123456')).toBe('renault-ev');
    expect(profileForVin('UU1DBG004NU123456')).toBe('renault-ev');
    expect(profileForVin('VR3UHZKXZMT123456')).toBe('stellantis-ecmp');
    expect(profileForVin('VXKUKZKXZMW123456')).toBe('stellantis-ecmp');
    expect(profileForVin('LSJW74C96PZ123456')).toBe('mg-ev');
    expect(profileForVin('3FMTK3SU1MMA12345')).toBe('ford-ev');
    expect(profileForVin('LGXCE4CB6P0123456')).toBe('byd');
    // Other Ford models are not claimed.
    expect(profileForVin('WF0XXXGCDX1234567')).toBeNull();
  });
});

describe('full scans of the new profiles', () => {
  it('Dacia Spring (29-bit LBC): BMS SOH, 72 cells, counters', async () => {
    const { report, state } = await scan(simulatedSpring());
    expect(state.phase).toBe('done');
    expect(report.meta.profileId).toBe('renault-ev');
    expect(report.vehicle.make).toBe('Dacia');
    expect(report.vehicle.model).toBe('Spring');
    expect(report.battery.sohPct).toBeCloseTo(94.12, 5);
    expect(report.battery.socBmsPct).toBeCloseTo(63.5, 5);
    expect(report.battery.socDisplayPct).toBe(65);
    expect(report.battery.packVoltageV).toBeCloseTo(270.4, 5);
    expect(report.battery.energyRemainingKwh).toBeCloseTo(16.2, 5);
    expect(report.battery.tempMaxC).toBeCloseTo(19.5, 5);
    expect(report.cellVoltages).toHaveLength(72);
    expect(report.battery.cellCountExpected).toBeUndefined();
    expect(report.counters.chargedKwh).toBeCloseTo(12_345.678, 3);
    expect(report.vehicle.nominalCapacityKwh).toBe(26.8);
    expect(report.meta.experimental).toBe(true);
    expect(ScanReportSchema.safeParse(report).success).toBe(true);
    const health = assess(report);
    expect(health.sohSource).toBe('bms');
    expect(health.sohPct).toBeCloseTo(94.12, 3);
    expect(health.cells?.minNo).toBe(21);
  }, 30_000);

  it('Dacia Spring with a silent battery controller (real 2023 car): SOH from 29-bit OBD 0x5B / 0xB2', async () => {
    const { report, state } = await scan(simulatedSpring({ lbc: false }));
    expect(state.phase).toBe('done');
    expect(report.vehicle.model).toBe('Spring');
    expect(report.battery.sohPct).toBeCloseTo(94.1, 5);
    expect(report.battery.socDisplayPct).toBeCloseTo(63.5, 5);
    expect(report.cellVoltages.filter((v) => v > 0)).toHaveLength(0);
    expect(report.vehicle.nominalCapacityKwh).toBe(26.8);
    expect(report.notes.join(' ')).toMatch(/standard OBD readings/);
    expect(state.log.map((l) => l.text).join('\n')).toMatch(/LBC 1003/);
    const health = assess(report);
    expect(health.sohSource).toBe('bms');
    expect(health.sohPct).toBeCloseTo(94.1, 3);
  }, 30_000);

  it('decodes the standard OBD percentage PIDs (A × 100 / 255)', () => {
    expect(decodeObdPercent(bytes('41B2F0'), 0xb2)).toBeCloseTo(94.1, 5);
    expect(decodeObdPercent(bytes('415BFF'), 0x5b)).toBe(100);
    expect(decodeObdPercent(bytes('415BFF'), 0xb2)).toBeUndefined();
  });

  it('Peugeot e-208', async () => {
    const { report, state } = await scan(simulatedEcmp());
    expect(state.phase).toBe('done');
    expect(report.meta.profileId).toBe('stellantis-ecmp');
    expect(report.vehicle.make).toBe('Peugeot');
    expect(report.battery.sohPct).toBeCloseTo(94.5, 5);
    expect(report.battery.socBmsPct).toBeCloseTo(71.2, 2);
    expect(report.battery.cellVoltageMaxV).toBeCloseTo(3.741, 5);
    expect(ScanReportSchema.safeParse(report).success).toBe(true);
    expect(assess(report).sohPct).toBeCloseTo(94.5, 3);
  }, 30_000);

  it('MG4', async () => {
    const { report, state } = await scan(simulatedMg4());
    expect(state.phase).toBe('done');
    expect(report.meta.profileId).toBe('mg-ev');
    expect(report.battery.sohPct).toBeCloseTo(96.3, 5);
    expect(report.battery.tempInletC).toBeCloseTo(19.5, 5);
    expect(report.battery.cellVoltageMinV).toBeCloseTo(3.897, 5);
    expect(ScanReportSchema.safeParse(report).success).toBe(true);
    expect(assess(report).verdict).not.toBe('unknown');
  }, 30_000);

  it('Ford Mustang Mach-E', async () => {
    const { report, state } = await scan(simulatedMachE());
    expect(state.phase).toBe('done');
    expect(report.meta.profileId).toBe('ford-ev');
    expect(report.vehicle.model).toBe('Mustang Mach-E');
    expect(report.battery.sohPct).toBe(97);
    expect(report.battery.capacityAh).toBeCloseTo(233.4, 5);
    expect(report.battery.socDisplayPct).toBe(66);
    expect(ScanReportSchema.safeParse(report).success).toBe(true);
  }, 30_000);

  it('FIAT 500e (picked by hand) uses SOH only when it matches the capacity', async () => {
    const good = await scan(simulatedFiat500e(95), 'fiat-500e');
    expect(good.state.phase).toBe('done');
    expect(good.report.battery.sohPct).toBeCloseTo(95, 1);
    expect(good.report.battery.capacityAh).toBe(114);
    expect(good.report.battery.socBmsPct).toBeCloseTo(70.2, 1);
    expect(good.report.battery.packVoltageV).toBeCloseTo(355.6, 5);
    expect(ScanReportSchema.safeParse(good.report).success).toBe(true);

    const bad = await scan(simulatedFiat500e(80), 'fiat-500e');
    expect(bad.report.battery.sohPct).toBeUndefined();
    expect(bad.report.notes.some((n) => n.includes('does not match'))).toBe(true);
  }, 30_000);

  it('BYD Atto 3: live values, no rating', async () => {
    const { report, state } = await scan(simulatedByd());
    expect(state.phase).toBe('done');
    expect(report.meta.profileId).toBe('byd');
    expect(report.battery.socBmsPct).toBe(81);
    expect(report.battery.packVoltageV).toBe(398);
    expect(report.battery.cellVoltageMaxNo).toBe(6);
    expect(report.counters.dischargedKwh).toBe(8400);
    expect(report.battery.sohPct).toBeUndefined();
    expect(ScanReportSchema.safeParse(report).success).toBe(true);
    expect(assess(report).verdict).toBe('unknown');
  }, 30_000);
});
