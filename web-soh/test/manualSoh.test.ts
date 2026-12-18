import { describe, expect, it } from 'vitest';
import { applyTeslaSignals } from '../src/client/vehicles/tesla';
import {
  MANUAL_MEDIA_MAX_FILE_BYTES,
  ManualEstimateInputSchema,
  estimateManualBatterySoh,
} from '../src/shared/manualSoh';
import { emptyReport, type ScanReport } from '../src/shared/report';
import { buildApp } from '../src/server/app';
import { loadConfig } from '../src/server/config';

const SECRET = 'm'.repeat(40);
const PASSWORD = 'manual-soh-admin-pass-1';
const USER_PASSWORD = 'user-account-pass-123';
const sameOrigin = { 'sec-fetch-site': 'same-origin', 'content-type': 'application/json' };
const cookieOf = (res: { headers: Record<string, unknown> }) => String(res.headers['set-cookie']).split(';')[0]!;

const SAMPLE_PNG_DATA_URL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';

const SAMPLE_PDF_DATA_URL =
  `data:application/pdf;base64,${Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF\n').toString('base64')}`;

async function signUpUser(app: Awaited<ReturnType<typeof buildApp>>, email: string) {
  const res = await app.inject({
    method: 'POST',
    url: '/api/account',
    headers: sameOrigin,
    payload: { email, password: USER_PASSWORD, name: 'Driver' },
  });
  expect(res.statusCode).toBe(200);
  return { ...sameOrigin, cookie: cookieOf(res) };
}

function makeTeslaScan(vin: string, usableKwh = 63.4): ScanReport {
  const report = emptyReport('en', 'tesla-sx', 'ble');
  const values = new Map<string, number>([
    ['SX_nominalFullPackEnergy', usableKwh],
    ['SX_packCurrent', 0.4],
  ]);
  for (let i = 0; i < 84; i += 1) values.set(`Brick${i}`, 3.65);
  for (let i = 1; i <= 28; i += 1) values.set(`SX_moduleTemp${i}`, 11);
  applyTeslaSignals('tesla-sx', values, report);
  report.vehicle.vin = vin;
  report.vehicle.odometerKm = 62_000;
  return report;
}

