import { describe, expect, it } from 'vitest';
import { applyTeslaSignals } from '../src/client/vehicles/tesla';
import {
  AI_REPORT_MODEL,
  buildCompactDiagnosticDigest,
  createReportAiAnalyzer,
  isPredefinedHealthyPackEligible,
} from '../src/server/ai/reportAnalysis';
import { buildApp } from '../src/server/app';
import { loadConfig } from '../src/server/config';
import { assess } from '../src/shared/health';
import { emptyReport, type ScanReport } from '../src/shared/report';

const SECRET = 'a'.repeat(40);
const ADMIN_PASS = 'ai-analysis-admin-pass-1';
const USER_PASS = 'driver-account-pass-1';
const sameOrigin = { 'sec-fetch-site': 'same-origin', 'content-type': 'application/json' };
const cookieOf = (res: { headers: Record<string, unknown> }) => String(res.headers['set-cookie']).split(';')[0]!;

function makeTeslaObdReport(opts: {
  usableKwh?: number;
  transport?: 'ble' | 'serial' | 'simulator';
  vin?: string;
  locale?: 'en' | 'ro';
  cellSpreadV?: number;
  dtc?: boolean;
} = {}): ScanReport {
  const report = emptyReport(opts.locale ?? 'en', 'tesla-sx', opts.transport ?? 'ble');
  const usable = opts.usableKwh ?? 63.3;
  const values = new Map<string, number>([
    ['SX_nominalFullPackEnergy', usable],
    ['SX_packCurrent', -38.3],
  ]);
  for (let i = 0; i < 84; i += 1) {
    const v = i === 37 && opts.cellSpreadV ? 3.835 - opts.cellSpreadV : 3.815;
    values.set(`Brick${i}`, v);
  }
  for (let i = 1; i <= 28; i += 1) values.set(`SX_moduleTemp${i}`, 11.5);
  applyTeslaSignals('tesla-sx', values, report);
  report.vehicle.nominalCapacityKwh = 75;
  report.vehicle.nominalCapacitySource = 'user';
  report.vehicle.vin = opts.vin ?? '5YJSA1E26HF123456';
  report.vehicle.odometerKm = 82_000;
  report.counters.chargedKwh = 66_836;
  report.counters.acChargedKwh = 50_029;
  report.counters.dcChargedKwh = 6_913;
  if (opts.dtc) {
    report.dtcs.push({ code: 'P0AA6', status: 'confirmed', ecu: 'BMS' });
  }
  return report;
}

