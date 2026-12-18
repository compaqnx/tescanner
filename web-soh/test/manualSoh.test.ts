import { describe, expect, it } from 'vitest';
import {
  MANUAL_MEDIA_MAX_FILE_BYTES,
  ManualEstimateInputSchema,
  estimateManualBatterySoh,
} from '../src/shared/manualSoh';
import { buildApp } from '../src/server/app';
import { loadConfig } from '../src/server/config';

const SECRET = 'm'.repeat(40);
const PASSWORD = 'manual-soh-admin-pass-1';
const sameOrigin = { 'sec-fetch-site': 'same-origin', 'content-type': 'application/json' };
const cookieOf = (res: { headers: Record<string, unknown> }) => String(res.headers['set-cookie']).split(';')[0]!;

const SAMPLE_PNG_DATA_URL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';

const SAMPLE_PDF_DATA_URL =
  `data:application/pdf;base64,${Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF\n').toString('base64')}`;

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

describe('manual estimate server API, admin toggle, media limits, and SEO route', () => {
  it('exposes manualEstimateEnabled, enforces admin toggle, and computes authoritative estimates with media', async () => {
    const app = await buildApp(
      loadConfig({ NODE_ENV: 'test', SESSION_SECRET: SECRET, ADMIN_PASSWORD: PASSWORD, PUBLIC_URL: 'https://soh.example.com' }),
      { logger: false },
    );

    // 1. Default session exposes manualEstimateEnabled: true
    const initSession = await app.inject({ method: 'GET', url: '/api/session' });
    expect(initSession.statusCode).toBe(200);
    expect(initSession.json()).toMatchObject({ manualEstimateEnabled: true });

    // 2. Valid estimate with up to 3 media files per session succeeds
    const validRes = await app.inject({
      method: 'POST',
      url: '/api/manual-estimate',
      headers: sameOrigin,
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
        ],
      },
    });
    expect(validRes.statusCode).toBe(200);
    const body = validRes.json() as { result: ReturnType<typeof estimateManualBatterySoh> };
    expect(body.result.estimatedSohPct).toBeGreaterThan(80);
    expect(body.result.chargingSummary.attachedMediaCount).toBe(3);

    // 3. SEO sitemap and llms.txt include /estimate when enabled
    const sitemapOn = await app.inject({ method: 'GET', url: '/sitemap.xml' });
    expect(sitemapOn.body).toContain('https://soh.example.com/estimate');
    const robots = await app.inject({ method: 'GET', url: '/robots.txt' });
    expect(robots.body).toContain('Allow: /estimate');

    // 4. Admin login & toggle OFF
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
      headers: sameOrigin,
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

  it('rejects >3 media files per session, oversized decoded payloads, and unsafe MIME types', async () => {
    const app = await buildApp(loadConfig({ NODE_ENV: 'test' }), { logger: false });

    // >3 media files on one session
    const tooManyMedia = await app.inject({
      method: 'POST',
      url: '/api/manual-estimate',
      headers: sameOrigin,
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
      headers: sameOrigin,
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
