import { describe, expect, it } from 'vitest';
import { assess } from '../src/shared/health';
import { getProfileInfo } from '../src/shared/profiles';
import { ScanReportSchema } from '../src/shared/report';
import { SIMULATED_CARS, simulatedKona, simulatedLeaf } from '../src/client/obd/simulator/cars';
import { SimulatedElm327 } from '../src/client/obd/simulator/simulatedElm';
import { ScanSession } from '../src/client/session/scanSession';

async function scan(car: ReturnType<typeof simulatedKona>, profile: 'auto' | 'hyundai-kia' | 'nissan-leaf' = 'auto') {
  const session = new ScanSession(new SimulatedElm327(car, 0), { locale: 'en', profile });
  const report = await session.run();
  return { report, state: session.getState() };
}

describe('full scan against the simulator', () => {
  it('auto-detects and reads a Hyundai Kona', async () => {
    const { report, state } = await scan(simulatedKona());
    if (state.phase !== 'done') console.log(state.log.map((l) => l.text).join('\n'));
    expect(state.phase).toBe('done');
    expect(report.meta.profileId).toBe('hyundai-kia');
    expect(report.vehicle.vin).toBe('KMHK581GFLU000123');
    expect(report.vehicle.make).toBe('Hyundai');
    // From the instrument cluster (22B002): the car does not answer OBD PID A6.
    expect(report.vehicle.odometerKm).toBe(48213);
    expect(report.battery.sohPct).toBeCloseTo(91.3, 5);
    expect(report.battery.socBmsPct).toBe(72.5);
    expect(report.battery.socDisplayPct).toBe(70);
    expect(report.battery.packVoltageV).toBeCloseTo(368.4, 5);
    expect(report.battery.packCurrentA).toBeCloseTo(1.5, 5);
    expect(report.battery.isolationKohm).toBe(1000);
    expect(report.battery.auxBatteryV).toBeCloseTo(12.6, 5);
    expect(report.counters.chargedKwh).toBeCloseTo(14872.4, 5);
    expect(report.counters.operatingHours).toBeCloseTo(867.6, 1);
    expect(report.cellVoltages).toHaveLength(98);
    expect(report.cellVoltages[36]).toBeCloseTo(3.82, 5);
    // Not inferred from the cell count (98 cells: Kona/Niro 39 or 64 kWh); the BMS SOH is used.
    expect(report.vehicle.nominalCapacityKwh).toBeUndefined();
    // 0105 holds the most deteriorated cell's number, not a percentage.
    expect(report.battery.deteriorationMaxPct).toBeUndefined();
    expect(report.battery.deteriorationMaxCellNo).toBe(37);
    expect(report.moduleTempsC).toEqual([18, 19, 17, 18]);
    expect(ScanReportSchema.safeParse(report).success).toBe(true);

    const health = assess(report);
    expect(health.sohSource).toBe('bms');
    // 91 % SOH would be excellent, but the simulated weak cell #37 lowers it one level.
    expect(health.verdict).toBe('good');
    expect(health.verdictReason).toBe('verdict.reason.uneven');
    expect(health.cells?.minNo).toBe(37);
    // No original size known: no cycle count until the operator picks one.
    expect(health.equivalentCycles).toBeNull();
    report.vehicle.nominalCapacityKwh = 64;
    expect(assess(report).equivalentCycles).toBeGreaterThan(200);
  });

  it('reads a Nissan Leaf ZE1 with counts, cells and broadcast current', async () => {
    const { report, state } = await scan(simulatedLeaf());
    if (state.phase !== 'done') console.log(state.log.map((l) => l.text).join('\n'));
    expect(state.phase).toBe('done');
    expect(report.meta.profileId).toBe('nissan-leaf');
    expect(report.battery.sohPct).toBeCloseTo(87.6, 5);
    expect(report.battery.hxPct).toBeCloseTo(88.5, 1);
    expect(report.battery.capacityAh).toBeCloseTo(101.2, 5);
    expect(report.battery.socBmsPct).toBeCloseTo(62.5, 5);
    expect(report.battery.packCurrentA).toBeCloseTo(0.5, 5);
    expect(report.battery.packVoltageV).toBeCloseTo(369.5, 5);
    expect(report.counters.dcChargeCount).toBe(42);
    expect(report.counters.acChargeCount).toBe(315);
    expect(report.cellVoltages).toHaveLength(96);
    expect(report.moduleTempsC.map((t) => Math.round(t))).toEqual([21, 21, 20, 21]);
    expect(report.vehicle.nominalCapacityKwh).toBe(40);
    expect(report.dtcs).toEqual([{ code: 'U1000', status: 'pending' }]);
    expect(ScanReportSchema.safeParse(report).success).toBe(true);
    expect(assess(report).verdict).toBe('good');
  });

  it('publishes complete snapshots to the UI, with unique steps', async () => {
    const { state } = await scan(simulatedKona());
    // The UI renders state.report (a snapshot), not the object run() returns.
    expect(state.report.battery.sohPct).toBeCloseTo(91.3, 5);
    expect(state.report.counters.chargedKwh).toBeCloseTo(14872.4, 5);
    expect(state.report.cellVoltages).toHaveLength(98);
    const ids = state.steps.map((s) => s.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(state.steps.every((s) => s.status === 'done')).toBe(true);
  });

  it('honours an explicitly chosen profile', async () => {
    const { report, state } = await scan(simulatedKona(), 'hyundai-kia');
    expect(state.phase).toBe('done');
    expect(report.meta.profileId).toBe('hyundai-kia');
    expect(report.cellVoltages).toHaveLength(98);
  });

  it('completes demo scans cleanly for every SIMULATED_CARS entry using its mapped profile', async () => {
    for (const car of Object.values(SIMULATED_CARS)) {
      const session = new ScanSession(new SimulatedElm327(car.create(), 0), { locale: 'en', profile: car.profile });
      const report = await session.run();
      const state = session.getState();
      expect(state.phase, `${car.label} failed: ${state.error ?? ''}`).toBe('done');
      expect(report.meta.profileId).toBe(car.profile);
      // Each demo car shows what its profile covers.
      const coverage = getProfileInfo(car.profile)?.coverage ?? [];
      if (coverage.includes('cells')) expect(report.cellVoltages.length, car.label).toBeGreaterThanOrEqual(72);
      const health = assess(report);
      if (coverage.includes('soh')) expect(health.sohPct, car.label).not.toBeNull();
      expect(ScanReportSchema.safeParse(report).success).toBe(true);
    }
  });
});