describe('AI report analysis token optimization & 99-100% predefined engine', () => {
  it('compacts ScanReport digest without VIN or raw cell/temp arrays', () => {
    const report = makeTeslaObdReport({ usableKwh: 63.3, vin: '5YJSA1E26HF999999' });
    const rawSize = JSON.stringify(report).length;
    const digest = buildCompactDiagnosticDigest(report, assess(report));
    const digestJson = JSON.stringify(digest);

    expect(digestJson).not.toContain('5YJSA1E26HF999999');
    expect(digestJson).not.toContain(report.meta.scanId ?? 'never');
    expect(digest.cells?.n).toBe(84);
    expect(digest.use?.dcSharePct).toBeCloseTo(12.1, 1);
    expect(digestJson.length).toBeLessThan(rawSize * 0.45);
  });

  it('serves healthy 99-100% SOH packs via pre-defined verdict with 0 AI calls', async () => {
    let aiCalls = 0;
    const analyzer = createReportAiAnalyzer({
      generate: async () => {
        aiCalls += 1;
        return {
          headline: 'Should not run',
          summary: 'Should not be invoked for healthy 99-100% pack',
          strengths: ['N/A'],
          watchouts: ['N/A'],
          recommendations: ['N/A'],
          resaleNote: 'N/A',
        };
      },
    });

    const healthy99 = makeTeslaObdReport({ usableKwh: 74.4 }); // 99.2% SOH
    expect(isPredefinedHealthyPackEligible(healthy99)).toBe(true);

    const enResult = await analyzer.analyze(healthy99, 'en');
    expect(enResult.source).toBe('predefined');
    expect(enResult.model).toBeNull();
    expect(enResult.zeroApiTokens).toBe(true);
    expect(enResult.headline).toContain('99.2%');
    expect(aiCalls).toBe(0);

    const roResult = await analyzer.analyze(healthy99, 'ro');
    expect(roResult.source).toBe('predefined');
    expect(roResult.locale).toBe('ro');
    expect(roResult.headline).toContain('pachet HV');
    expect(aiCalls).toBe(0);

    // 99%+ pack WITH a confirmed DTC still escalates to AI
    const faulted99 = makeTeslaObdReport({ usableKwh: 74.4, dtc: true });
    expect(isPredefinedHealthyPackEligible(faulted99)).toBe(false);
    const faultRes = await analyzer.analyze(faulted99, 'en');
    expect(faultRes.source).toBe('gemini');
    expect(faultRes.model).toBe(AI_REPORT_MODEL);
    expect(aiCalls).toBe(1);
  });

  it('caches Gemini results by compact telemetry digest + locale', async () => {
    let aiCalls = 0;
    const analyzer = createReportAiAnalyzer({
      generate: async ({ locale, digestJson }) => {
        aiCalls += 1;
        expect(digestJson).not.toContain('5YJSA1E26HF123456');
        return {
          headline: locale === 'ro' ? 'Stare bună (84.4%)' : 'Healthy ageing (84.4%)',
          summary: locale === 'ro' ? 'Capacitate normală pentru ~759 cicluri.' : 'Normal degradation across ~759 cycles.',
          strengths: ['Balanced cells'],
          watchouts: ['Moderate cycle count'],
          recommendations: ['Keep AC daily charging'],
          resaleNote: 'Strong documented history.',
        };
      },
    });

    const report = makeTeslaObdReport({ usableKwh: 63.3 }); // 84.4% SOH
    const first = await analyzer.analyze(report, 'en');
    expect(first.source).toBe('gemini');
    expect(first.zeroApiTokens).toBe(false);
    expect(aiCalls).toBe(1);

    // Second call (even with different scanId/VIN) hits compact digest cache
    const repeat = makeTeslaObdReport({ usableKwh: 63.3, vin: '5YJSA1E26HF000001' });
    const second = await analyzer.analyze(repeat, 'en');
    expect(second.source).toBe('cache');
    expect(second.zeroApiTokens).toBe(true);
    expect(aiCalls).toBe(1);

    // Different locale produces fresh call
    const roCall = await analyzer.analyze(repeat, 'ro');
    expect(roCall.source).toBe('gemini');
    expect(roCall.locale).toBe('ro');
    expect(aiCalls).toBe(2);
  });
});

