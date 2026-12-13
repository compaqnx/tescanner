/**
 * The public battery passport: /p/<slug>.
 *
 * Rendered on the server as plain HTML so that it opens instantly, works
 * without JavaScript, survives being forwarded, and shows a proper preview
 * when the link is pasted into a chat. It is read-only and needs no sign-in;
 * the owner decides what it shows and can switch it off at any time.
 */
import type { FastifyInstance } from 'fastify';
import { DEFAULT_SITE_NAME, deriveBrandPalette, isSafeLogoDataUrl } from '../../shared/branding.js';
import { assess } from '../../shared/health.js';
import { formatDateTime, formatNumber, translator, type MessageKey } from '../../shared/i18n/index.js';
import { buildSections } from '../../shared/presentation.js';
import { LOCALES, type Locale } from '../../shared/report.js';
import type { Context } from '../context.js';
import type { ReportRecord } from '../store/reports.js';

const escape = (value: unknown): string =>
  String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

const STYLE = `:root {
  color-scheme: light dark;
  --bg: #ffffff; --card: #ffffff; --inset: #f6f7f9; --text: #0a0a0c; --text-2: #4b5563; --line: #e5e7eb;
  --good: #059669; --watch: #d97706; --bad: #dc2626; --accent: #1e50ff;
}
@media (prefers-color-scheme: dark) {
  :root { --bg: #09090b; --card: #111114; --inset: #18181c; --text: #fafafa; --text-2: #a1a1aa; --line: #26262e; --accent: #4d74ff; }
}
* { box-sizing: border-box; }
body { margin: 0; background: var(--bg); color: var(--text);
  font: 15px/1.55 "Plus Jakarta Sans", system-ui, -apple-system, sans-serif; -webkit-font-smoothing: antialiased; }
.topbar { border-bottom: 1px solid var(--line); background: var(--card); }
.topbar-inner { max-width: 860px; margin: 0 auto; height: 60px; padding: 0 20px; display: flex; align-items: center; justify-content: space-between; gap: 16px; border-left: 1px solid var(--line); border-right: 1px solid var(--line); }
.brand { display: inline-flex; align-items: center; gap: 10px; font-weight: 700; font-size: 1rem; letter-spacing: -0.025em; color: var(--text); text-decoration: none; }
.brand img { height: 28px; width: auto; max-width: 140px; object-fit: contain; border-radius: 4px; }
.brand-mark { display: inline-flex; align-items: center; justify-content: center; width: 28px; height: 28px; border-radius: 6px; background: var(--accent); color: #fff; font-weight: 800; font-size: 13px; }
main { max-width: 860px; margin: 0 auto; padding: 28px 20px 64px; display: grid; gap: 18px; border-left: 1px solid var(--line); border-right: 1px solid var(--line); min-height: calc(100vh - 61px); }
.card { background: var(--card); border: 1px solid var(--line); border-radius: 8px; padding: 24px; }
h1 { font-size: clamp(1.5rem, 3.2vw, 2.15rem); font-weight: 700; letter-spacing: -0.03em; line-height: 1.1; margin: 0 0 8px; }
h2 { font-size: 0.85rem; font-weight: 600; margin: 0 0 14px; color: var(--text-2); letter-spacing: -0.01em; }
p { margin: 0 0 8px; }
.sub { color: var(--text-2); margin: 0; font-size: 0.925rem; }
.hero { display: flex; gap: 28px; align-items: center; flex-wrap: wrap; padding-top: 16px; border-top: 1px solid var(--line); }
.soh { font-size: 3.1rem; font-weight: 800; line-height: 1; font-variant-numeric: tabular-nums; font-family: "JetBrains Mono", ui-monospace, monospace; letter-spacing: -0.03em; }
.verdict { font-weight: 700; font-size: 1.2rem; margin-bottom: 4px; letter-spacing: -0.02em; }
.good { color: var(--good); } .watch { color: var(--watch); } .bad { color: var(--bad); }
table { width: 100%; border-collapse: collapse; }
td { padding: 10px 0; border-bottom: 1px solid var(--line); vertical-align: top; font-size: 0.925rem; }
td:first-child { color: var(--text-2); padding-right: 16px; }
td:last-child { text-align: right; font-weight: 600; font-variant-numeric: tabular-nums; font-family: "JetBrains Mono", ui-monospace, monospace; }
tr:last-child td { border-bottom: 0; }
.bars { display: grid; gap: 8px; }
.bar { display: grid; grid-template-columns: 9.5rem 1fr auto; gap: 12px; align-items: center; font-variant-numeric: tabular-nums; font-size: 0.875rem; }
.bar span:first-child { color: var(--text-2); }
.track { background: var(--inset); border: 1px solid var(--line); border-radius: 999px; height: 8px; overflow: hidden; }
.fill { background: var(--accent); height: 100%; border-radius: 999px; }
footer { max-width: 860px; margin: 12px auto 0; color: var(--text-2); font-size: .825rem; text-align: center; }
a { color: var(--accent); }
.vin { font-family: "JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, monospace; }
@media (max-width: 640px) { .topbar-inner, main { border-left: 0; border-right: 0; padding-left: 16px; padding-right: 16px; } .card { padding: 18px; } .bar { grid-template-columns: 1fr auto; } .bar .track { grid-column: 1 / -1; order: 3; } }`;

