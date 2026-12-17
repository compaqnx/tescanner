import { describe, expect, it } from 'vitest';
import { applyTeslaSignals } from '../src/client/vehicles/tesla';
import { buildApp } from '../src/server/app';
import { loadConfig } from '../src/server/config';
import { buildMessage } from '../src/server/email';
import { emptyReport, type ScanReport } from '../src/shared/report';
import { entitlements } from '../src/shared/tiers';

const json = { 'sec-fetch-site': 'same-origin', 'content-type': 'application/json' };
const PASSWORD = 'a-good-long-password';
const cookieOf = (res: { headers: Record<string, unknown> }) => String(res.headers['set-cookie']).split(';')[0]!;

async function setup(env: Record<string, string> = {}) {
  const app = await buildApp(
    loadConfig({
      NODE_ENV: 'test',
      SESSION_SECRET: 'z'.repeat(40),
      ADMIN_PASSWORD: 'correct-horse-battery',
      PUBLIC_URL: 'https://soh.example.com',
      ...env,
    }),
    { logger: false },
  );
  return app;
}

async function signUp(app: Awaited<ReturnType<typeof setup>>, email: string) {
  const res = await app.inject({ method: 'POST', url: '/api/account', headers: json, payload: { email, password: PASSWORD, name: 'Alex' } });
  expect(res.statusCode).toBe(200);
  return { ...json, cookie: cookieOf(res) };
}

function teslaScan(): ScanReport {
  const report = emptyReport('en', 'tesla-sx', 'ble');
  const values = new Map<string, number>([
    ['SX_nominalFullPackEnergy', 63.4],
    ['SX_packCurrent', 0.4],
  ]);
  for (let i = 0; i < 84; i += 1) values.set(`Brick${i}`, 3.65);
  for (let i = 1; i <= 28; i += 1) values.set(`SX_moduleTemp${i}`, 9);
  applyTeslaSignals('tesla-sx', values, report);
  report.vehicle.vin = '5YJSA1E26HF000000';
  return report;
}

