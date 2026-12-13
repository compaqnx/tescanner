import { writeFileSync, mkdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { simulatedKona, simulatedLeaf } from '../src/client/obd/simulator/cars';
import { SimulatedElm327 } from '../src/client/obd/simulator/simulatedElm';
import { ScanSession } from '../src/client/session/scanSession';
import { buildApp } from '../src/server/app';
import { loadConfig } from '../src/server/config';

const SECRET = 'x'.repeat(40);
const sameOrigin = { 'sec-fetch-site': 'same-origin', 'content-type': 'application/json' };

async function demoReport(car = simulatedKona(), locale: 'en' | 'ro' = 'en') {
  return new ScanSession(new SimulatedElm327(car, 0), { locale, profile: 'auto' }).run();
}

describe('report service', () => {
  it('renders a PDF in open mode, in English and Romanian', async () => {
    const app = await buildApp(loadConfig({ NODE_ENV: 'test', ACCOUNTS: 'false' }), { logger: false });
    mkdirSync('test/output', { recursive: true });
    for (const [car, locale] of [[simulatedKona(), 'en'], [simulatedLeaf(), 'ro']] as const) {
      const report = await demoReport(car, locale);
      const res = await app.inject({ method: 'POST', url: '/api/report', headers: sameOrigin, payload: report });
      expect(res.statusCode).toBe(200);
      expect(res.headers['content-type']).toBe('application/pdf');
      expect(res.headers['cache-control']).toBe('no-store');
      expect(res.rawPayload.subarray(0, 5).toString()).toBe('%PDF-');
      writeFileSync(`test/output/report-${car.id}-${locale}.pdf`, res.rawPayload);
    }
    await app.close();
  });

  it('sets security headers', async () => {
    const app = await buildApp(loadConfig({ NODE_ENV: 'test' }), { logger: false });
    const res = await app.inject({ method: 'GET', url: '/api/health' });
    expect(res.headers['content-security-policy']).toContain("default-src 'self'");
    expect(res.headers['content-security-policy']).toContain("frame-ancestors 'none'");
    expect(res.headers['permissions-policy']).toContain('bluetooth=(self)');
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    await app.close();
  });

  it('rejects invalid and cross-site requests', async () => {
    const app = await buildApp(loadConfig({ NODE_ENV: 'test' }), { logger: false });
    const report = await demoReport();
    const bad = await app.inject({
      method: 'POST',
      url: '/api/report',
      headers: sameOrigin,
      payload: { ...report, vehicle: { vin: 'not-a-vin' }, extra: 1 },
    });
    expect(bad.statusCode).toBe(400);
    const cross = await app.inject({
      method: 'POST',
      url: '/api/report',
      headers: { 'sec-fetch-site': 'cross-site', 'content-type': 'application/json' },
      payload: report,
    });
    expect(cross.statusCode).toBe(403);
    await app.close();
  });

  it('requires an access code when configured', async () => {
    const app = await buildApp(
      loadConfig({ NODE_ENV: 'test', ACCESS_CODES: 'WORKSHOP-2026,other-code-1', SESSION_SECRET: SECRET }),
      { logger: false },
    );
    const report = await demoReport();
    expect((await app.inject({ method: 'POST', url: '/api/report', headers: sameOrigin, payload: report })).statusCode).toBe(401);
    expect(
      (await app.inject({ method: 'POST', url: '/api/session', headers: sameOrigin, payload: { code: 'wrong-code' } })).statusCode,
    ).toBe(401);
    const login = await app.inject({ method: 'POST', url: '/api/session', headers: sameOrigin, payload: { code: 'WORKSHOP-2026' } });
    expect(login.statusCode).toBe(200);
    const setCookie = String(login.headers['set-cookie']);
    expect(setCookie).toContain('HttpOnly');
    expect(setCookie).toContain('SameSite=Strict');
    const cookie = setCookie.split(';')[0];
    const ok = await app.inject({ method: 'POST', url: '/api/report', headers: { ...sameOrigin, cookie }, payload: report });
    expect(ok.statusCode).toBe(200);
    const tampered = cookie.slice(0, -2) + (cookie.endsWith('AA') ? 'BB' : 'AA');
    expect(
      (await app.inject({ method: 'POST', url: '/api/report', headers: { ...sameOrigin, cookie: tampered }, payload: report })).statusCode,
    ).toBe(401);
    await app.close();
  });

  it('refuses weak security configuration', () => {
    expect(() => loadConfig({ ACCESS_CODES: 'WORKSHOP-2026', SESSION_SECRET: 'short' })).toThrow();
    expect(() => loadConfig({ ACCESS_CODES: 'short', SESSION_SECRET: SECRET })).toThrow();
  });
});

describe('static app caching', () => {
  it('revalidates index.html and caches hashed assets forever', async () => {
    const { existsSync, readdirSync } = await import('node:fs');
    if (!existsSync('dist/client/index.html')) return; // needs `npm run build`
    const app = await buildApp(loadConfig({ NODE_ENV: 'test' }), { logger: false });
    const index = await app.inject({ method: 'GET', url: '/' });
    expect(index.headers['cache-control']).toBe('no-cache');
    const spa = await app.inject({ method: 'GET', url: '/some/deep/link' });
    expect(spa.statusCode).toBe(200);
    expect(spa.headers['cache-control']).toBe('no-cache');
    const asset = readdirSync('dist/client/assets').find((f) => f.endsWith('.js'))!;
    const res = await app.inject({ method: 'GET', url: `/assets/${asset}` });
    expect(res.headers['cache-control']).toContain('immutable');
    expect((await app.inject({ method: 'GET', url: '/api/nope' })).statusCode).toBe(404);
    await app.close();
  });
});
