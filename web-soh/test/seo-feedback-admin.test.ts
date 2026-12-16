import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { ACADEMY_ARTICLES, filterAcademyArticles, findAcademyArticle } from '../src/shared/academy';
import { resolveInitialLocale } from '../src/client/app/preferences';
import { buildApp } from '../src/server/app';
import { loadConfig } from '../src/server/config';

const SECRET = 'z'.repeat(40);
const PASSWORD = 'correct-horse-battery';
const jsonHeaders = { 'sec-fetch-site': 'same-origin', 'content-type': 'application/json' };
const cookieOf = (res: { headers: Record<string, unknown> }) => String(res.headers['set-cookie']).split(';')[0]!;

describe('obfuscated admin routing', () => {
  it('blocks /admin, /admin.html, and /api/admin/* with 404 while serving the obfuscated admin route and API', async () => {
    const tmpDir = mkdtempSync(path.join(os.tmpdir(), 'soh-static-test-'));
    writeFileSync(
      path.join(tmpDir, 'index.html'),
      '<!doctype html><html><head><title>App</title></head><body><div id="root"></div></body></html>',
    );
    writeFileSync(
      path.join(tmpDir, 'admin.html'),
      '<!doctype html><html><head><title>Admin</title></head><body><div id="root"></div></body></html>',
    );
    const prevStatic = process.env.STATIC_DIR;
    process.env.STATIC_DIR = tmpDir;

    try {
      expect(loadConfig({ NODE_ENV: 'test', SESSION_SECRET: SECRET, ADMIN_PASSWORD: PASSWORD, ADMIN_PATH: 'c@ntr0l' }).adminPath).toBe('/c@ntr0l');
      const config = loadConfig({
        NODE_ENV: 'test',
        SESSION_SECRET: SECRET,
        ADMIN_PASSWORD: PASSWORD,
        ADMIN_PATH: '/ops-9x3v7q',
        PUBLIC_URL: 'https://sohastic.com',
      });
      expect(config.adminPath).toBe('/ops-9x3v7q');
      expect(config.adminApiPath).toBe('/api/_ops-9x3v7q');

      const app = await buildApp(config, { logger: false });

      // Direct guesses / scanners must get 404 + noindex
      for (const probe of ['/admin', '/admin/', '/admin.html', '/wp-admin', '/administrator', '/api/admin/session', '/api/admin/stats']) {
        const res = await app.inject({ method: 'GET', url: probe });
        expect(res.statusCode).toBe(404);
        expect(res.headers['x-robots-tag']).toContain('noindex');
      }

      // Obfuscated HTML entry point serves 200 with injected admin-api-base meta and noindex
      const adminPage = await app.inject({ method: 'GET', url: '/ops-9x3v7q' });
      expect(adminPage.statusCode).toBe(200);
      expect(adminPage.headers['x-robots-tag']).toBe('noindex, nofollow, noarchive');
      expect(adminPage.headers['cache-control']).toBe('no-store');
      expect(adminPage.body).toContain('<meta name="admin-api-base" content="/api/_ops-9x3v7q" />');

      // Obfuscated API works end to end
      const login = await app.inject({
        method: 'POST',
        url: '/api/_ops-9x3v7q/session',
        headers: jsonHeaders,
        payload: { password: PASSWORD },
      });
      expect(login.statusCode).toBe(200);
      const adminCookie = cookieOf(login);
      const sys = await app.inject({ method: 'GET', url: '/api/_ops-9x3v7q/system', headers: { cookie: adminCookie } });
      expect(sys.statusCode).toBe(200);
      expect(sys.json()).toMatchObject({ adminPath: '/ops-9x3v7q', adminApiPath: '/api/_ops-9x3v7q' });

      // Robots.txt must never expose the obfuscated admin route
      const robots = await app.inject({ method: 'GET', url: '/robots.txt' });
      expect(robots.body).not.toContain('ops-9x3v7q');

      await app.close();
    } finally {
      if (prevStatic === undefined) delete process.env.STATIC_DIR;
      else process.env.STATIC_DIR = prevStatic;
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});

describe('post-scan feedback and admin triage', () => {
  it('records deduplicated likes and issue reports and lets admin triage them', async () => {
    const app = await buildApp(
      loadConfig({ NODE_ENV: 'test', SESSION_SECRET: SECRET, ADMIN_PASSWORD: PASSWORD }),
      { logger: false },
    );
    const login = await app.inject({
      method: 'POST',
      url: '/api/admin/session',
      headers: jsonHeaders,
      payload: { password: PASSWORD },
    });
    const admin = { ...jsonHeaders, cookie: cookieOf(login) };

    const scanId = '11111111-2222-4333-8444-555555555555';

    // Submit like
    const like1 = await app.inject({
      method: 'POST',
      url: '/api/feedback',
      headers: jsonHeaders,
      payload: {
        kind: 'like',
        scanId,
        locale: 'en',
        context: { profileId: 'hyundai-kia', make: 'Hyundai', model: 'Kona Electric', year: 2021, transport: 'ble', soh: 95.4, verdict: 'excellent' },
      },
    });
    expect(like1.statusCode).toBe(201);
    expect(like1.json()).toMatchObject({ kind: 'like', duplicate: false, totalLikes: 1 });

    // Duplicate like for the same scanId is idempotent
    const like2 = await app.inject({
      method: 'POST',
      url: '/api/feedback',
      headers: jsonHeaders,
      payload: { kind: 'like', scanId },
    });
    expect(like2.statusCode).toBe(200);
    expect(like2.json()).toMatchObject({ duplicate: true, totalLikes: 1 });

    // Public session includes likes count
    const sess = await app.inject({ method: 'GET', url: '/api/session' });
    expect(sess.json()).toMatchObject({ feedbackStats: { likes: 1 } });

    // Issue report requires at least 5 chars
    const badIssue = await app.inject({
      method: 'POST',
      url: '/api/feedback',
      headers: jsonHeaders,
      payload: { kind: 'issue', category: 'readings', message: 'bad' },
    });
    expect(badIssue.statusCode).toBe(400);

    // Valid issue report
    const issue = await app.inject({
      method: 'POST',
      url: '/api/feedback',
      headers: jsonHeaders,
      payload: {
        kind: 'issue',
        scanId,
        category: 'readings',
        message: 'Pack voltage seemed 10V lower than dashboard.',
        contactEmail: 'driver@example.com',
        locale: 'ro',
        context: { profileId: 'hyundai-kia', make: 'Hyundai', model: 'Kona Electric', transport: 'ble', soh: 95.4 },
      },
    });
    expect(issue.statusCode).toBe(201);
    const issueId = (issue.json() as { id: string }).id;

    // Admin lists, filters, updates note/status, and deletes
    const listed = await app.inject({ method: 'GET', url: '/api/admin/feedback?kind=issue&status=open', headers: admin });
    expect(listed.statusCode).toBe(200);
    expect(listed.json()).toMatchObject({
      total: 1,
      stats: { likes: 1, issues: 1, openIssues: 1 },
    });

    const patched = await app.inject({
      method: 'PATCH',
      url: `/api/admin/feedback/${issueId}`,
      headers: admin,
      payload: { status: 'resolved', adminNote: 'Verified scaling factor for 2021 trim.' },
    });
    expect(patched.statusCode).toBe(200);
    expect(patched.json()).toMatchObject({ status: 'resolved', adminNote: 'Verified scaling factor for 2021 trim.' });

    const del = await app.inject({
      method: 'DELETE',
      url: `/api/admin/feedback/${issueId}`,
      headers: { 'sec-fetch-site': 'same-origin', cookie: admin.cookie },
    });
    expect(del.statusCode).toBe(204);

    await app.close();
  });
});

describe('SEO, sitemap, robots.txt, and Google AI mode visibility', () => {
  it('serves robots.txt, sitemap.xml, llms.txt, llms-full.txt and HTTP 200 HTML routes with JSON-LD', async () => {
    const tmpDir = mkdtempSync(path.join(os.tmpdir(), 'soh-seo-test-'));
    writeFileSync(
      path.join(tmpDir, 'index.html'),
      '<!doctype html><html><head><title>Base</title></head><body><div id="root"></div></body></html>',
    );
    const prevStatic = process.env.STATIC_DIR;
    process.env.STATIC_DIR = tmpDir;

    try {
      const app = await buildApp(
        loadConfig({ NODE_ENV: 'test', SESSION_SECRET: SECRET, ADMIN_PASSWORD: PASSWORD, PUBLIC_URL: 'https://sohastic.com' }),
        { logger: false },
      );
      const login = await app.inject({
        method: 'POST',
        url: '/api/admin/session',
        headers: jsonHeaders,
        payload: { password: PASSWORD },
      });
      const admin = { ...jsonHeaders, cookie: cookieOf(login) };

      const robots = await app.inject({ method: 'GET', url: '/robots.txt' });
      expect(robots.statusCode).toBe(200);
      expect(robots.headers['content-type']).toContain('text/plain');
      expect(robots.body).toContain('Allow: /academy');
      expect(robots.body).toContain('Allow: /faq');
      expect(robots.body).toContain('User-agent: Googlebot');
      expect(robots.body).toContain('User-agent: Google-Extended');
      expect(robots.body).toContain('Sitemap: https://sohastic.com/sitemap.xml');

      const sitemap = await app.inject({ method: 'GET', url: '/sitemap.xml' });
      expect(sitemap.statusCode).toBe(200);
      expect(sitemap.headers['content-type']).toContain('application/xml');
      expect(sitemap.body).toContain('<loc>https://sohastic.com/</loc>');
      expect(sitemap.body).toContain('<loc>https://sohastic.com/how-it-works</loc>');
      expect(sitemap.body).toContain('<loc>https://sohastic.com/academy</loc>');
      expect(sitemap.body).toContain('<loc>https://sohastic.com/faq</loc>');
      expect(sitemap.body).toContain('<loc>https://sohastic.com/shop</loc>');
      expect(sitemap.body).toContain('<loc>https://sohastic.com/gdpr</loc>');
      expect(sitemap.body).toContain('<loc>https://sohastic.com/terms</loc>');

      // Disabling shop excludes /shop from sitemap
      await app.inject({ method: 'PUT', url: '/api/admin/settings', headers: admin, payload: { shopEnabled: false } });
      const sitemapNoShop = await app.inject({ method: 'GET', url: '/sitemap.xml' });
      expect(sitemapNoShop.body).not.toContain('<loc>https://sohastic.com/shop</loc>');

      const llms = await app.inject({ method: 'GET', url: '/llms.txt' });
      expect(llms.statusCode).toBe(200);
      expect(llms.body).toContain('Hyundai / Kia');
      expect(llms.body).toContain('https://sohastic.com/academy');
      expect(llms.body).toContain('https://sohastic.com/');

      const llmsFull = await app.inject({ method: 'GET', url: '/llms-full.txt' });
      expect(llmsFull.statusCode).toBe(200);
      expect(llmsFull.body).toContain('Model 3 / Model Y');

      // Every public SPA route must return HTTP 200 (not 404) with canonical and Schema.org JSON-LD
      for (const route of ['/', '/how-it-works', '/academy', '/faq', '/gdpr', '/terms']) {
        const page = await app.inject({ method: 'GET', url: route });
        expect(page.statusCode).toBe(200);
        expect(page.headers['x-robots-tag']).toContain('index, follow');
        expect(page.body).toContain(`<link rel="canonical" href="https://sohastic.com${route}" />`);
        expect(page.body).toContain('<script type="application/ld+json">');
        expect(page.body).toContain('<noscript>');
      }

      // Unknown SPA paths carry X-Robots-Tag noindex; missing static assets return 404
      const missingSpa = await app.inject({ method: 'GET', url: '/non-existent-page-xyz' });
      expect(missingSpa.headers['x-robots-tag']).toContain('noindex');
      const missingAsset = await app.inject({ method: 'GET', url: '/assets/non-existent-bundle.js' });
      expect(missingAsset.statusCode).toBe(404);

      await app.close();
    } finally {
      if (prevStatic === undefined) delete process.env.STATIC_DIR;
      else process.env.STATIC_DIR = prevStatic;
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('exposes and persists autoDetectVehicle toggle between admin settings and /api/session', async () => {
    const app = await buildApp(
      loadConfig({ NODE_ENV: 'test', SESSION_SECRET: SECRET, ADMIN_PASSWORD: PASSWORD }),
      { logger: false },
    );
    const login = await app.inject({
      method: 'POST',
      url: '/api/admin/session',
      headers: jsonHeaders,
      payload: { password: PASSWORD },
    });
    const admin = { ...jsonHeaders, cookie: cookieOf(login) };

    const initialSession = await app.inject({ method: 'GET', url: '/api/session' });
    expect(initialSession.statusCode).toBe(200);
    expect(initialSession.json()).toMatchObject({ autoDetectVehicle: true });

    const updated = await app.inject({
      method: 'PUT',
      url: '/api/admin/settings',
      headers: admin,
      payload: { autoDetectVehicle: false },
    });
    expect(updated.statusCode).toBe(200);

    const disabledSession = await app.inject({ method: 'GET', url: '/api/session' });
    expect(disabledSession.json()).toMatchObject({ autoDetectVehicle: false });

    await app.inject({
      method: 'PUT',
      url: '/api/admin/settings',
      headers: admin,
      payload: { autoDetectVehicle: true },
    });
    const reEnabledSession = await app.inject({ method: 'GET', url: '/api/session' });
    expect(reEnabledSession.json()).toMatchObject({ autoDetectVehicle: true });

    await app.close();
  });
});

describe('visitor bot detection and traffic sources', () => {
  it('separates bots/crawlers from human visitors and classifies search, AI, and direct sources', async () => {
    const app = await buildApp(
      loadConfig({ NODE_ENV: 'test', SESSION_SECRET: SECRET, ADMIN_PASSWORD: PASSWORD }),
      { logger: false },
    );
    const login = await app.inject({
      method: 'POST',
      url: '/api/admin/session',
      headers: jsonHeaders,
      payload: { password: PASSWORD },
    });
    const admin = { ...jsonHeaders, cookie: cookieOf(login) };

    // 1. Human arriving from Google search
    await app.inject({
      method: 'GET',
      url: '/api/session',
      headers: {
        'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36',
        referer: 'https://www.google.ro/search?q=verificare+baterie+ev',
        'cf-ipcountry': 'RO',
      },
    });

    // 2. Human arriving from ChatGPT / AI mode
    await app.inject({
      method: 'POST',
      url: '/api/visits/ping',
      headers: {
        ...jsonHeaders,
        'user-agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36',
        'x-forwarded-for': '81.180.10.22',
      },
      payload: {
        deltaMs: 5000,
        pageView: true,
        ref: 'https://chatgpt.com/',
        tz: 'Europe/Bucharest',
      },
    });

    // 3. Search crawler and AI crawler hitting SEO endpoints
    await app.inject({
      method: 'GET',
      url: '/robots.txt',
      headers: { 'user-agent': 'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)' },
    });
    await app.inject({
      method: 'GET',
      url: '/llms.txt',
      headers: { 'user-agent': 'Mozilla/5.0 AppleWebKit/537.36 (compatible; GPTBot/1.2; +https://openai.com/gptbot)' },
    });

    const allStats = (await app.inject({ method: 'GET', url: '/api/admin/stats?days=7&traffic=all', headers: admin })).json() as {
      visits: {
        totals: { visitors: number; humanVisitors: number; botVisitors: number };
        sources: Array<{ source: string; category: string; visitors: number }>;
        bots: Array<{ label: string; kind: string; visitors: number }>;
      };
    };
    expect(allStats.visits.totals).toMatchObject({ visitors: 4, humanVisitors: 2, botVisitors: 2 });
    expect(allStats.visits.sources).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ source: 'Google', category: 'search' }),
        expect.objectContaining({ source: 'ChatGPT', category: 'ai' }),
      ]),
    );
    expect(allStats.visits.bots).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ label: 'Googlebot', kind: 'search_crawler' }),
        expect.objectContaining({ label: 'GPTBot', kind: 'ai_crawler' }),
      ]),
    );

    const humanOnly = (await app.inject({ method: 'GET', url: '/api/admin/stats?days=7&traffic=human', headers: admin })).json() as {
      visits: { filter: string; totals: { visitors: number } };
    };
    expect(humanOnly.visits.filter).toBe('human');
    expect(humanOnly.visits.totals.visitors).toBe(2);

    const botOnly = (await app.inject({ method: 'GET', url: '/api/admin/stats?days=7&traffic=bot', headers: admin })).json() as {
      visits: { filter: string; totals: { visitors: number } };
    };
    expect(botOnly.visits.filter).toBe('bot');
    expect(botOnly.visits.totals.visitors).toBe(2);

    await app.close();
  });
});