describe('AI report analysis HTTP API, premium gating, demo exclusion, and admin toggle', () => {
  it('enforces visitor/premium gating, blocks demo/simulator scans, and honors admin on/off toggle', async () => {
    let aiCalls = 0;
    const analyzer = createReportAiAnalyzer({
      generate: async () => {
        aiCalls += 1;
        return {
          headline: 'Good pack balance (84.4% SOH)',
          summary: 'Normal ageing with tight cell delta and low DC fast-charge ratio.',
          strengths: ['30 mV max cell spread', 'Low 12.1% DC share'],
          watchouts: ['Monitor cell #37 spread annually'],
          recommendations: ['Prefer 20–80% AC daily charging'],
          resaleNote: 'Good resale confidence with clean DTCs.',
        };
      },
    });

    const app = await buildApp(
      loadConfig({ NODE_ENV: 'test', SESSION_SECRET: SECRET, ADMIN_PASSWORD: ADMIN_PASS }),
      { logger: false, aiAnalyzer: analyzer },
    );

    // 1. Session exposes aiAnalysisEnabled: true by default
    const sess1 = await app.inject({ method: 'GET', url: '/api/session' });
    expect(sess1.statusCode).toBe(200);
    expect(sess1.json()).toMatchObject({ aiAnalysisEnabled: true, tier: 'visitor' });

    const realScan = makeTeslaObdReport({ usableKwh: 63.3 });
    const demoScan = makeTeslaObdReport({ usableKwh: 63.3, transport: 'simulator' });
    const healthyScan = makeTeslaObdReport({ usableKwh: 74.5 });

    // 2. Unauthenticated visitor blocked (Premium gating)
    const visitorRes = await app.inject({
      method: 'POST',
      url: '/api/report/ai-analysis',
      headers: sameOrigin,
      payload: realScan,
    });
    expect(visitorRes.statusCode).toBe(403);
    expect(visitorRes.json()).toMatchObject({ error: 'account required', tier: 'visitor' });
    expect(aiCalls).toBe(0);

    // 3. Sign up user (Premium-eligible account)
    const signup = await app.inject({
      method: 'POST',
      url: '/api/account',
      headers: sameOrigin,
      payload: { email: 'premium@example.com', password: USER_PASS, name: 'Elena' },
    });
    expect(signup.statusCode).toBe(200);
    const userHeaders = { ...sameOrigin, cookie: cookieOf(signup) };

    // 4. Demo / simulator scan strictly rejected even for signed-in user
    const demoRes = await app.inject({
      method: 'POST',
      url: '/api/report/ai-analysis',
      headers: userHeaders,
      payload: demoScan,
    });
    expect(demoRes.statusCode).toBe(400);
    expect(demoRes.json()).toMatchObject({ error: 'demo_not_supported' });
    expect(aiCalls).toBe(0);

    // 5. Healthy 99-100% real OBD scan gets pre-defined verdict with 0 AI calls
    const predefinedRes = await app.inject({
      method: 'POST',
      url: '/api/report/ai-analysis',
      headers: userHeaders,
      payload: healthyScan,
    });
    expect(predefinedRes.statusCode).toBe(200);
    expect(predefinedRes.json().analysis).toMatchObject({
      source: 'predefined',
      model: null,
      zeroApiTokens: true,
    });
    expect(aiCalls).toBe(0);

    // 6. <99% real OBD scan triggers Gemini analyzer once, then caches
    const aiRes = await app.inject({
      method: 'POST',
      url: '/api/report/ai-analysis',
      headers: userHeaders,
      payload: realScan,
    });
    expect(aiRes.statusCode).toBe(200);
    expect(aiRes.json().analysis).toMatchObject({
      source: 'gemini',
      model: 'gemini-3.5-flash-lite',
      zeroApiTokens: false,
    });
    expect(aiCalls).toBe(1);

    // 7. Admin disables AI report analysis
    const adminLogin = await app.inject({
      method: 'POST',
      url: '/api/admin/session',
      headers: sameOrigin,
      payload: { password: ADMIN_PASS },
    });
    expect(adminLogin.statusCode).toBe(200);
    const adminHeaders = { ...sameOrigin, cookie: cookieOf(adminLogin) };

    const disableRes = await app.inject({
      method: 'PUT',
      url: '/api/admin/settings',
      headers: adminHeaders,
      payload: { aiAnalysisEnabled: false },
    });
    expect(disableRes.statusCode).toBe(200);
    expect(disableRes.json()).toMatchObject({ aiAnalysisEnabled: false });

    const sess2 = await app.inject({ method: 'GET', url: '/api/session' });
    expect(sess2.json()).toMatchObject({ aiAnalysisEnabled: false });

    const blockedRes = await app.inject({
      method: 'POST',
      url: '/api/report/ai-analysis',
      headers: userHeaders,
      payload: realScan,
    });
    expect(blockedRes.statusCode).toBe(403);
    expect(blockedRes.json()).toMatchObject({ error: 'ai_analysis_disabled' });

    // 8. Admin re-enables AI report analysis
    const enableRes = await app.inject({
      method: 'PUT',
      url: '/api/admin/settings',
      headers: adminHeaders,
      payload: { aiAnalysisEnabled: true },
    });
    expect(enableRes.statusCode).toBe(200);
    expect((await app.inject({ method: 'GET', url: '/api/session' })).json()).toMatchObject({ aiAnalysisEnabled: true });

    await app.close();
  });

  it('returns explicit 503 ai_not_configured instead of fake fallback when GEMINI_API_KEY is missing', async () => {
    const prevKey = process.env.GEMINI_API_KEY;
    delete process.env.GEMINI_API_KEY;
    try {
      const app = await buildApp(
        loadConfig({ NODE_ENV: 'test', SESSION_SECRET: SECRET, ADMIN_PASSWORD: ADMIN_PASS }),
        { logger: false },
      );
      const signup = await app.inject({
        method: 'POST',
        url: '/api/account',
        headers: sameOrigin,
        payload: { email: 'nokey@example.com', password: USER_PASS },
      });
      const userHeaders = { ...sameOrigin, cookie: cookieOf(signup) };

      const res = await app.inject({
        method: 'POST',
        url: '/api/report/ai-analysis',
        headers: userHeaders,
        payload: makeTeslaObdReport({ usableKwh: 63.3 }),
      });
      expect(res.statusCode).toBe(503);
      expect(res.json()).toMatchObject({ error: 'ai_not_configured' });

      await app.close();
    } finally {
      if (prevKey !== undefined) process.env.GEMINI_API_KEY = prevKey;
    }
  });
});