describe('visitors and accounts', () => {
  it('lets a visitor scan but keeps nothing and sends no PDF', async () => {
    const app = await setup();
    const session = (await app.inject({ method: 'GET', url: '/api/session' })).json();
    expect(session).toMatchObject({ tier: 'visitor', entitlements: entitlements('visitor'), user: null });

    const report = teslaScan();
    const saved = await app.inject({ method: 'POST', url: '/api/scans', headers: json, payload: report });
    expect(saved.statusCode).toBe(200);
    expect(saved.json()).toMatchObject({ stored: false, tier: 'visitor' });

    const pdf = await app.inject({ method: 'POST', url: '/api/report', headers: json, payload: report });
    expect(pdf.statusCode).toBe(403);
    expect(pdf.json()).toMatchObject({ error: 'account required' });

    const admin = { ...json, cookie: cookieOf(await app.inject({ method: 'POST', url: '/api/admin/session', headers: json, payload: { password: 'correct-horse-battery' } })) };
    const history = (await app.inject({ method: 'GET', url: '/api/admin/reports', headers: admin })).json() as { total: number };
    expect(history.total).toBe(0);
    // The visit itself is counted, without an address.
    const stats = (await app.inject({ method: 'GET', url: '/api/admin/stats?days=7', headers: admin })).json() as {
      visits: { totals: { visitors: number; scanned: number } };
    };
    expect(stats.visits.totals).toMatchObject({ visitors: 1, scanned: 1 });
    await app.close();
  });

  it('signs up, keeps the scan and serves the PDF again from the history', async () => {
    const app = await setup();
    const user = await signUp(app, 'Alex@Example.COM ');
    const session = (await app.inject({ method: 'GET', url: '/api/session', headers: user })).json() as { tier: string; user: { email: string } };
    expect(session.tier).toBe('user');
    // The address is normalised, and the name is kept.
    expect(session.user.email).toBe('alex@example.com');

    const report = teslaScan();
    const saved = await app.inject({ method: 'POST', url: '/api/scans', headers: user, payload: report });
    expect(saved.json()).toMatchObject({ stored: true, tier: 'user', storage: 'full' });

    const pdf = await app.inject({ method: 'POST', url: '/api/report', headers: user, payload: report });
    expect(pdf.statusCode).toBe(200);
    expect(pdf.rawPayload.subarray(0, 5).toString()).toBe('%PDF-');

    const history = (await app.inject({ method: 'GET', url: '/api/account/reports', headers: user })).json() as {
      items: Array<{ id: string; vin: string; stored: boolean }>;
    };
    expect(history.items).toHaveLength(1);
    expect(history.items[0]).toMatchObject({ vin: '5YJSA1E26HF000000', stored: true });

    const again = await app.inject({ method: 'GET', url: `/api/account/reports/${history.items[0]!.id}/pdf`, headers: user });
    expect(again.statusCode).toBe(200);

    // The stored report itself, for redrawing the summary sticker: only for its owner.
    const id = history.items[0]!.id;
    const stored = await app.inject({ method: 'GET', url: `/api/account/reports/${id}`, headers: user });
    expect(stored.statusCode).toBe(200);
    expect(stored.json()).toMatchObject({ id, report: { vehicle: { vin: '5YJSA1E26HF000000' } } });
    const stranger = await signUp(app, 'someone-else@example.com');
    expect((await app.inject({ method: 'GET', url: `/api/account/reports/${id}`, headers: stranger })).statusCode).toBe(404);
    expect((await app.inject({ method: 'GET', url: `/api/account/reports/${id}`, headers: json })).statusCode).toBe(401);

    const cars =(await app.inject({ method: 'GET', url: '/api/account/cars', headers: user })).json() as { items: Array<{ vin: string; scans: number }> };
    expect(cars.items).toEqual([expect.objectContaining({ vin: '5YJSA1E26HF000000', scans: 1 })]);
    await app.close();
  });

  it('refuses a second account on the same address and a wrong password', async () => {
    const app = await setup();
    await signUp(app, 'alex@example.com');
    const again = await app.inject({ method: 'POST', url: '/api/account', headers: json, payload: { email: 'ALEX@example.com', password: PASSWORD } });
    expect(again.statusCode).toBe(409);

    const wrong = await app.inject({ method: 'POST', url: '/api/account/session', headers: json, payload: { email: 'alex@example.com', password: 'not-the-password' } });
    expect(wrong.statusCode).toBe(401);
    // The same answer whether or not the account exists.
    const unknown = await app.inject({ method: 'POST', url: '/api/account/session', headers: json, payload: { email: 'nobody@example.com', password: 'not-the-password' } });
    expect(unknown.json()).toEqual(wrong.json());

    const ok = await app.inject({ method: 'POST', url: '/api/account/session', headers: json, payload: { email: 'alex@example.com', password: PASSWORD } });
    expect(ok.statusCode).toBe(200);
    await app.close();
  });

  it('refuses a password shorter than the minimum', async () => {
    const app = await setup();
    const res = await app.inject({ method: 'POST', url: '/api/account', headers: json, payload: { email: 'short@example.com', password: 'short' } });
    expect(res.statusCode).toBe(400);
    expect(res.json()).toMatchObject({ field: 'password' });
    await app.close();
  });

  it('ends every session when the password changes', async () => {
    const app = await setup();
    const user = await signUp(app, 'alex@example.com');
    const changed = await app.inject({ method: 'POST', url: '/api/account/password', headers: user, payload: { current: PASSWORD, password: 'another-long-password' } });
    expect(changed.statusCode).toBe(200);
    // The old cookie is no longer accepted; the answer carries a fresh one.
    const old = (await app.inject({ method: 'GET', url: '/api/session', headers: user })).json() as { tier: string };
    expect(old.tier).toBe('visitor');
    const fresh = { ...json, cookie: cookieOf(changed) };
    expect(((await app.inject({ method: 'GET', url: '/api/session', headers: fresh })).json() as { tier: string }).tier).toBe('user');
    await app.close();
  });

  it('closes the account and deletes its scans', async () => {
    const app = await setup();
    const user = await signUp(app, 'alex@example.com');
    await app.inject({ method: 'POST', url: '/api/scans', headers: user, payload: teslaScan() });
    const closed = await app.inject({ method: 'DELETE', url: '/api/account', headers: user, payload: { password: PASSWORD } });
    expect(closed.statusCode).toBe(204);

    const admin = { ...json, cookie: cookieOf(await app.inject({ method: 'POST', url: '/api/admin/session', headers: json, payload: { password: 'correct-horse-battery' } })) };
    expect(((await app.inject({ method: 'GET', url: '/api/admin/reports', headers: admin })).json() as { total: number }).total).toBe(0);
    expect(((await app.inject({ method: 'GET', url: '/api/admin/users', headers: admin })).json() as { total: number }).total).toBe(0);
    await app.close();
  });

  it('stores, serves and clears a profile thumbnail while refusing unsafe image URLs', async () => {
    const app = await setup();
    const user = await signUp(app, 'alex@example.com');
    const initial = (await app.inject({ method: 'GET', url: '/api/session', headers: user })).json() as {
      user: { avatarUrl: string | null };
    };
    expect(initial.user.avatarUrl).toBeNull();

    const tinyPng = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';
    const saved = await app.inject({ method: 'PATCH', url: '/api/account', headers: user, payload: { avatarUrl: tinyPng } });
    expect(saved.statusCode).toBe(200);
    expect((saved.json() as { user: { avatarUrl: string | null } }).user.avatarUrl).toBe(tinyPng);

    const session = (await app.inject({ method: 'GET', url: '/api/session', headers: user })).json() as {
      user: { avatarUrl: string | null };
    };
    expect(session.user.avatarUrl).toBe(tinyPng);

    // Unsafe SVG data URL, plain HTTP, and javascript URLs are rejected.
    expect(
      (await app.inject({ method: 'PATCH', url: '/api/account', headers: user, payload: { avatarUrl: 'data:image/svg+xml;base64,PHN2Zy8+' } })).statusCode,
    ).toBe(400);
    expect(
      (await app.inject({ method: 'PATCH', url: '/api/account', headers: user, payload: { avatarUrl: 'http://example.com/a.png' } })).statusCode,
    ).toBe(400);

    // Valid HTTPS URL (e.g. external CDN / OAuth picture) works, and null clears it.
    const httpsRes = await app.inject({
      method: 'PATCH',
      url: '/api/account',
      headers: user,
      payload: { avatarUrl: 'https://lh3.googleusercontent.com/a/example' },
    });
    expect(httpsRes.statusCode).toBe(200);
    expect((httpsRes.json() as { user: { avatarUrl: string | null } }).user.avatarUrl).toBe('https://lh3.googleusercontent.com/a/example');

    const cleared = await app.inject({ method: 'PATCH', url: '/api/account', headers: user, payload: { avatarUrl: null } });
    expect(cleared.statusCode).toBe(200);
    expect((cleared.json() as { user: { avatarUrl: string | null } }).user.avatarUrl).toBeNull();
    await app.close();
  });
});