describe('manual battery SOH estimation engine', () => {
  it('computes net energy, losses, and accurate SOH for AC wallbox gross meter vs car net energy', () => {
    // Original 64.0 kWh pack degraded to ~90% -> 57.6 kWh usable.
    // 20% -> 80% = 60% SOC = 34.56 kWh net in battery.
    // Wallbox gross meter at ~91.6% efficiency -> ~37.73 kWh gross.
    const grossResult = estimateManualBatterySoh({
      vehicle: {
        profileId: 'hyundai-kia',
        originalUsableKwh: 64,
        chemistry: 'nmc',
        ambientTempC: 20,
      } as never,
      sessions: [
        {
          id: 's1',
          label: 'Home wallbox',
          chargerType: 'ac_wallbox',
          energySource: 'charger_meter',
          startSocPct: 20,
          endSocPct: 80,
          energyKwh: 37.73,
          ambientTempC: 20,
          powerKw: 11,
        },
      ],
    });

    expect(grossResult.estimatedSohPct).toBeGreaterThan(87.5);
    expect(grossResult.estimatedSohPct).toBeLessThan(92.5);
    expect(grossResult.chargingSummary.avgEfficiencyPct).toBeCloseTo(91.6, 0);
    expect(grossResult.chargingSummary.totalEstimatedLossKwh).toBeGreaterThan(2.5);
    expect(grossResult.verdict).toBe('excellent');
    expect(grossResult.warnings).toContain('single_session_only');

    // Car net energy reading (34.56 kWh / 0.99 internal correction ~ 34.91 kWh net).
    const carNetResult = estimateManualBatterySoh({
      vehicle: { profileId: 'hyundai-kia', originalUsableKwh: 64, chemistry: 'nmc' },
      sessions: [
        {
          id: 's2',
          chargerType: 'ac_wallbox',
          energySource: 'car_net',
          startSocPct: 20,
          endSocPct: 80,
          energyKwh: 34.91,
          ambientTempC: 20,
        },
      ],
    });
    expect(carNetResult.estimatedSohPct).toBeCloseTo(90, 0);
  });

  it('applies cold-weather loss adjustment and flags DC-fast-only and cold sessions', () => {
    const res = estimateManualBatterySoh({
      vehicle: { profileId: 'byd', originalUsableKwh: 60.5, chemistry: 'lfp' },
      sessions: [
        {
          id: 'dc1',
          chargerType: 'dc_fast',
          energySource: 'charger_meter',
          startSocPct: 15,
          endSocPct: 85,
          energyKwh: 43,
          ambientTempC: -2,
          powerKw: 120,
        },
      ],
    });

    expect(res.warnings).toContain('cold_weather_loss_variance');
    expect(res.warnings).toContain('all_sessions_dc_fast');
    expect(res.chargingSummary.dcSessions).toBe(1);
    expect(res.chargingSummary.dcSharePct).toBe(100);
    // Cold LFP charging loss lowers effective efficiency below 90%.
    expect(res.chargingSummary.avgEfficiencyPct!).toBeLessThan(90);
  });

  it('rejects <5% SOC deltas, prioritizes wider spans, and damps MAD outliers across >=3 sessions', () => {
    const res = estimateManualBatterySoh({
      vehicle: { profileId: 'vw-ev', originalUsableKwh: 77, chemistry: 'nmc' },
      sessions: [
        {
          id: 'tiny',
          chargerType: 'ac_wallbox',
          energySource: 'car_net',
          startSocPct: 50,
          endSocPct: 53,
          energyKwh: 2.1,
        },
        {
          id: 'narrow',
          chargerType: 'ac_portable',
          energySource: 'charger_meter',
          startSocPct: 40,
          endSocPct: 50,
          energyKwh: 8.2,
          ambientTempC: 18,
        },
        {
          id: 'wide1',
          chargerType: 'ac_wallbox',
          energySource: 'car_net',
          startSocPct: 12,
          endSocPct: 88,
          energyKwh: 52.8,
          ambientTempC: 20,
        },
        {
          id: 'wide2',
          chargerType: 'ac_wallbox',
          energySource: 'charger_meter',
          startSocPct: 15,
          endSocPct: 85,
          energyKwh: 53.0,
          ambientTempC: 21,
          powerKw: 11,
        },
        {
          id: 'outlier',
          chargerType: 'ac_wallbox',
          energySource: 'car_net',
          startSocPct: 20,
          endSocPct: 70,
          energyKwh: 22.0, // implies ~57% SOH while wide1/wide2 are ~90%
          ambientTempC: 20,
        },
      ],
    });

    const tiny = res.sessionResults.find((s) => s.id === 'tiny')!;
    const wide1 = res.sessionResults.find((s) => s.id === 'wide1')!;
    const narrow = res.sessionResults.find((s) => s.id === 'narrow')!;
    const outlier = res.sessionResults.find((s) => s.id === 'outlier')!;

    expect(tiny.valid).toBe(false);
    expect(tiny.invalidReason).toBe('min_soc_delta');
    expect(wide1.normalizedSharePct).toBeGreaterThan(narrow.normalizedSharePct);
    expect(outlier.isOutlier).toBe(true);
    expect(res.chargingSummary.outlierCount).toBe(1);
    expect(res.warnings).toContain('small_soc_delta_noise');
    // Damped outlier keeps final SOH close to the true ~90% cluster rather than dragged down.
    expect(res.estimatedSohPct!).toBeGreaterThan(85);
  });

  it('fuses corroboration signals, detects signal divergence, computes benchmark, and warns on >103.5%', () => {
    const diverged = estimateManualBatterySoh({
      vehicle: {
        profileId: 'hyundai-kia',
        originalUsableKwh: 64,
        chemistry: 'nmc',
        vehicleAgeYears: 4,
        odometerKm: 80_000,
        originalRatedRangeKm: 484,
      },
      sessions: [
        {
          id: 'c1',
          chargerType: 'ac_wallbox',
          energySource: 'car_net',
          startSocPct: 10,
          endSocPct: 90,
          energyKwh: 47.0,
          ambientTempC: 20,
        },
      ],
      corroboration: {
        bmsDisplayedUsableKwh: 58.2,
        tripDistanceKm: 220,
        tripConsumptionKwhPer100km: 16.5,
        tripSocUsedPct: 60,
        fullChargeRangeKm: 330, // ~68.2% vs ~91% -> triggers divergence warning
      },
    });

    expect(diverged.signalsBreakdown.map((s) => s.id)).toEqual(['charging', 'bms_menu', 'trip', 'range']);
    expect(diverged.warnings).toContain('signal_divergence');
    expect(diverged.benchmark).not.toBeNull();
    expect(diverged.benchmark!.estimatedLifetimeCycles).toBeGreaterThan(150);
    expect(diverged.benchmark!.annualFadeRatePct).toBeGreaterThan(0);
    expect(diverged.benchmark!.estimatedYearsToWarrantyFloor).toBeGreaterThan(5);

    const wrongTrim = estimateManualBatterySoh({
      vehicle: { originalUsableKwh: 50, chemistry: 'nmc' },
      sessions: [
        {
          id: 'big',
          chargerType: 'ac_wallbox',
          energySource: 'car_net',
          startSocPct: 10,
          endSocPct: 90,
          energyKwh: 48, // implies ~118.8% capacity -> wrong original trim
        },
      ],
    });
    expect(wrongTrim.rawEstimatedSohPct!).toBeGreaterThan(103.5);
    expect(wrongTrim.estimatedSohPct).toBe(100);
    expect(wrongTrim.warnings).toContain('implausible_high_capacity_check_trim');
  });
});

