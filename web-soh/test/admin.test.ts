import { describe, expect, it } from 'vitest';
import { simulatedKona } from '../src/client/obd/simulator/cars';
import { SimulatedElm327 } from '../src/client/obd/simulator/simulatedElm';
import { ScanSession } from '../src/client/session/scanSession';
import { buildApp } from '../src/server/app';
import { loadConfig } from '../src/server/config';
import { normalizeCode } from '../src/server/store/codes';
import { reportsToCsv, type ReportRecord } from '../src/server/store/reports';

const SECRET = 'y'.repeat(40);
const PASSWORD = 'correct-horse-battery';
const json = { 'sec-fetch-site': 'same-origin', 'content-type': 'application/json' };

const demoReport = () => new ScanSession(new SimulatedElm327(simulatedKona(), 0), { locale: 'en', profile: 'auto' }).run();
const cookieOf = (res: { headers: Record<string, unknown> }) => String(res.headers['set-cookie']).split(';')[0]!;

async function setup(env: Record<string, string> = {}) {
  const app = await buildApp(
    loadConfig({ NODE_ENV: 'test', SESSION_SECRET: SECRET, ADMIN_PASSWORD: PASSWORD, ACCESS_CODES: 'SEED-CODE-2026', ...env }),
    { logger: false },
  );
  const login = await app.inject({ method: 'POST', url: '/api/admin/session', headers: json, payload: { password: PASSWORD } });
  expect(login.statusCode).toBe(200);
  const admin = { ...json, cookie: cookieOf(login) };
  return { app, admin };
}