function page(options: {
  title: string;
  description: string;
  body: string;
  locale: string;
  siteName: string;
  brandColor: string;
  logoDataUrl: string;
}): string {
  const palette = deriveBrandPalette(options.brandColor);
  const logoHtml = isSafeLogoDataUrl(options.logoDataUrl)
    ? `<img src="${escape(options.logoDataUrl)}" alt="${escape(options.siteName)}">`
    : `<span class="brand-mark" aria-hidden="true">⚡</span>`;
  return `<!doctype html>
<html lang="${escape(options.locale)}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escape(options.title)}</title>
<meta name="description" content="${escape(options.description)}">
<meta name="robots" content="noindex, nofollow">
<meta property="og:type" content="website">
<meta property="og:title" content="${escape(options.title)}">
<meta property="og:description" content="${escape(options.description)}">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=JetBrains+Mono:wght@400;600;700&family=Plus+Jakarta+Sans:wght@400;500;600;700;800&display=swap" rel="stylesheet">
<link rel="stylesheet" href="/p/passport.css">
<style>:root { --accent: ${escape(palette.light.accent)}; } @media (prefers-color-scheme: dark) { :root { --accent: ${escape(palette.dark.accent)}; } }</style>
</head>
<body>
<header class="topbar">
  <div class="topbar-inner">
    <a class="brand" href="/">${logoHtml}<span>${escape(options.siteName)}</span></a>
  </div>
</header>
<main>
${options.body}
</main>
</body>
</html>
`;
}

const verdictClass = (verdict: string): string =>
  verdict === 'excellent' || verdict === 'good' ? 'good' : verdict === 'fair' ? 'watch' : verdict === 'unknown' ? '' : 'bad';