describe('Romania locale auto-detection & EV HV Academy knowledge base', () => {
  it('defaults initial locale to RO for Europe/Bucharest or Romanian browser unless manually saved', () => {
    expect(resolveInitialLocale({ timeZone: 'Europe/Bucharest', navigatorLanguage: 'en-US' })).toBe('ro');
    expect(resolveInitialLocale({ navigatorLanguage: 'ro-RO', timeZone: 'UTC' })).toBe('ro');
    expect(resolveInitialLocale({ navigatorLanguages: ['en-US', 'ro'], timeZone: 'Europe/London' })).toBe('ro');
    expect(resolveInitialLocale({ savedLang: 'en', timeZone: 'Europe/Bucharest', navigatorLanguage: 'ro-RO' })).toBe('en');
    expect(resolveInitialLocale({ timeZone: 'Europe/Berlin', navigatorLanguage: 'en-US' })).toBe('en');
  });

  it('returns visitorCountry RO from /api/session when geo header or Bucharest timezone is present', async () => {
    const app = await buildApp(
      loadConfig({ NODE_ENV: 'test', SESSION_SECRET: SECRET, ADMIN_PASSWORD: PASSWORD }),
      { logger: false },
    );
    const byHeader = await app.inject({ method: 'GET', url: '/api/session', headers: { 'cf-ipcountry': 'RO' } });
    expect(byHeader.statusCode).toBe(200);
    expect(byHeader.json()).toMatchObject({ visitorCountry: 'RO' });

    const byTz = await app.inject({ method: 'GET', url: '/api/session?tz=Europe%2FBucharest' });
    expect(byTz.statusCode).toBe(200);
    expect(byTz.json()).toMatchObject({ visitorCountry: 'RO' });
    await app.close();
  });

  it('maintains uniquely indexed bilingual EV HV Academy articles and supports category/keyword filtering', () => {
    expect(ACADEMY_ARTICLES.length).toBeGreaterThanOrEqual(8);
    const ids = new Set(ACADEMY_ARTICLES.map((a) => a.id));
    const indexes = new Set(ACADEMY_ARTICLES.map((a) => a.index));
    expect(ids.size).toBe(ACADEMY_ARTICLES.length);
    expect(indexes.size).toBe(ACADEMY_ARTICLES.length);

    expect(findAcademyArticle('hv-pack-architecture')?.index).toBe('01');
    const troubleshootingRo = filterAcademyArticles('troubleshooting', '12V', 'ro');
    expect(troubleshootingRo.some((a) => a.id === 'troubleshooting-dtcs-no-ready-12v')).toBe(true);
  });
});


