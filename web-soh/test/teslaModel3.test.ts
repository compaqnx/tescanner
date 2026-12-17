import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { decodeCanFrame } from '../src/client/can/decodeCanFrame';
import { parseDbc } from '../src/client/can/parseDbc';
import {
  applyTeslaSignals,
  readEnergyStatus,
  resolveEnergyStatus,
  teslaIsolationKohm,
} from '../src/client/vehicles/tesla';
import { emptyReport } from '../src/shared/report';

const bytes = (hex: string) => Uint8Array.from(hex.split(' ').map((b) => parseInt(b, 16)));
const db = parseDbc(readFileSync(new URL('../src/client/vehicles/dbc/Model3CAN.dbc', import.meta.url), 'utf8'));
const decode = (id: number, hex: string, values: Map<string, number>) => {
  for (const s of decodeCanFrame({ id, data: bytes(hex), timestamp: 0, rawLine: '' }, db)) values.set(s.signalName, s.value);
};

/** Frames from a real 2023 Model 3 (vLinker FS, 17 Dec 2026), parked, HV off. */
const REAL = {
  soc292: '292 D0 D1 66 1D 75 01 00 00',
  status212: '212 19 04 00 40 81 FF 07 62',
  energy352: ['352 03 16 06 F0 05 00 00 00', '352 22 01 F0 05 14 F8 FF 63'],
};
const feed = (line: string, values: Map<string, number>) => {
  const [id, ...rest] = line.split(' ');
  const data = rest.join(' ');
  if (id === '352') readEnergyStatus(bytes(data), values);
  else decode(parseInt(id!, 16), data, values);
};

describe('Tesla Model 3/Y 0x352 energy status', () => {
  it('does not read a multiplexed frame with the legacy layout (was 153.6 kWh remaining)', () => {
    const values = new Map<string, number>();
    feed(REAL.soc292, values);
    for (const line of REAL.energy352) feed(line, values);
    expect(values.get('SOCave292')).toBeCloseTo(46.8, 1);
    expect(resolveEnergyStatus(values)).toBeUndefined();
    const report = emptyReport('en', 'tesla-3y', 'ble');
    applyTeslaSignals('tesla-3y', values, report, 75);
    expect(report.battery.energyRemainingKwh).toBeUndefined();
    expect(report.battery.energyBufferKwh).toBeUndefined();
  });

  it('decodes index 0 / index 1 of the multiplexed layout and checks it against the BMS SoC', () => {
    const values = new Map<string, number>();
    feed(REAL.soc292, values);
    for (const line of REAL.energy352) feed(line, values);
    // index 0: full 72.5 kWh (3625 × 0.02), remaining 34.0 kWh (1700 × 0.02): 46.9 % ≈ SoC 46.8
    readEnergyStatus(bytes('00 00 29 0E A4 06 00 00'), values);
    // index 1: buffer 3.5 kWh (350 × 0.01)
    readEnergyStatus(bytes('01 00 5E 01 00 00 00 00'), values);
    expect(resolveEnergyStatus(values)).toEqual({ layout: 'multiplexed', fullKwh: 72.5, remainingKwh: 34, bufferKwh: 3.5 });
    const report = emptyReport('en', 'tesla-3y', 'ble');
    applyTeslaSignals('tesla-3y', values, report, 75);
    expect(report.battery).toMatchObject({ nominalFullKwh: 72.5, energyRemainingKwh: 34, energyBufferKwh: 3.5 });
  });

  it('rejects multiplexed values that disagree with the BMS SoC', () => {
    const values = new Map<string, number>([['SOCave292', 80]]);
    readEnergyStatus(bytes('00 00 29 0E A4 06 00 00'), values);
    expect(resolveEnergyStatus(values)).toBeUndefined();
  });

  it('still reads the legacy layout of early firmware', () => {
    // full 75.0 (750), remaining 35.0 (350), buffer 3.0 (30)
    const raw = 750n | (350n << 11n) | (30n << 55n);
    const data = new Uint8Array(8);
    for (let i = 0; i < 8; i += 1) data[i] = Number((raw >> BigInt(8 * i)) & 0xffn);
    const values = new Map<string, number>([['SOCave292', 46.7]]);
    readEnergyStatus(data, values);
    expect(resolveEnergyStatus(values)).toEqual({ layout: 'legacy', fullKwh: 75, remainingKwh: 35, bufferKwh: 3 });
  });
});

describe('Tesla Model 3/Y isolation resistance', () => {
  it('treats 0 kΩ with HV down as not measured (was rated as a failed safety check)', () => {
    const values = new Map<string, number>();
    feed(REAL.status212, values);
    expect(values.get('BMS_isolationResistance')).toBe(0);
    expect(values.get('BMS_hvState')).toBe(0);
    expect(teslaIsolationKohm(values)).toBeUndefined();
    const report = emptyReport('en', 'tesla-3y', 'ble');
    applyTeslaSignals('tesla-3y', values, report);
    expect(report.battery.isolationKohm).toBeUndefined();
  });

  it('keeps a measured value with HV up, and drops SNA', () => {
    expect(teslaIsolationKohm(new Map([['BMS_isolationResistance', 2500], ['BMS_hvState', 3]]))).toBe(2500);
    expect(teslaIsolationKohm(new Map([['BMS_isolationResistance', 120], ['BMS_hvState', 6]]))).toBe(120);
    expect(teslaIsolationKohm(new Map([['BMS_isolationResistance', 10230], ['BMS_hvState', 3]]))).toBeUndefined();
  });
});

describe('Tesla Model 3/Y displayed SoC', () => {
  it('uses the screen value (0x33A UI_SOC), not the BMS estimate (real car: screen 40 %, SOCUI292 43.6 %)', () => {
    const values = new Map<string, number>();
    feed(REAL.soc292, values);
    const report = emptyReport('en', 'tesla-3y', 'ble');
    applyTeslaSignals('tesla-3y', values, report);
    expect(report.battery.socDisplayPct).toBeCloseTo(43.6, 1);
    // UI_SOC = 40 at bits 48-54
    decode(0x33a, '00 00 00 00 00 00 28 00', values);
    expect(values.get('UI_SOC')).toBe(40);
    applyTeslaSignals('tesla-3y', values, report);
    expect(report.battery.socDisplayPct).toBe(40);
    expect(report.battery.socBmsPct).toBeCloseTo(46.8, 1);
  });
});