export function registerPassportRoutes(app: FastifyInstance, ctx: Context): void {
  const { store } = ctx;

  app.get('/p/passport.css', async (_request, reply) =>
    reply.header('Content-Type', 'text/css; charset=utf-8').header('Cache-Control', 'public, max-age=3600').send(STYLE),
  );

  /**
   * Where the QR code of a PDF report or summary image leads. It opens the
   * owner's battery passport when one is live for that scan or car; otherwise
   * it says so, and shows nothing about the car.
   */
  app.get('/v/:id', { config: { rateLimit: { max: 60, timeWindow: '1 minute' } } }, async (request, reply) => {
    const id = (request.params as { id: string }).id;
    const requested = (request.query as { lang?: string }).lang;
    const record = /^[0-9a-f-]{36}$/i.test(id) ? store.reports.get(id.toLowerCase()) : null;
    const passport = record?.userId != null ? store.passports.liveForReport(record.userId, { id: record.id, vin: record.vin }) : null;
    if (passport) {
      return reply.header('Cache-Control', 'no-store').header('X-Robots-Tag', 'noindex, nofollow').redirect(`/p/${passport.slug}`, 302);
    }

    const settings = store.settings.get();
    const siteName = settings.siteName || DEFAULT_SITE_NAME;
    const fromHeader = (request.headers['accept-language'] ?? '').toLowerCase().slice(0, 2);
    const locale: Locale = (LOCALES as readonly string[]).includes(requested ?? '')
      ? (requested as Locale)
      : (LOCALES as readonly string[]).includes(fromHeader)
        ? (fromHeader as Locale)
        : 'en';
    const t = translator(locale);
    const title = t('verify.notShared.title');
    const issued = record
      ? `<p class="sub">${escape(t('verify.issued', { site: siteName, date: formatDateTime(locale, new Date(record.scannedAt).toISOString()) }))}</p>`
      : '';
    const body = `
<section class="card">
  <h1>${escape(title)}</h1>
  <p class="sub">${escape(t(record ? 'verify.notShared.body' : 'verify.unknown.body'))}</p>
  ${issued}
</section>
<section class="card">
  <h2>${escape(t('verify.buyer.title'))}</h2>
  <p class="sub">${escape(t('verify.buyer.body'))}</p>
</section>
<footer>${escape(t('passport.footer'))}</footer>`;
    return reply
      .code(record ? 200 : 404)
      .header('Content-Type', 'text/html; charset=utf-8')
      .header('Cache-Control', 'no-store')
      .header('X-Robots-Tag', 'noindex, nofollow')
      .send(
        page({
          title,
          description: t(record ? 'verify.notShared.body' : 'verify.unknown.body'),
          body,
          locale,
          siteName,
          brandColor: settings.brandColor,
          logoDataUrl: settings.logoDataUrl,
        }),
      );
  });

  app.get('/p/:slug', { config: { rateLimit: { max: 120, timeWindow: '1 minute' } } }, async (request, reply) => {
    const slug = (request.params as { slug: string }).slug;
    const requested = (request.query as { lang?: string }).lang;
    const passport = store.passports.bySlug(slug);
    const settings = store.settings.get();
    const siteName = settings.siteName || DEFAULT_SITE_NAME;
    const gone = (message: string, title: string) =>
      reply
        .code(404)
        .header('Content-Type', 'text/html; charset=utf-8')
        .header('Cache-Control', 'no-store')
        .send(
          page({
            title,
            description: message,
            locale: 'en',
            siteName,
            brandColor: settings.brandColor,
            logoDataUrl: settings.logoDataUrl,
            body: `<section class="card"><h1>${escape(title)}</h1><p class="sub">${escape(message)}</p></section>`,
          }),
        );

    if (!passport) return gone('This link does not exist. Ask the owner for a new one.', 'Battery passport not found');
    if (!store.passports.isLive(passport)) return gone('The owner has switched this link off.', 'Battery passport unavailable');

    const reports = store.reports.forPassport(passport.userId, { vin: passport.vin, reportId: passport.reportId });
    if (reports.length === 0) return gone('There are no scans behind this link.', 'Battery passport empty');

    const latest = reports[0]!;
    const locale: Locale = (LOCALES as readonly string[]).includes(requested ?? '') ? (requested as Locale) : ((latest.locale as Locale) ?? 'en');
    const t = translator(locale);
    const full = store.reports.getReport(latest.id);

    const car = [latest.make, latest.model, latest.year].filter(Boolean).join(' ') || t('results.vehicle');
    const vinText = passport.showVin ? (latest.vin ?? '') : latest.vin ? `…${latest.vin.slice(-6)}` : '';
    const soh = latest.soh;
    const sohText = soh === null ? '—' : `${formatNumber(locale, soh, 1)}%`;
    const verdict = t(`verdict.${latest.verdict}` as MessageKey);

    const rows: string[] = [];
    if (full) {
      const sections = buildSections(full, assess(full), locale);
      const wanted = passport.showCells ? [...sections.vehicle, ...sections.battery, ...sections.charging] : [...sections.vehicle, ...sections.battery];
      for (const row of wanted) {
        if (!passport.showVin && row.key === 'field.vin') continue;
        rows.push(`<tr><td>${escape(t(row.key))}</td><td>${escape(row.value)}</td></tr>`);
      }
    }

    const history = reports
      .map((report: ReportRecord) => {
        const value = report.soh === null ? '—' : `${formatNumber(locale, report.soh, 1)}%`;
        const width = report.soh === null ? 0 : Math.max(2, Math.min(100, report.soh));
        return `<div class="bar"><span>${escape(formatDateTime(locale, new Date(report.scannedAt).toISOString()))}</span>
          <span class="track"><span class="fill" style="width:${width}%"></span></span><span>${escape(value)}</span></div>`;
      })
      .join('\n');

    const company = settings.companyName;
    const title = `${car} — ${t('results.soh')} ${sohText}`;
    const description = `${t('report.title')}: ${car}${vinText ? ` (${vinText})` : ''}, ${sohText}, ${verdict}.`;

    const body = `
<section class="card">
  <h1>${escape(passport.label || car)}</h1>
  <p class="sub">${escape(car)}${vinText ? ` · <span class="vin">${escape(vinText)}</span>` : ''}</p>
  <div class="hero" style="margin-top:16px">
    <div>
      <div class="soh ${verdictClass(latest.verdict)}">${escape(sohText)}</div>
      <p class="sub">${escape(t('results.soh'))}</p>
    </div>
    <div>
      <div class="verdict ${verdictClass(latest.verdict)}">${escape(verdict)}</div>
      <p class="sub">${escape(t(`verdict.${latest.verdict}.desc` as MessageKey))}</p>
      <p class="sub">${escape(t('passport.lastScan', { date: formatDateTime(locale, new Date(latest.scannedAt).toISOString()) }))}</p>
    </div>
  </div>
</section>
${reports.length > 1 ? `<section class="card"><h2>${escape(t('passport.history'))}</h2><div class="bars">${history}</div></section>` : ''}
${rows.length ? `<section class="card"><h2>${escape(t('passport.details'))}</h2><table>${rows.join('\n')}</table></section>` : ''}
<section class="card">
  <h2>${escape(t('passport.about'))}</h2>
  <p class="sub">${escape(t('passport.aboutBody'))}</p>
  <p class="sub">${escape(t('passport.issuedBy', { company: company || siteName }))}</p>
</section>
<footer>${escape(t('passport.footer'))}</footer>`;

    store.passports.countViewed(passport.userId, passport.id);
    return reply
      .header('Content-Type', 'text/html; charset=utf-8')
      .header('Cache-Control', 'no-store')
      .header('X-Robots-Tag', 'noindex, nofollow')
      .send(
        page({
          title,
          description,
          body,
          locale,
          siteName,
          brandColor: settings.brandColor,
          logoDataUrl: settings.logoDataUrl,
        }),
      );
  });
}