describe('battery history of a car', () => {
  /** A Model S scan on a given day, with its usable capacity and odometer. */
  function scanAt(date: string, kwh: number, km: number, chargedKwh: number): ScanReport {
    const report = teslaScan();
    report.meta.createdAt = `${date}T10:00:00.000Z`;
    report.battery.nominalFullKwh = kwh;
    report.vehicle.odometerKm = km;
    report.vehicle.nominalCapacityKwh = 75;
    report.counters.chargedKwh = chargedKwh;
    return report;
  }

  it('returns every scan of the car, oldest first, and sums up the change', async () => {
    const { summarizeHistory } = await import('../src/shared/history');
    const app = await setup();
    const user = await signUp(app, 'alex@example.com');
    const scans = [scanAt('2025-01-10', 70.5, 40_000, 20_000), scanAt('2026-01-10', 68.25, 60_000, 24_500), scanAt('2025-07-10', 69.3, 50_000, 22_200)];
    for (const scan of scans) await app.inject({ method: 'POST', url: '/api/scans', headers: user, payload: scan });
    // Another car and a demo scan stay out.
    const other = teslaScan();
    other.vehicle.vin = '5YJSA1E26HF999999';
    await app.inject({ method: 'POST', url: '/api/scans', headers: user, payload: other });

    const res = await app.inject({ method: 'GET', url: `/api/account/cars/${scans[0]!.meta.scanId}/history`, headers: user });
    expect(res.statusCode).toBe(200);
    const body = res.json() as { car: { vin: string }; points: Array<{ id: string; sohPct: number; odometerKm: number; usableKwh: number }> };
    expect(body.car.vin).toBe('5YJSA1E26HF000000');
    expect(body.points.map((p) => p.odometerKm)).toEqual([40_000, 50_000, 60_000]);
    expect(body.points[0]!.sohPct).toBeCloseTo(94, 0);

    const summary = summarizeHistory(body.points as never)!;
    expect(summary).toMatchObject({ scans: 3, days: 365, km: 20_000, trend: 'declining', chargedKwh: 4_500, usableChangeKwh: -2.3 });
    // 70.5 → 68.25 of 75 kWh: 94.0 % → 91.0 %, three points in a year and in 20 000 km.
    expect(summary.sohChange).toBeCloseTo(-3, 1);
    expect(summary.sohPerYear).toBeCloseTo(-3, 1);
    expect(summary.sohPer10kKm).toBeCloseTo(-1.5, 1);
    expect(summary.cycles).toBe(60);

    // Only the owner can read it.
    const stranger = await signUp(app, 'sam@example.com');
    expect((await app.inject({ method: 'GET', url: `/api/account/cars/${scans[0]!.meta.scanId}/history`, headers: stranger })).statusCode).toBe(404);
    expect((await app.inject({ method: 'GET', url: `/api/account/cars/${scans[0]!.meta.scanId}/history` })).statusCode).toBe(401);
    await app.close();
  });

  it('calls small changes stable and flags a short span or mixed sources', async () => {
    const { summarizeHistory, historyPoint } = await import('../src/shared/history');
    const a = { ...historyPoint('a', Date.UTC(2026, 0, 1), null, { soh: 91.2, verdict: 'good' }), sohSource: 'bms' as const };
    const b = { ...historyPoint('b', Date.UTC(2026, 0, 20), null, { soh: 91.9, verdict: 'good' }), sohSource: 'capacity' as const };
    const summary = summarizeHistory([b, a])!;
    expect(summary).toMatchObject({ trend: 'stable', days: 19, sohPerYear: null, sohPer10kKm: null, km: null, mixedSources: true });
    expect(summary.first.id).toBe('a');
    expect(summarizeHistory([a])).toBeNull();
  });
});

