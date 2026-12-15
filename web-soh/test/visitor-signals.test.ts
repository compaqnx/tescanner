import { describe, expect, it } from 'vitest';
import { buildApp } from '../src/server/app';
import { loadConfig } from '../src/server/config';
import { BNR_RATES_URLS, fetchNationalEurToRonRate } from '../src/server/utils/fx';
import { shopVisitorCountry } from '../src/server/utils/geo';

const SECRET = 'z'.repeat(40);
const PASSWORD = 'correct-horse-battery';
const jsonHeaders = { 'sec-fetch-site': 'same-origin', 'content-type': 'application/json' };
const cookieOf = (res: { headers: Record<string, unknown> }) => String(res.headers['set-cookie']).split(';')[0]!;
const CHROME_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36';

describe('automated browsers', () => {
  it('counts a normal-looking Chrome that reports navigator.webdriver as a bot', async () => {
    const app = await buildApp(loadConfig({ NODE_ENV: 'test', SESSION_SECRET: SECRET, ADMIN_PASSWORD: PASSWORD }), {
      logger: false,
    });
    const login = await app.inject({
      method: 'POST',
      url: '/api/admin/session',
      headers: jsonHeaders,
      payload: { password: PASSWORD },
    });
    const admin = { ...jsonHeaders, cookie: cookieOf(login) };

    // A human, and an automated browser with the same kind of user agent.
    await app.inject({
      method: 'POST',
      url: '/api/visits/ping',
      headers: { ...jsonHeaders, 'user-agent': CHROME_UA },
      payload: { deltaMs: 0, pageView: true },
    });
    await app.inject({
      method: 'POST',
      url: '/api/visits/ping',
      headers: { ...jsonHeaders, 'user-agent': CHROME_UA.replace('131.0', '132.0') },
      payload: { deltaMs: 0, pageView: true, automated: true },
    });

    const stats = (await app.inject({ method: 'GET', url: '/api/admin/stats?days=7&traffic=all', headers: admin })).json() as {
      visits: {
        totals: { visitors: number; humanVisitors: number; botVisitors: number };
        bots: Array<{ label: string; kind: string; visitors: number }>;
      };
    };
    expect(stats.visits.totals).toMatchObject({ visitors: 2, humanVisitors: 1, botVisitors: 1 });
    expect(stats.visits.bots).toEqual([expect.objectContaining({ label: 'Automated browser', kind: 'headless', visitors: 1 })]);

    // The visitor list behind the daily chart: per day, filterable, admin only, no IP.
    const today = new Date().toISOString().slice(0, 10);
    type VisitList = { total: number; items: Array<Record<string, unknown>> };
    const all = (await app.inject({ method: 'GET', url: `/api/admin/visits?day=${today}`, headers: admin })).json() as VisitList;
    expect(all.total).toBe(2);
    const bots = (await app.inject({ method: 'GET', url: `/api/admin/visits?day=${today}&traffic=bot`, headers: admin })).json() as VisitList;
    expect(bots.items).toEqual([
      expect.objectContaining({ isBot: true, botLabel: 'Automated browser', botKind: 'headless', device: 'desktop', pageViews: 1 }),
    ]);
    const humans = (await app.inject({ method: 'GET', url: '/api/admin/visits?days=7&traffic=human', headers: admin })).json() as VisitList;
    expect(humans.items).toEqual([expect.objectContaining({ isBot: false, source: 'Direct', sourceCategory: 'direct', kind: 'visitor' })]);
    expect(String(humans.items[0]!.visitorId)).toHaveLength(8);
    expect(JSON.stringify(all)).not.toMatch(/127\.0\.0\.1|"ip"/);
    expect((await app.inject({ method: 'GET', url: '/api/admin/visits?day=not-a-day', headers: admin })).statusCode).toBe(400);
    expect((await app.inject({ method: 'GET', url: '/api/admin/visits', headers: jsonHeaders })).statusCode).toBe(401);
    await app.close();
  });
});

describe('shop currency country', () => {
  it('prefers a proxy country header, then falls back to the browser timezone', () => {
    expect(shopVisitorCountry({ 'cf-ipcountry': 'RO' }, '127.0.0.1', 'Europe/Paris')).toBe('RO');
    expect(shopVisitorCountry({}, '127.0.0.1', 'Europe/Bucharest')).toBe('RO');
    expect(shopVisitorCountry({}, '127.0.0.1', 'Europe/Berlin')).not.toBe('RO');
    expect(shopVisitorCountry({}, '127.0.0.1')).toBeNull();
  });
});

describe('BNR feed addresses', () => {
  const xml = '<DataSet><Body><PublishingDate>2026-12-15</PublishingDate><Cube><Rate currency="EUR">5.3452</Rate></Cube></Body></DataSet>';
  const html = '<!doctype html><html><title>BNR</title></html>';

  it('uses curs.bnr.ro first and skips a feed that redirected to the HTML home page', async () => {
    const asked: string[] = [];
    const fetchImpl: typeof fetch = async (input) => {
      asked.push(String(input));
      return new Response(String(input).includes('curs.bnr.ro') ? html : xml, { status: 200 });
    };
    const rate = await fetchNationalEurToRonRate(fetchImpl);
    expect(asked[0]).toBe(BNR_RATES_URLS[0]);
    expect(asked[0]).toContain('curs.bnr.ro');
    expect(rate).toMatchObject({ eurToRon: 5.3452, source: 'bnr', bnrDate: '2026-12-15' });
  });

  it('falls back to ECB when no BNR address returns the XML feed', async () => {
    const fetchImpl: typeof fetch = async (input) =>
      String(input).includes('bnr.ro')
        ? new Response(html, { status: 200 })
        : new Response(JSON.stringify({ rates: { RON: 5.35 }, date: '2026-12-15' }), { status: 200 });
    expect(await fetchNationalEurToRonRate(fetchImpl)).toMatchObject({ eurToRon: 5.35, source: 'ecb' });
  });
});
