import { describe, expect, it } from 'vitest';
import { decode0101, decode0105, decodeOdometer } from '../src/client/vehicles/hyundaiKia';
import { findVin } from '../src/client/vehicles/obd2';
import { ze1PackClass } from '../src/client/vehicles/nissanLeaf';
import { applyTeslaSignals } from '../src/client/vehicles/tesla';
import { cellChartSvg } from '../src/server/pdf/charts';
import { assess } from '../src/shared/health';
import { buildSections } from '../src/shared/presentation';
import { emptyReport } from '../src/shared/report';

const report = () => emptyReport('en', 'generic', 'ble');

describe('SOH plausibility', () => {
  it('rejects implausible BMS values and caps readings above 100 %', () => {
    const r = report();
    r.battery.sohPct = 12;
    expect(assess(r)).toMatchObject({ sohPct: null, verdict: 'unknown', verdictReason: 'verdict.reason.implausible' });
    r.battery.sohPct = 102.5;
    expect(assess(r).sohPct).toBe(100);
  });

  it('rejects a capacity ratio that points to a wrong reference', () => {
    const r = report();
    r.battery.nominalFullKwh = 40;
    r.vehicle.nominalCapacityKwh = 100;
    expect(assess(r)).toMatchObject({ sohPct: null, verdictReason: 'verdict.reason.implausible' });
    r.vehicle.nominalCapacityKwh = 75;
    expect(assess(r).sohPct).toBeCloseTo(53.3, 1);
  });

  it('counts cycles from AC + DC when both are known (the total includes regen)', () => {
    const r = report();
    r.vehicle.nominalCapacityKwh = 50;
    Object.assign(r.counters, { chargedKwh: 12000, acChargedKwh: 8000, dcChargedKwh: 2000 });
    expect(assess(r).equivalentCycles).toBe(200);
  });
});