describe('admin area', () => {
  it('needs the admin password and locks out after repeated failures', async () => {
    const app = await buildApp(loadConfig({ NODE_ENV: 'test', SESSION_SECRET: SECRET, ADMIN_PASSWORD: PASSWORD }), { logger: false });
    expect((await app.inject({ method: 'GET', url: '/api/admin/stats' })).statusCode).toBe(401);
    for (let i = 0; i < 5; i++) {
      const res = await app.inject({ method: 'POST', url: '/api/admin/session', headers: json, payload: { password: `wrong-${i}` } });
      expect(res.statusCode).toBe(401);
    }
    const locked = await app.inject({ method: 'POST', url: '/api/admin/session', headers: json, payload: { password: PASSWORD } });
    expect(locked.statusCode).toBe(429);
    await app.close();
  });

  it('reports "not configured" when no admin password exists', async () => {
    const app = await buildApp(loadConfig({ NODE_ENV: 'test' }), { logger: false });
    const res = await app.inject({ method: 'GET', url: '/api/admin/session' });
    expect(res.json()).toEqual({ configured: false, authenticated: false });
    expect((await app.inject({ method: 'POST', url: '/api/admin/session', headers: json, payload: { password: 'anything-at-all' } })).statusCode).toBe(401);
    await app.close();
  });

  it('manages access codes end to end: create, sign in, revoke', async () => {
    const { app, admin } = await setup();
    const created = await app.inject({ method: 'POST', url: '/api/admin/codes', headers: admin, payload: { label: 'Workshop A', maxUses: 5 } });
    expect(created.statusCode).toBe(200);
    const { code, record } = created.json() as { code: string; record: { id: number; hint: string } };
    expect(code).toMatch(/^[A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{4}$/);
    expect(record.hint).toBe(normalizeCode(code).slice(-4));

    // Lower case, spaces instead of dashes: still accepted.
    const typed = code.toLowerCase().replace(/-/g, ' ');
    const login = await app.inject({ method: 'POST', url: '/api/session', headers: json, payload: { code: typed } });
    expect(login.statusCode).toBe(200);
    const client = { ...json, cookie: cookieOf(login) };
    expect((await app.inject({ method: 'GET', url: '/api/session', headers: client })).json()).toMatchObject({ authenticated: true });

    // A client cookie is not an admin cookie.
    expect((await app.inject({ method: 'GET', url: '/api/admin/codes', headers: { cookie: client.cookie.replace('soh_session', 'soh_admin') } })).statusCode).toBe(401);

    const list = (await app.inject({ method: 'GET', url: '/api/admin/codes', headers: admin })).json() as { items: Array<{ label: string; uses: number; source: string }> };
    expect(list.items.find((c) => c.label === 'Workshop A')?.uses).toBe(1);
    expect(list.items.some((c) => c.source === 'env')).toBe(true);

    await app.inject({ method: 'PATCH', url: `/api/admin/codes/${record.id}`, headers: admin, payload: { revoked: true } });
    expect((await app.inject({ method: 'POST', url: '/api/report', headers: client, payload: await demoReport() })).statusCode).toBe(401);
    expect((await app.inject({ method: 'POST', url: '/api/session', headers: json, payload: { code } })).statusCode).toBe(401);
    await app.close();
  });

  it('signs every client out on request', async () => {
    const { app, admin } = await setup();
    const login = await app.inject({ method: 'POST', url: '/api/session', headers: json, payload: { code: 'seed-code-2026' } });
    const client = { cookie: cookieOf(login) };
    expect((await app.inject({ method: 'GET', url: '/api/session', headers: client })).json()).toMatchObject({ authenticated: true });
    await app.inject({ method: 'POST', url: '/api/admin/sessions/revoke', headers: { 'sec-fetch-site': 'same-origin', cookie: admin.cookie } });
    expect((await app.inject({ method: 'GET', url: '/api/session', headers: client })).json()).toMatchObject({ authenticated: false });
    await app.close();
  });

  it('records reports, events and stats according to the storage setting', async () => {
    const { app, admin } = await setup();
    const login = await app.inject({ method: 'POST', url: '/api/session', headers: json, payload: { code: 'SEED-CODE-2026' } });
    const client = { ...json, cookie: cookieOf(login) };
    const report = await demoReport();

    // Default "summary": VIN shortened, no PDF re-download.
    const first = await app.inject({ method: 'POST', url: '/api/report', headers: client, payload: report });
    expect(first.statusCode).toBe(200);
    let history = (await app.inject({ method: 'GET', url: '/api/admin/reports', headers: admin })).json() as { items: ReportRecord[]; total: number };
    expect(history.total).toBe(1);
    expect(history.items[0]!.vin).toBe(`…${report.vehicle.vin!.slice(-6)}`);
    expect(history.items[0]!.stored).toBe(false);
    expect(history.items[0]!.codeLabel).toBe('Initial code (.env)');

    // "full": the PDF can be rendered again with the same id.
    await app.inject({ method: 'PUT', url: '/api/admin/settings', headers: admin, payload: { reportStorage: 'full' } });
    const second = await app.inject({ method: 'POST', url: '/api/report', headers: client, payload: report });
    const id = String(second.headers['x-report-id']);
    const pdf = await app.inject({ method: 'GET', url: `/api/admin/reports/${id}/pdf`, headers: admin });
    expect(pdf.statusCode).toBe(200);
    expect(pdf.rawPayload.subarray(0, 5).toString()).toBe('%PDF-');

    // Lowering storage strips full VINs and stored reports.
    await app.inject({ method: 'PUT', url: '/api/admin/settings', headers: admin, payload: { reportStorage: 'summary' } });
    history = (await app.inject({ method: 'GET', url: '/api/admin/reports', headers: admin })).json() as { items: ReportRecord[]; total: number };
    expect(history.items.every((r) => !r.stored && r.vin?.startsWith('…'))).toBe(true);

    // Client-side scan outcome events are validated and logged.
    expect((await app.inject({ method: 'POST', url: '/api/events', headers: client, payload: { type: 'scan.failed', message: 'No answer', data: { transport: 'ble', adapter: 'vLinker' } } })).statusCode).toBe(204);
    expect((await app.inject({ method: 'POST', url: '/api/events', headers: client, payload: { type: 'evil', message: 'x' } })).statusCode).toBe(400);

    const events = (await app.inject({ method: 'GET', url: '/api/admin/events?type=scan', headers: admin })).json() as { items: Array<{ type: string; codeLabel: string }> };
    expect(events.items[0]).toMatchObject({ type: 'scan.failed', codeLabel: 'Initial code (.env)' });

    const stats = (await app.inject({ method: 'GET', url: '/api/admin/stats?days=7', headers: admin })).json() as { totals: { reports: number; logins: number; scanFailures: number }; verdicts: Record<string, number> };
    expect(stats.totals).toMatchObject({ reports: 2, logins: 1, scanFailures: 1 });
    // The same scan downloaded twice is one history row.
    expect(Object.values(stats.verdicts).reduce((a, b) => a + b, 0)).toBe(1);

    const csv = await app.inject({ method: 'GET', url: '/api/admin/reports.csv', headers: admin });
    expect(csv.headers['content-type']).toContain('text/csv');
    expect(csv.body.split('\r\n').filter(Boolean)).toHaveLength(2);
    await app.close();
  });

  it('pauses the client API in maintenance mode', async () => {
    const { app, admin } = await setup();
    const login = await app.inject({ method: 'POST', url: '/api/session', headers: json, payload: { code: 'SEED-CODE-2026' } });
    const client = { ...json, cookie: cookieOf(login) };
    await app.inject({ method: 'PUT', url: '/api/admin/settings', headers: admin, payload: { maintenance: true, maintenanceMessage: 'Back at 10:00' } });
    expect((await app.inject({ method: 'GET', url: '/api/session', headers: client })).json()).toMatchObject({ maintenance: 'Back at 10:00' });
    expect((await app.inject({ method: 'POST', url: '/api/report', headers: client, payload: await demoReport() })).statusCode).toBe(503);
    expect((await app.inject({ method: 'POST', url: '/api/session', headers: json, payload: { code: 'SEED-CODE-2026' } })).statusCode).toBe(503);
    expect((await app.inject({ method: 'PUT', url: '/api/admin/settings', headers: admin, payload: { retentionDays: 0 } })).statusCode).toBe(400);
    await app.close();
  });

  it('changes the admin password and ends other admin sessions', async () => {
    const { app, admin } = await setup();
    const other = await app.inject({ method: 'POST', url: '/api/admin/session', headers: json, payload: { password: PASSWORD } });
    const otherAdmin = { ...json, cookie: cookieOf(other) };
    const changed = await app.inject({ method: 'POST', url: '/api/admin/password', headers: admin, payload: { current: PASSWORD, next: 'a-brand-new-password' } });
    expect(changed.statusCode).toBe(200);
    expect((await app.inject({ method: 'GET', url: '/api/admin/codes', headers: otherAdmin })).statusCode).toBe(401);
    expect((await app.inject({ method: 'GET', url: '/api/admin/codes', headers: { cookie: cookieOf(changed) } })).statusCode).toBe(200);
    await app.close();
  });

  it('can restrict the admin API to listed IPs', async () => {
    const app = await buildApp(loadConfig({ NODE_ENV: 'test', SESSION_SECRET: SECRET, ADMIN_PASSWORD: PASSWORD, ADMIN_ALLOW_IPS: '10.9.9.9' }), { logger: false });
    expect((await app.inject({ method: 'GET', url: '/api/admin/session' })).statusCode).toBe(404);
    await app.close();
  });
});

describe('CSV export', () => {
  it('neutralises spreadsheet formulas and quotes separators', () => {
    const row = { id: 'r1', ts: 0, scannedAt: 0, codeId: 1, codeLabel: '=HYPERLINK("x")', make: 'Kia', model: 'Niro, EV', year: 2020, vin: null, soh: 91.5, verdict: 'good', profile: 'kia', transport: 'ble', locale: 'en', stored: false } as ReportRecord;
    const csv = reportsToCsv([row]);
    expect(csv).toContain(`"'=HYPERLINK(""x"")"`);
    expect(csv).toContain('"Niro, EV"');
  });
});

describe('scan history', () => {
  it('keeps one row per scan: saved on completion, updated by VIN entry and PDF download', async () => {
    const { applyTeslaSignals } = await import('../src/client/vehicles/tesla');
    const { emptyReport } = await import('../src/shared/report');
    const { applyOperatorInput } = await import('../src/shared/operator');
    const { app, admin } = await setup();
    await app.inject({ method: 'PUT', url: '/api/admin/settings', headers: admin, payload: { reportStorage: 'full' } });
    const created = await app.inject({ method: 'POST', url: '/api/admin/codes', headers: admin, payload: { label: 'Other workshop' } });
    const signIn = async (code: string) => {
      const res = await app.inject({ method: 'POST', url: '/api/session', headers: json, payload: { code } });
      return { ...json, cookie: cookieOf(res) };
    };
    const client = await signIn('SEED-CODE-2026');
    const other = await signIn((created.json() as { code: string }).code);

    const scan = emptyReport('en', 'tesla-sx', 'ble');
    const values = new Map<string, number>([['SX_nominalFullPackEnergy', 63.4], ['SX_packCurrent', 0.4]]);
    for (let i = 0; i < 84; i++) values.set(`Brick${i}`, i === 50 ? 4.997 : 3.65);
    for (let i = 1; i <= 28; i++) values.set(`SX_moduleTemp${i}`, 9);
    applyTeslaSignals('tesla-sx', values, scan);
    expect(scan.meta.scanId).toMatch(/^[0-9a-f-]{36}$/);

    const saved = await app.inject({ method: 'POST', url: '/api/scans', headers: client, payload: scan });
    expect(saved.statusCode).toBe(200);
    expect(saved.json()).toEqual({ id: scan.meta.scanId, storage: 'full', stored: true, tier: 'code' });

    const completed = applyOperatorInput(scan, { vin: '5YJSA1E26HF000000' });
    expect((await app.inject({ method: 'POST', url: '/api/scans', headers: client, payload: completed })).statusCode).toBe(200);
    // Another access code cannot overwrite this scan.
    expect((await app.inject({ method: 'POST', url: '/api/scans', headers: other, payload: { ...scan, vehicle: {} } })).statusCode).toBe(409);
    const pdf = await app.inject({ method: 'POST', url: '/api/report', headers: client, payload: completed });
    expect(pdf.statusCode).toBe(200);
    expect(pdf.headers['x-report-id']).toBe(scan.meta.scanId);

    const list = (await app.inject({ method: 'GET', url: '/api/admin/reports', headers: admin })).json() as { items: ReportRecord[] };
    expect(list.items).toHaveLength(1);
    expect(list.items[0]).toMatchObject({ id: scan.meta.scanId, vin: '5YJSA1E26HF000000', model: 'Model S', stored: true });
    expect(list.items[0]!.soh).toBeCloseTo(84.5, 1);
    const again = await app.inject({ method: 'GET', url: `/api/admin/reports/${scan.meta.scanId}/pdf`, headers: admin });
    expect(again.statusCode).toBe(200);
    expect(again.rawPayload.subarray(0, 5).toString()).toBe('%PDF-');
    await app.close();
  });

  it('dates a scan by when the car was read, and ignores an impossible date', async () => {
    const { emptyReport } = await import('../src/shared/report');
    const { app, admin } = await setup();
    const res = await app.inject({ method: 'POST', url: '/api/session', headers: json, payload: { code: 'SEED-CODE-2026' } });
    const client = { ...json, cookie: cookieOf(res) };

    const month = new Date(Date.now() - 30 * 86_400_000).toISOString();
    const old = { ...emptyReport('en', 'tesla-sx', 'ble'), meta: { ...emptyReport('en', 'tesla-sx', 'ble').meta, createdAt: month } };
    const ahead = emptyReport('en', 'tesla-sx', 'ble');
    ahead.meta.createdAt = new Date(Date.now() + 400 * 86_400_000).toISOString();
    for (const report of [old, ahead]) {
      expect((await app.inject({ method: 'POST', url: '/api/scans', headers: client, payload: report })).statusCode).toBe(200);
    }

    const list = (await app.inject({ method: 'GET', url: '/api/admin/reports', headers: admin })).json() as { items: ReportRecord[] };
    const byId = new Map(list.items.map((r) => [r.id, r]));
    expect(byId.get(old.meta.scanId!)!.scannedAt).toBe(Date.parse(month));
    // A client clock a year ahead cannot push the scan to the top of the list.
    expect(byId.get(ahead.meta.scanId!)!.scannedAt).toBeLessThanOrEqual(Date.now());
    expect(list.items[0]!.id).toBe(ahead.meta.scanId);
    await app.close();
  });

  it('supports one-time admin setup, branding settings, and source export zip', async () => {
    const app = await buildApp(loadConfig({ NODE_ENV: 'test', SESSION_SECRET: SECRET }), { logger: false });
    const firstSetup = await app.inject({ method: 'POST', url: '/api/admin/setup', headers: json, payload: { password: PASSWORD } });
    expect(firstSetup.statusCode).toBe(200);
    const admin = { ...json, cookie: cookieOf(firstSetup) };

    // Locked after first claim.
    const secondSetup = await app.inject({ method: 'POST', url: '/api/admin/setup', headers: json, payload: { password: PASSWORD } });
    expect(secondSetup.statusCode).toBe(403);

    // Reject SVG/script logos and invalid colors; accept valid branding.
    const badBrand = await app.inject({
      method: 'PUT',
      url: '/api/admin/settings',
      headers: admin,
      payload: { logoDataUrl: 'data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=' },
    });
    expect(badBrand.statusCode).toBe(400);

    const pngLogo = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
    const saved = await app.inject({
      method: 'PUT',
      url: '/api/admin/settings',
      headers: admin,
      payload: { siteName: 'VoltCheck Lab', brandColor: '#059669', logoDataUrl: pngLogo },
    });
    expect(saved.statusCode).toBe(200);

    const brandingRes = await app.inject({ method: 'GET', url: '/api/branding' });
    expect(brandingRes.statusCode).toBe(200);
    expect(brandingRes.json()).toMatchObject({ siteName: 'VoltCheck Lab', brandColor: '#059669', logoDataUrl: pngLogo });

    const zipRes = await app.inject({ method: 'GET', url: '/api/admin/export.zip', headers: { cookie: admin.cookie } });
    expect(zipRes.statusCode).toBe(200);
    expect(zipRes.headers['content-type']).toBe('application/zip');
    expect(zipRes.rawPayload.subarray(0, 2).toString()).toBe('PK');
    await app.close();
  });
});
