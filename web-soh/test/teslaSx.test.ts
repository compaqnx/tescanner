import { describe, expect, it } from 'vitest';
import { applyTeslaSignals, sxReferenceCapacity, sxSeriesCount } from '../src/client/vehicles/tesla';
import { assess } from '../src/shared/health';
import { applyOperatorInput } from '../src/shared/operator';
import { buildSections } from '../src/shared/presentation';
import { emptyReport, ScanReportSchema } from '../src/shared/report';
import { checkVin, teslaModelFromVin, vinCheckDigitOk, vinModelYear } from '../src/shared/vin';

/** Values close to the Model S scan of Dec 2026: 83 of 84 bricks, 28 module sensors, not charging. */
function sxScan(): Map<string, number> {
  const values = new Map<string, number>([
    ['SX_nominalFullPackEnergy', 63.4],
    ['SX_nominalEnergyRemaining', 26.5],
    ['SX_energyBuffer', 6.0],
    ['SX_socBms', 41.8],
    ['SX_socUi', 35.7],
    ['SX_packVoltage', 306.6],
    ['SX_packCurrent', 0.4],
    ['SX_brickVoltageMax', 3.66],
    ['SX_brickVoltageMin', 3.64],
    ['SX_moduleTempMax', 10],
    ['SX_moduleTempMin', 8],
    ['SX_totalCharge', 66776],
    ['SX_totalDischarge', 63561],
    ['SX_acChargeTotal', 49977],
  ]);
  for (let i = 0; i < 84; i += 1) values.set(`Brick${i}`, i === 50 ? 4.997 : 3.65 + (i % 7) * 0.001);
  for (let i = 1; i <= 28; i += 1) values.set(`SX_moduleTemp${i}`, 8.5 + (i % 3) * 0.5);
  return values;
}

function sxReport() {
  const report = emptyReport('en', 'tesla-sx', 'ble');
  applyTeslaSignals('tesla-sx', sxScan(), report);
  return report;
}

describe('Tesla S/X pack layout', () => {
  it('derives the series count from the temperature sensors, else rounds bricks', () => {
    expect(sxSeriesCount(83, 28)).toBe(84);
    expect(sxSeriesCount(96, 32)).toBe(96);
    expect(sxSeriesCount(83, 0)).toBe(84);
    expect(sxSeriesCount(81, 0)).toBeNull();
    expect(sxSeriesCount(0, 0)).toBeNull();
  });

  it('maps only unambiguous layouts to a nameplate capacity', () => {
    expect(sxReferenceCapacity(84, 63.4)).toBe(75);
    expect(sxReferenceCapacity(96, 80)).toBeNull();
    expect(sxReferenceCapacity(96, 95)).toBe(100);
    expect(sxReferenceCapacity(null, 63.4)).toBeNull();
  });

  it('estimates SOH from a pack with one brick not available', () => {
    const report = sxReport();
    expect(ScanReportSchema.safeParse(report).success).toBe(true);
    expect(report.battery.cellCountExpected).toBe(84);
    expect(report.vehicle.nominalCapacityKwh).toBe(75);
    expect(report.vehicle.nominalCapacitySource).toBe('profile');
    expect(report.battery.charging).toBe('idle');
    // Charged must exceed discharged (charging losses).
    expect(report.counters.chargedKwh).toBe(66776);
    expect(report.counters.dischargedKwh).toBe(63561);
    const health = assess(report);
    expect(health.sohPct).toBeCloseTo(84.5, 1);
  });

  it('lists cells read, missing data and the charging state', () => {
    const report = sxReport();
    const sections = buildSections(report, assess(report), 'en');
    const all = [...sections.vehicle, ...sections.battery, ...sections.charging, ...sections.cellStats];
    expect(all.some((row) => row.value.includes('83 / 84'))).toBe(true);
    expect(sections.missing).toEqual(expect.arrayContaining(['field.vin', 'field.dcChargedKwh', 'field.odometer']));
    expect(sections.missing).not.toContain('field.sohPct');
  });

  it('flags charging when current flows into the pack', () => {
    const values = sxScan();
    values.set('SX_packCurrent', -16);
    const report = emptyReport('en', 'tesla-sx', 'ble');
    applyTeslaSignals('tesla-sx', values, report);
    expect(report.battery.charging).toBe('charging');
  });
});

describe('VIN entry', () => {
  // Classic ISO 3779 example with a valid check digit.
  const valid = '1M8GDM9AXKP042788';

  it('validates format and check digit', () => {
    expect(vinCheckDigitOk(valid)).toBe(true);
    expect(checkVin(' 1m8gdm9axkp042788 ')).toEqual({ vin: valid, problem: null });
    expect(checkVin('1M8GDM9A1KP042788').problem).toBe('checkDigit');
    expect(checkVin('12345').problem).toBe('format');
    expect(checkVin('1M8GDM9AXKP04278O').problem).toBe('format');
  });

  it('reads the model year and the Tesla model', () => {
    expect(vinModelYear('5YJSA1E26HF000000')).toBe(2017);
    expect(teslaModelFromVin('5YJSA1E26HF000000')).toBe('Model S');
    expect(teslaModelFromVin('5YJXCAE20HF000000')).toBe('Model X');
    expect(teslaModelFromVin('WBA00000000000000')).toBeUndefined();
  });

  it('marks operator input in the report', () => {
    const report = sxReport();
    const vin = '5YJSA1E26HF000000';
    const done = applyOperatorInput(report, { vin });
    expect(done.vehicle.vin).toBe(vin);
    expect(done.vehicle.vinSource).toBe('user');
    expect(done.vehicle.model).toBe('Model S');
    expect(report.vehicle.vin).toBeUndefined();
    const sections = buildSections(done, assess(done), 'en');
    expect(sections.missing).not.toContain('field.vin');
  });
});

describe('Tesla S/X PDF', () => {
  it('renders with operator VIN, missing list and charging note', async () => {
    const { buildApp } = await import('../src/server/app');
    const { loadConfig } = await import('../src/server/config');
    const { mkdirSync, writeFileSync } = await import('node:fs');
    const app = await buildApp(loadConfig({ NODE_ENV: 'test', ACCOUNTS: 'false' }), { logger: false });
    const values = sxScan();
    values.set('SX_packCurrent', -16);
    const scanned = emptyReport('en', 'tesla-sx', 'ble');
    applyTeslaSignals('tesla-sx', values, scanned);
    const report = applyOperatorInput(scanned, { vin: '5YJSA1E26HF000000' });
    const res = await app.inject({
      method: 'POST',
      url: '/api/report',
      headers: { 'sec-fetch-site': 'same-origin', 'content-type': 'application/json' },
      payload: report,
    });
    expect(res.statusCode).toBe(200);
    mkdirSync('test/output', { recursive: true });
    writeFileSync('test/output/report-tesla-sx-en.pdf', res.rawPayload);

    const scannedRo = emptyReport('ro', 'tesla-sx', 'ble');
    applyTeslaSignals('tesla-sx', values, scannedRo);
    scannedRo.notes.push('Cells read: 83 of 84. No value for #84 (reported as not available by the BMS or not received).');
    const resRo = await app.inject({
      method: 'POST',
      url: '/api/report',
      headers: { 'sec-fetch-site': 'same-origin', 'content-type': 'application/json' },
      payload: scannedRo,
    });
    expect(resRo.statusCode).toBe(200);
    writeFileSync('test/output/report-tesla-sx-ro.pdf', resRo.rawPayload);
    await app.close();
  });
});