describe('manual estimate auth gating, account storage, unified history, and admin toggle', () => {
  it('allows single-session guest preview without media, blocks guest multi-session/media, and enforces admin toggle', async () => {
    const app = await buildApp(
      loadConfig({ NODE_ENV: 'test', SESSION_SECRET: SECRET, ADMIN_PASSWORD: PASSWORD, PUBLIC_URL: 'https://soh.example.com' }),
      { logger: false },
    );

    // 1. Default session exposes manualEstimateEnabled: true
    const initSession = await app.inject({ method: 'GET', url: '/api/session' });
    expect(initSession.statusCode).toBe(200);
    expect(initSession.json()).toMatchObject({ manualEstimateEnabled: true });

    // 2. Guest single-session without media succeeds (200)
    const guestSingle = await app.inject({
      method: 'POST',
      url: '/api/manual-estimate',
      headers: sameOrigin,
      payload: {
        vehicle: { profileId: 'hyundai-kia', originalUsableKwh: 64, chemistry: 'nmc' },
        sessions: [
          {
            id: 's1',
            chargerType: 'ac_wallbox',
            energySource: 'charger_meter',
            startSocPct: 20,
            endSocPct: 80,
            energyKwh: 38.0,
          },
        ],
      },
    });
    expect(guestSingle.statusCode).toBe(200);

    // 3. Guest multi-session is rejected with 401
    const guestMulti = await app.inject({
      method: 'POST',
      url: '/api/manual-estimate',
      headers: sameOrigin,
      payload: {
        vehicle: { profileId: 'hyundai-kia', originalUsableKwh: 64, chemistry: 'nmc' },
        sessions: [
          { id: 's1', chargerType: 'ac_wallbox', energySource: 'car_net', startSocPct: 20, endSocPct: 80, energyKwh: 35 },
          { id: 's2', chargerType: 'ac_wallbox', energySource: 'car_net', startSocPct: 25, endSocPct: 75, energyKwh: 29 },
        ],
      },
    });
    expect(guestMulti.statusCode).toBe(401);
    expect(guestMulti.json()).toMatchObject({ error: 'account required' });

    // 4. Guest single-session WITH media is rejected with 401
    const guestMedia = await app.inject({
      method: 'POST',
      url: '/api/manual-estimate',
      headers: sameOrigin,
      payload: {
        vehicle: { profileId: 'hyundai-kia', originalUsableKwh: 64, chemistry: 'nmc' },
        sessions: [
          {
            id: 's1',
            chargerType: 'ac_wallbox',
            energySource: 'car_net',
            startSocPct: 20,
            endSocPct: 80,
            energyKwh: 35,
            media: [{ id: 'm1', name: 'dash.png', mimeType: 'image/png', sizeBytes: 95, dataUrl: SAMPLE_PNG_DATA_URL }],
          },
        ],
      },
    });
    expect(guestMedia.statusCode).toBe(401);
    expect(guestMedia.json()).toMatchObject({ error: 'account required' });

    // 5. Signed-in user can run multi-session + up to 3 media files per session
    const userHeaders = await signUpUser(app, 'multi-media@example.com');
    const validAuthRes = await app.inject({
      method: 'POST',
      url: '/api/manual-estimate',
      headers: userHeaders,
      payload: {
        vehicle: {
          profileId: 'hyundai-kia',
          originalUsableKwh: 64,
          chemistry: 'nmc',
          vehicleAgeYears: 3,
          odometerKm: 55_000,
        },
        sessions: [
          {
            id: 's1',
            label: 'Home 11kW',
            chargerType: 'ac_wallbox',
            energySource: 'charger_meter',
            startSocPct: 18,
            endSocPct: 82,
            energyKwh: 41.2,
            ambientTempC: 19,
            powerKw: 11,
            media: [
              { id: 'm1', name: 'receipt.pdf', mimeType: 'application/pdf', sizeBytes: 120, dataUrl: SAMPLE_PDF_DATA_URL },
              { id: 'm2', name: 'dash.png', mimeType: 'image/png', sizeBytes: 95, dataUrl: SAMPLE_PNG_DATA_URL },
              { id: 'm3', name: 'meter.png', mimeType: 'image/png', sizeBytes: 95, dataUrl: SAMPLE_PNG_DATA_URL },
            ],
          },
          {
            id: 's2',
            label: 'Weekend AC',
            chargerType: 'ac_wallbox',
            energySource: 'car_net',
            startSocPct: 20,
            endSocPct: 80,
            energyKwh: 35.1,
          },
        ],
      },
    });
    expect(validAuthRes.statusCode).toBe(200);
    const body = validAuthRes.json() as { result: ReturnType<typeof estimateManualBatterySoh> };
    expect(body.result.estimatedSohPct).toBeGreaterThan(80);
    expect(body.result.chargingSummary.attachedMediaCount).toBe(3);

    // 6. SEO sitemap and robots.txt include /estimate when enabled
    const sitemapOn = await app.inject({ method: 'GET', url: '/sitemap.xml' });
    expect(sitemapOn.body).toContain('https://soh.example.com/estimate');
    const robots = await app.inject({ method: 'GET', url: '/robots.txt' });
    expect(robots.body).toContain('Allow: /estimate');

    // 7. Admin login & toggle OFF
    const login = await app.inject({
      method: 'POST',
      url: '/api/admin/session',
      headers: sameOrigin,
      payload: { password: PASSWORD },
    });
    expect(login.statusCode).toBe(200);
    const adminHeaders = { ...sameOrigin, cookie: cookieOf(login) };

    const turnOff = await app.inject({
      method: 'PUT',
      url: '/api/admin/settings',
      headers: adminHeaders,
      payload: { manualEstimateEnabled: false },
    });
    expect(turnOff.statusCode).toBe(200);

    const disabledSession = await app.inject({ method: 'GET', url: '/api/session' });
    expect(disabledSession.json()).toMatchObject({ manualEstimateEnabled: false });

    const blockedEstimate = await app.inject({
      method: 'POST',
      url: '/api/manual-estimate',
      headers: userHeaders,
      payload: {
        vehicle: { originalUsableKwh: 64 },
        sessions: [
          {
            id: 's1',
            chargerType: 'ac_wallbox',
            energySource: 'car_net',
            startSocPct: 20,
            endSocPct: 80,
            energyKwh: 35,
          },
        ],
      },
    });
    expect(blockedEstimate.statusCode).toBe(403);

    const blockedAccountSave = await app.inject({
      method: 'POST',
      url: '/api/account/manual-estimates',
      headers: userHeaders,
      payload: {
        vehicle: { originalUsableKwh: 64 },
        sessions: [
          {
            id: 's1',
            chargerType: 'ac_wallbox',
            energySource: 'car_net',
            startSocPct: 20,
            endSocPct: 80,
            energyKwh: 35,
          },
        ],
      },
    });
    expect(blockedAccountSave.statusCode).toBe(403);

    const sitemapOff = await app.inject({ method: 'GET', url: '/sitemap.xml' });
    expect(sitemapOff.body).not.toContain('https://soh.example.com/estimate');

    // Toggle back ON cleanly
    const turnOn = await app.inject({
      method: 'PUT',
      url: '/api/admin/settings',
      headers: adminHeaders,
      payload: { manualEstimateEnabled: true },
    });
    expect(turnOn.statusCode).toBe(200);
    expect((await app.inject({ method: 'GET', url: '/api/session' })).json()).toMatchObject({ manualEstimateEnabled: true });

    await app.close();
  });

  it('persists manual measurements in user account, merges OBD + Manual history, isolates users, and keeps Passports OBD-only', async () => {
    const app = await buildApp(
      loadConfig({ NODE_ENV: 'test', SESSION_SECRET: SECRET, ADMIN_PASSWORD: PASSWORD, PUBLIC_URL: 'https://soh.example.com' }),
      { logger: false },
    );

    const userA = await signUpUser(app, 'owner-a@example.com');
    const userB = await signUpUser(app, 'owner-b@example.com');
    const vin = '5YJSA1E26HF123456';

    // Save an OBD scan for userA
    const obdReport = makeTeslaScan(vin, 63.4);
    const saveObd = await app.inject({ method: 'POST', url: '/api/scans', headers: userA, payload: obdReport });
    expect(saveObd.statusCode).toBe(200);

    // Save a manual measurement linked to the same VIN
    const saveLinkedManual = await app.inject({
      method: 'POST',
      url: '/api/account/manual-estimates',
      headers: userA,
      payload: {
        vehicle: {
          profileId: 'tesla-sx',
          customName: 'Tesla Model S 75',
          vin,
          originalUsableKwh: 75,
          chemistry: 'nca',
          odometerKm: 63_200,
        },
        sessions: [
          {
            id: 'ms1',
            chargerType: 'ac_wallbox',
            energySource: 'charger_meter',
            startSocPct: 15,
            endSocPct: 85,
            energyKwh: 48.2,
            media: [{ id: 'f1', name: 'wallbox.png', mimeType: 'image/png', sizeBytes: 95, dataUrl: SAMPLE_PNG_DATA_URL }],
          },
          {
            id: 'ms2',
            chargerType: 'ac_wallbox',
            energySource: 'car_net',
            startSocPct: 20,
            endSocPct: 80,
            energyKwh: 38.5,
          },
        ],
      },
    });
    expect(saveLinkedManual.statusCode).toBe(201);
    const savedLinked = saveLinkedManual.json() as { estimate: { id: string; sessionCount: number; mediaCount: number } };
    expect(savedLinked.estimate.sessionCount).toBe(2);
    expect(savedLinked.estimate.mediaCount).toBe(1);

    // Save a second manual-only vehicle (no OBD scan)
    const saveManualOnly = await app.inject({
      method: 'POST',
      url: '/api/account/manual-estimates',
      headers: userA,
      payload: {
        vehicle: {
          profileId: 'vw-ev',
          customName: 'Cupra Born 58',
          originalUsableKwh: 58,
          chemistry: 'nmc',
          odometerKm: 24_000,
        },
        sessions: [
          { id: 'c1', chargerType: 'ac_wallbox', energySource: 'car_net', startSocPct: 18, endSocPct: 82, energyKwh: 35.2 },
        ],
      },
    });
    expect(saveManualOnly.statusCode).toBe(201);
    const manualOnlyId = (saveManualOnly.json() as { estimate: { id: string } }).estimate.id;

    // Update the manual-only measurement with a 2nd session
    const updateManualOnly = await app.inject({
      method: 'PUT',
      url: `/api/account/manual-estimates/${manualOnlyId}`,
      headers: userA,
      payload: {
        vehicle: {
          profileId: 'vw-ev',
          customName: 'Cupra Born 58',
          originalUsableKwh: 58,
          chemistry: 'nmc',
          odometerKm: 24_500,
        },
        sessions: [
          { id: 'c1', chargerType: 'ac_wallbox', energySource: 'car_net', startSocPct: 18, endSocPct: 82, energyKwh: 35.2 },
          { id: 'c2', chargerType: 'ac_wallbox', energySource: 'car_net', startSocPct: 22, endSocPct: 78, energyKwh: 30.8 },
        ],
      },
    });
    expect(updateManualOnly.statusCode).toBe(200);
    expect((updateManualOnly.json() as { estimate: { sessionCount: number } }).estimate.sessionCount).toBe(2);

    // Cross-user isolation: userB gets 404 on userA's saved manual estimate
    expect((await app.inject({ method: 'GET', url: `/api/account/manual-estimates/${manualOnlyId}`, headers: userB })).statusCode).toBe(404);
    expect(
      (
        await app.inject({
          method: 'PUT',
          url: `/api/account/manual-estimates/${manualOnlyId}`,
          headers: userB,
          payload: {
            vehicle: { originalUsableKwh: 58 },
            sessions: [{ id: 'x', chargerType: 'ac_wallbox', energySource: 'car_net', startSocPct: 20, endSocPct: 80, energyKwh: 32 }],
          },
        })
      ).statusCode,
    ).toBe(404);
    expect((await app.inject({ method: 'DELETE', url: `/api/account/manual-estimates/${manualOnlyId}`, headers: { 'sec-fetch-site': 'same-origin', cookie: userB.cookie } })).statusCode).toBe(404);

    // GET /api/account/cars enriches OBD car with metadata + linked manual summary, AND exposes manualVehicles
    const carsRes = await app.inject({ method: 'GET', url: '/api/account/cars', headers: userA });
    expect(carsRes.statusCode).toBe(200);
    const carsBody = carsRes.json() as {
      items: Array<{ vin: string; profileId: string; odometerKm: number; manualCount: number; latestReportId: string; latestManualSoh: number }>;
      manualVehicles: Array<{ vehicleLabel: string; manualCount: number; latestManualId: string }>;
    };
    expect(carsBody.items).toHaveLength(1);
    expect(carsBody.items[0]).toMatchObject({
      vin,
      profileId: 'tesla-sx',
      odometerKm: 62_000,
      manualCount: 1,
    });
    expect(carsBody.items[0]!.latestManualSoh).toBeGreaterThan(70);
    expect(carsBody.manualVehicles).toHaveLength(1);
    expect(carsBody.manualVehicles[0]).toMatchObject({
      vehicleLabel: 'Cupra Born 58',
      manualCount: 1,
      latestManualId: manualOnlyId,
    });

    // Combined car history returns both OBD and manual points
    const combinedHistory = await app.inject({
      method: 'GET',
      url: `/api/account/cars/${carsBody.items[0]!.latestReportId}/history`,
      headers: userA,
    });
    expect(combinedHistory.statusCode).toBe(200);
    const combinedPts = (combinedHistory.json() as { points: Array<{ sourceKind: string }> }).points;
    expect(combinedPts).toHaveLength(2);
    expect(combinedPts.map((p) => p.sourceKind).sort()).toEqual(['manual', 'obd']);

    // Manual-only car history via manual:<id> works cleanly
    const manualOnlyHist = await app.inject({
      method: 'GET',
      url: `/api/account/cars/manual:${manualOnlyId}/history`,
      headers: userA,
    });
    expect(manualOnlyHist.statusCode).toBe(200);
    expect((manualOnlyHist.json() as { points: Array<{ sourceKind: string }> }).points[0]!.sourceKind).toBe('manual');

    // Public Buyer Passport remains 100% OBD-only (reportCount = 1, not 2)
    const passportRes = await app.inject({
      method: 'POST',
      url: '/api/account/passports',
      headers: userA,
      payload: { reportId: carsBody.items[0]!.latestReportId, showVin: true, showCells: true },
    });
    expect(passportRes.statusCode).toBe(200);
    expect(passportRes.json()).toMatchObject({ reportCount: 1 });

    // Owner deletes manual estimate cleanly
    expect((await app.inject({ method: 'DELETE', url: `/api/account/manual-estimates/${manualOnlyId}`, headers: { 'sec-fetch-site': 'same-origin', cookie: userA.cookie } })).statusCode).toBe(204);
    expect((await app.inject({ method: 'GET', url: `/api/account/manual-estimates/${manualOnlyId}`, headers: userA })).statusCode).toBe(404);

    await app.close();
  });

  it('rejects >3 media files per session, oversized decoded payloads, and unsafe MIME types', async () => {
    const app = await buildApp(loadConfig({ NODE_ENV: 'test', SESSION_SECRET: SECRET }), { logger: false });
    const userHeaders = await signUpUser(app, 'media-limits@example.com');

    // >3 media files on one session
    const tooManyMedia = await app.inject({
      method: 'POST',
      url: '/api/manual-estimate',
      headers: userHeaders,
      payload: {
        vehicle: { originalUsableKwh: 64 },
        sessions: [
          {
            id: 's1',
            chargerType: 'ac_wallbox',
            energySource: 'car_net',
            startSocPct: 20,
            endSocPct: 80,
            energyKwh: 35,
            media: [
              { id: '1', name: 'a.png', mimeType: 'image/png', sizeBytes: 95, dataUrl: SAMPLE_PNG_DATA_URL },
              { id: '2', name: 'b.png', mimeType: 'image/png', sizeBytes: 95, dataUrl: SAMPLE_PNG_DATA_URL },
              { id: '3', name: 'c.png', mimeType: 'image/png', sizeBytes: 95, dataUrl: SAMPLE_PNG_DATA_URL },
              { id: '4', name: 'd.png', mimeType: 'image/png', sizeBytes: 95, dataUrl: SAMPLE_PNG_DATA_URL },
            ],
          },
        ],
      },
    });
    expect(tooManyMedia.statusCode).toBe(400);

    // Unsafe MIME type (e.g. image/svg+xml)
    const svgDataUrl = `data:image/svg+xml;base64,${Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>').toString('base64')}`;
    const badMime = await app.inject({
      method: 'POST',
      url: '/api/manual-estimate',
      headers: userHeaders,
      payload: {
        vehicle: { originalUsableKwh: 64 },
        sessions: [
          {
            id: 's1',
            chargerType: 'ac_wallbox',
            energySource: 'car_net',
            startSocPct: 20,
            endSocPct: 80,
            energyKwh: 35,
            media: [{ id: '1', name: 'xss.svg', mimeType: 'image/png', sizeBytes: 60, dataUrl: svgDataUrl }],
          },
        ],
      },
    });
    expect(badMime.statusCode).toBe(400);

    // Oversized decoded base64 exceeding MANUAL_MEDIA_MAX_FILE_BYTES (1.5 MB)
    const oversizedPayload = Buffer.alloc(MANUAL_MEDIA_MAX_FILE_BYTES + 1024, 0x41).toString('base64');
    const parsed = ManualEstimateInputSchema.safeParse({
      vehicle: { originalUsableKwh: 64 },
      sessions: [
        {
          id: 's1',
          chargerType: 'ac_wallbox',
          energySource: 'car_net',
          startSocPct: 20,
          endSocPct: 80,
          energyKwh: 35,
          media: [
            {
              id: '1',
              name: 'huge.png',
              mimeType: 'image/png',
              sizeBytes: 1000, // deliberately spoofed smaller sizeBytes
              dataUrl: `data:image/png;base64,${oversizedPayload}`,
            },
          ],
        },
      ],
    });
    expect(parsed.success).toBe(false);

    await app.close();
  });
});