describe('battery passports', () => {
  it('shares a car, shows it publicly, and stops when switched off', async () => {
    const app = await setup();
    const user = await signUp(app, 'alex@example.com');
    await app.inject({ method: 'POST', url: '/api/scans', headers: user, payload: teslaScan() });

    const created = await app.inject({
      method: 'POST',
      url: '/api/account/passports',
      headers: user,
      payload: { vin: '5YJSA1E26HF000000', label: 'My Model S', showVin: true },
    });
    expect(created.statusCode).toBe(200);
    const passport = created.json() as { id: number; slug: string; url: string; reportCount: number; live: boolean };
    expect(passport.url).toBe(`https://soh.example.com/p/${passport.slug}`);
    expect(passport).toMatchObject({ reportCount: 1, live: true });

    const page = await app.inject({ method: 'GET', url: `/p/${passport.slug}` });
    expect(page.statusCode).toBe(200);
    expect(page.headers['content-type']).toContain('text/html');
    // Not indexed, and never cached: the owner can switch it off at any time.
    expect(page.headers['x-robots-tag']).toContain('noindex');
    expect(page.headers['cache-control']).toBe('no-store');
    expect(page.body).toContain('My Model S');
    expect(page.body).toContain('5YJSA1E26HF000000');

    // Hiding the VIN leaves only the last characters.
    await app.inject({ method: 'PATCH', url: `/api/account/passports/${passport.id}`, headers: user, payload: { showVin: false } });
    const hidden = await app.inject({ method: 'GET', url: `/p/${passport.slug}` });
    expect(hidden.body).not.toContain('5YJSA1E26HF000000');
    expect(hidden.body).toContain('000000');

    // Switched off: the link says so instead of showing the car.
    await app.inject({ method: 'PATCH', url: `/api/account/passports/${passport.id}`, headers: user, payload: { revoked: true } });
    const off = await app.inject({ method: 'GET', url: `/p/${passport.slug}` });
    expect(off.statusCode).toBe(404);
    expect(off.body).not.toContain('My Model S');

    const unknown = await app.inject({ method: 'GET', url: '/p/doesnotexisthere' });
    expect(unknown.statusCode).toBe(404);
    await app.close();
  });

  it('shares a car without a VIN from its newest scan, and reuses a live link', async () => {
    const app = await setup();
    const user = await signUp(app, 'alex@example.com');
    const scan = teslaScan();
    delete scan.vehicle.vin;
    await app.inject({ method: 'POST', url: '/api/scans', headers: user, payload: scan });
    const cars = (await app.inject({ method: 'GET', url: '/api/account/cars', headers: user })).json() as {
      items: Array<{ vin: string | null; latestReportId: string }>;
    };
    expect(cars.items[0]).toMatchObject({ vin: null, latestReportId: scan.meta.scanId });

    // What the account page sends for this car: once failed with "choose a car or a scan".
    const created = await app.inject({ method: 'POST', url: '/api/account/passports', headers: user, payload: { reportId: scan.meta.scanId } });
    expect(created.statusCode).toBe(200);
    const passport = created.json() as { id: number; slug: string; vin: string | null; reportId: string; reportCount: number; reused: boolean };
    expect(passport).toMatchObject({ vin: null, reportId: scan.meta.scanId, reportCount: 1, reused: false });
    expect((await app.inject({ method: 'GET', url: `/p/${passport.slug}` })).statusCode).toBe(200);

    // Share from the results screen again: the same link comes back, no duplicate.
    const again = await app.inject({ method: 'POST', url: '/api/account/passports', headers: user, payload: { reportId: scan.meta.scanId, reuse: true } });
    expect(again.json()).toMatchObject({ id: passport.id, reused: true });
    expect(((await app.inject({ method: 'GET', url: '/api/account/passports', headers: user })).json() as { items: unknown[] }).items).toHaveLength(1);
    await app.close();
  });

  it('turns a scan with a VIN into a passport of the whole car', async () => {
    const app = await setup();
    const user = await signUp(app, 'alex@example.com');
    const first = teslaScan();
    const second = teslaScan();
    await app.inject({ method: 'POST', url: '/api/scans', headers: user, payload: first });
    await app.inject({ method: 'POST', url: '/api/scans', headers: user, payload: second });
    const created = (
      await app.inject({ method: 'POST', url: '/api/account/passports', headers: user, payload: { reportId: second.meta.scanId, reuse: true } })
    ).json() as { vin: string; reportId: string | null; reportCount: number };
    expect(created).toMatchObject({ vin: '5YJSA1E26HF000000', reportId: null, reportCount: 2 });
    // Another account's scan id is refused.
    const other = await signUp(app, 'sam@example.com');
    expect((await app.inject({ method: 'POST', url: '/api/account/passports', headers: other, payload: { reportId: first.meta.scanId } })).statusCode).toBe(404);
    await app.close();
  });

  it('opens the passport from the QR code only while it is shared', async () => {
    const app = await setup();
    const user = await signUp(app, 'alex@example.com');
    const scan = teslaScan();
    await app.inject({ method: 'POST', url: '/api/scans', headers: user, payload: scan });

    // Not shared yet: a notice that names no car.
    const notShared = await app.inject({ method: 'GET', url: `/v/${scan.meta.scanId}` });
    expect(notShared.statusCode).toBe(200);
    expect(notShared.body).toContain('Battery report not shared');
    expect(notShared.body).not.toContain('5YJSA1E26HF000000');
    expect(notShared.headers['x-robots-tag']).toContain('noindex');

    const passport = (await app.inject({ method: 'POST', url: '/api/account/passports', headers: user, payload: { reportId: scan.meta.scanId } })).json() as {
      id: number;
      slug: string;
    };
    const shared = await app.inject({ method: 'GET', url: `/v/${scan.meta.scanId}` });
    expect(shared.statusCode).toBe(302);
    expect(shared.headers.location).toBe(`/p/${passport.slug}`);

    await app.inject({ method: 'PATCH', url: `/api/account/passports/${passport.id}`, headers: user, payload: { revoked: true } });
    expect((await app.inject({ method: 'GET', url: `/v/${scan.meta.scanId}` })).statusCode).toBe(200);

    const unknown = await app.inject({ method: 'GET', url: '/v/00000000-0000-4000-8000-000000000000?lang=ro' });
    expect(unknown.statusCode).toBe(404);
    expect(unknown.body).toContain('Raportul bateriei nu este partajat');
    expect((await app.inject({ method: 'GET', url: '/v/not-an-id' })).statusCode).toBe(404);
    await app.close();
  });

  it('never shares a demo scan, and gives absolute links without PUBLIC_URL', async () => {
    const app = await setup({ PUBLIC_URL: '' });
    const user = await signUp(app, 'alex@example.com');
    const demo = teslaScan();
    demo.meta.adapter.transport = 'simulator';
    await app.inject({ method: 'POST', url: '/api/report', headers: user, payload: demo });
    const refused = await app.inject({ method: 'POST', url: '/api/account/passports', headers: user, payload: { reportId: demo.meta.scanId } });
    expect(refused.json()).toMatchObject({ error: 'demo scan' });
    expect(((await app.inject({ method: 'GET', url: '/api/account/cars', headers: user })).json() as { items: unknown[] }).items).toHaveLength(0);

    const real = teslaScan();
    await app.inject({ method: 'POST', url: '/api/scans', headers: user, payload: real });
    const shared = (
      await app.inject({ method: 'POST', url: '/api/account/passports', headers: { ...user, host: 'soh.local:8443' }, payload: { reportId: real.meta.scanId } })
    ).json() as { url: string; reportCount: number };
    expect(shared.url).toMatch(/^http:\/\/soh\.local:8443\/p\/[a-z0-9]+$/);
    // The demo scan of the same VIN is not counted in the passport.
    expect(shared.reportCount).toBe(1);
    await app.close();
  });

  it('prints the QR link into the PDF report', async () => {
    const { renderReportPdf } = await import('../src/server/pdf/buildReport');
    const scan = teslaScan();
    const plain = await renderReportPdf(scan, { id: scan.meta.scanId });
    const withQr = await renderReportPdf(scan, { id: scan.meta.scanId, verifyUrl: 'https://soh.example.com/v/{id}' });
    expect(withQr.pdf.subarray(0, 5).toString()).toBe('%PDF-');
    // The code adds a few hundred drawn modules to the page.
    expect(withQr.pdf.length).toBeGreaterThan(plain.pdf.length + 500);
  });

  it('refuses to share a car the account has not scanned', async () => {
    const app = await setup();
    const user = await signUp(app, 'alex@example.com');
    const other = await signUp(app, 'sam@example.com');
    await app.inject({ method: 'POST', url: '/api/scans', headers: other, payload: teslaScan() });
    const refused = await app.inject({ method: 'POST', url: '/api/account/passports', headers: user, payload: { vin: '5YJSA1E26HF000000' } });
    expect(refused.statusCode).toBe(404);
    await app.close();
  });
});