describe('Hyundai / Kia', () => {
  // 220105 bytes from a real Kona 64 kWh scan (13 Dec 2026): SOH 96.2 %,
  // most deteriorated cell #50, "minimum deterioration" 2.0 % at cell #5.
  const kona0105 = () => {
    const payload = new Uint8Array(46);
    payload.set([0x62, 0x01, 0x05]);
    payload.set([0x03, 0xc2], 28); // 962
    payload[30] = 50;
    payload.set([0x00, 0x14], 31); // 20
    payload[33] = 5;
    payload[34] = 101; // 50.5 %
    return payload;
  };

  it('reads the SOH and never turns it into a deterioration spread', () => {
    const battery = decode0105(kona0105()).battery;
    expect(battery).toMatchObject({ sohPct: 96.2, deteriorationMaxCellNo: 50, deteriorationMinPct: 2, deteriorationMinCellNo: 5, socDisplayPct: 50.5 });
    expect(battery.deteriorationMaxPct).toBeUndefined();

    // That report was lowered one level for a "94 % deterioration spread".
    const r = report();
    r.meta.profileId = 'hyundai-kia';
    Object.assign(r.battery, battery);
    r.cellVoltages = new Array(98).fill(3.66);
    const health = assess(r);
    expect(health.factors.find((f) => f.id === 'deterioration')).toBeUndefined();
    expect(health.verdict).toBe('excellent');
    expect(health.verdictReason).toBeNull();
  });

  it('shows a pack whose cells all read the same as balanced, not as 98 "lowest" cells', () => {
    const r = report();
    r.meta.profileId = 'hyundai-kia';
    Object.assign(r.battery, decode0105(kona0105()).battery);
    r.cellVoltages = new Array(98).fill(3.66);
    const health = assess(r);
    expect(health.cells?.uniform).toBe(true);
    expect(health.factors.find((f) => f.id === 'weakest')?.cellNo).toBeUndefined();

    const rows = buildSections(r, health, 'en');
    const value = (key: string) => [...rows.cellStats, ...rows.battery].find((row) => row.key === key)?.value;
    expect(value('field.cellVoltageMinV')).toBe('3.660 V · all cells');
    expect(value('field.cellUniform')).toContain('balanced');
    expect(value('field.mostDeterioratedCell')).toBe('cell #50');
    expect(value('field.deteriorationMaxPct')).toBeUndefined();

    // PDF chart: no red (lowest) or green (highest) bars, and the last two
    // cell numbers no longer print on top of each other.
    const svg = cellChartSvg(r.cellVoltages);
    expect(svg).not.toContain('#dc2626');
    expect(svg).toMatch(/>98</);
    expect(svg).not.toMatch(/>97</);
    // A real spread still marks the lowest cell.
    r.cellVoltages[10] = 3.64;
    expect(cellChartSvg(r.cellVoltages)).toContain('#dc2626');
  });

  it('rejects SOH fill values', () => {
    const payload = kona0105();
    payload.set([0x00, 0x05], 28);
    expect(decode0105(payload).battery.sohPct).toBeUndefined();
  });

  it('treats power limits of 0 kW as not reported (car not in READY)', () => {
    const payload = new Uint8Array(64);
    payload.set([0x62, 0x01, 0x01]);
    expect(decode0101(payload).battery.maxChargePowerKw).toBeUndefined();
    expect(decode0101(payload).battery.maxDischargePowerKw).toBeUndefined();
    payload.set([0x27, 0x10], 8); // 100.00 kW charge
    payload.set([0x00, 0x00], 10);
    expect(decode0101(payload).battery).toMatchObject({ maxChargePowerKw: 100, maxDischargePowerKw: 0 });
  });

  it('finds the odometer where the sources disagree, checking it against the energy used', () => {
    const reply = (at: number, km: number) => {
      const payload = new Uint8Array(16);
      payload.set([0x62, 0xb0, 0x02]);
      payload.set([km >> 16, (km >> 8) & 0xff, km & 0xff], at);
      return payload;
    };
    expect(decodeOdometer(reply(9, 18_250), 2767)).toBe(18_250); // EVNotiPi / OVMS Niro layout
    expect(decodeOdometer(reply(12, 18_250), 2767)).toBe(18_250); // OVMS Kona layout
    // 2767 kWh over 900 km would be 3 kWh/km: not a distance.
    expect(decodeOdometer(reply(9, 900), 2767)).toBeUndefined();
    expect(decodeOdometer(reply(9, 0xffffff))).toBeUndefined();
    expect(decodeOdometer(new Uint8Array([0x62, 0xb0, 0x02]))).toBeUndefined();
  });

  it('finds the VIN inside a VMCU identification reply', () => {
    const text = 'xxTMAJ3815GLJ012345' + '00ABC';
    const payload = Uint8Array.from([0x00, 0xff, ...[...text].map((c) => c.charCodeAt(0))]);
    expect(findVin(payload)).toBe('TMAJ3815GLJ012345');
    expect(findVin(Uint8Array.from([0x41, 0x42]))).toBeUndefined();
  });
});

describe('Nissan Leaf ZE1', () => {
  it('tells a degraded 62 kWh pack from a 40 kWh pack', () => {
    expect(ze1PackClass(139, 79)).toBe('62');
    expect(ze1PackClass(110, 96)).toBe('40');
    expect(ze1PackClass(130)).toBe('62');
    expect(ze1PackClass(118)).toBe('40');
  });
});

describe('Tesla plausibility', () => {
  it('ignores an implausible beginning-of-life energy and lets the operator choose', () => {
    const r = emptyReport('en', 'tesla-3y', 'ble');
    const values = new Map([
      ['BMS_nominalFullPackEnergy', 70],
      ['BattBeginningOfLifeEnergy292', 40],
    ]);
    applyTeslaSignals('tesla-3y', values, r);
    expect(r.vehicle.nominalCapacityKwh).toBeUndefined();
    values.set('BattBeginningOfLifeEnergy292', 77.8);
    applyTeslaSignals('tesla-3y', values, r, 82);
    expect(r.vehicle).toMatchObject({ nominalCapacityKwh: 82, nominalCapacitySource: 'user' });
  });

  it('drops a nominal full pack value that cannot be right', () => {
    const r = emptyReport('en', 'tesla-sx', 'ble');
    applyTeslaSignals('tesla-sx', new Map([['SX_nominalFullPackEnergy', 204.7]]), r);
    expect(r.battery.nominalFullKwh).toBeUndefined();
  });
});
