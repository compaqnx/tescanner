import { describe, expect, it } from 'vitest';
import { decode0105 } from '../src/client/vehicles/hyundaiKia';
import { ze1PackClass } from '../src/client/vehicles/nissanLeaf';
import { applyTeslaSignals } from '../src/client/vehicles/tesla';
import { assess } from '../src/shared/health';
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
  it('reads the best-cell deterioration with the SOH and rejects fill values', () => {
    const payload = new Uint8Array(40);
    payload.set([0x62, 0x01, 0x05]);
    payload[28] = 0x03; // 0x03A2 = 930 → 93.0 %
    payload[29] = 0xa2;
    payload[31] = 0x03; // 0x0384 = 900 → 90.0 %
    payload[32] = 0x84;
    expect(decode0105(payload).battery).toMatchObject({ sohPct: 93, deteriorationMaxPct: 93, deteriorationMinPct: 90 });
    payload[28] = 0;
    payload[29] = 0x05;
    expect(decode0105(payload).battery.sohPct).toBeUndefined();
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