describe('accounts in the admin area', () => {
  it('lists, blocks and deletes accounts, and issues a reset link', async () => {
    const app = await setup();
    const user = await signUp(app, 'alex@example.com');
    const admin = { ...json, cookie: cookieOf(await app.inject({ method: 'POST', url: '/api/admin/session', headers: json, payload: { password: 'correct-horse-battery' } })) };

    const list = (await app.inject({ method: 'GET', url: '/api/admin/users', headers: admin })).json() as {
      items: Array<{ id: number; email: string; reports: number }>;
    };
    expect(list.items[0]).toMatchObject({ email: 'alex@example.com', reports: 0 });
    const id = list.items[0]!.id;

    const blocked = await app.inject({ method: 'PATCH', url: `/api/admin/users/${id}`, headers: admin, payload: { blocked: true } });
    expect(blocked.statusCode).toBe(200);
    // Blocking ends the open session and refuses a new sign-in.
    expect(((await app.inject({ method: 'GET', url: '/api/session', headers: user })).json() as { tier: string }).tier).toBe('visitor');
    expect((await app.inject({ method: 'POST', url: '/api/account/session', headers: json, payload: { email: 'alex@example.com', password: PASSWORD } })).statusCode).toBe(401);

    await app.inject({ method: 'PATCH', url: `/api/admin/users/${id}`, headers: admin, payload: { blocked: false } });
    const linkRes = await app.inject({ method: 'POST', url: `/api/admin/users/${id}/reset-link`, headers: admin, payload: {} });
    const { url } = linkRes.json() as { url: string };
    const token = new URL(url).searchParams.get('reset')!;
    const reset = await app.inject({ method: 'POST', url: '/api/account/password/reset', headers: json, payload: { token, password: 'brand-new-password' } });
    expect(reset.statusCode).toBe(200);
    // Single use.
    expect((await app.inject({ method: 'POST', url: '/api/account/password/reset', headers: json, payload: { token, password: 'another-password-x' } })).statusCode).toBe(400);

    expect((await app.inject({ method: 'DELETE', url: `/api/admin/users/${id}`, headers: { cookie: admin.cookie, 'sec-fetch-site': 'same-origin' } })).statusCode).toBe(204);
    await app.close();
  });

  it('keeps the admin API out of reach of an account cookie', async () => {
    const app = await setup();
    const user = await signUp(app, 'alex@example.com');
    expect((await app.inject({ method: 'GET', url: '/api/admin/users', headers: user })).statusCode).toBe(401);
    await app.close();
  });
});

describe('outgoing mail', () => {
  it('builds a message that cannot be used to inject headers', () => {
    const message = buildMessage('soh@example.com', { to: 'alex@example.com', subject: 'Confirm\r\nBcc: evil@example.com', text: 'Hello' }, new Date(0), 'abc');
    const headers = message.split('\r\n\r\n')[0]!;
    // The line break is flattened, so no second header can be smuggled in.
    expect(headers.split('\r\n').some((line) => line.startsWith('Bcc:'))).toBe(false);
    expect(headers).toContain('Subject: Confirm Bcc: evil@example.com');
    expect(headers).toContain('Content-Transfer-Encoding: base64');
    expect(Buffer.from(message.split('\r\n\r\n')[1]!.trim(), 'base64').toString()).toBe('Hello');
  });

  it('encodes a subject that is not plain ASCII', () => {
    const message = buildMessage('soh@example.com', { to: 'a@b.co', subject: 'Confirmă adresa', text: 'x' }, new Date(0), 'abc');
    expect(message).toContain('Subject: =?UTF-8?B?');
  });
});
