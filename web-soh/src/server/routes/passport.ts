/**
 * The public battery passport: /p/<slug>.
 *
 * Rendered on the server as plain HTML so that it opens instantly, works
 * without JavaScript, survives being forwarded, and shows a proper preview
 * when the link is pasted into a chat. It is read-only and needs no sign-in;
 * the owner decides what it shows and can switch it off at any time.
 */
import type { FastifyInstance } from 'fastify';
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
  --bg: #f8fafc; --card: #ffffff; --inset: #f1f5f9; --text: #0f172a; --text-2: #475569; --line: #e2e8f0;
  --good: #059669; --watch: #d97706; --bad: #dc2626; --accent: #1d4ed8;
}
@media (prefers-color-scheme: dark) {
  :root { --bg: #0b0f17; --card: #111827; --inset: #161f30; --text: #f1f5f9; --text-2: #94a3b8; --line: #1e293b; --accent: #3b82f6; }
}
* { box-sizing: border-box; }
body { margin: 0; padding: 28px 16px 64px; background: var(--bg); color: var(--text);
  font: 15px/1.55 "DM Sans", "Plus Jakarta Sans", system-ui, -apple-system, sans-serif; -webkit-font-smoothing: antialiased; }
main { max-width: 820px; margin: 0 auto; display: grid; gap: 18px; }
.card { background: var(--card); border: 1px solid var(--line); border-radius: 14px; padding: 24px; }
h1 { font-size: clamp(1.35rem, 3vw, 1.75rem); font-weight: 700; letter-spacing: -0.02em; margin: 0 0 6px; }
h2 { font-size: 0.85rem; font-weight: 600; margin: 0 0 14px; text-transform: uppercase; letter-spacing: .05em; color: var(--text-2); }
p { margin: 0 0 8px; }
.sub { color: var(--text-2); margin: 0; font-size: 0.925rem; }
.hero { display: flex; gap: 28px; align-items: center; flex-wrap: wrap; padding-top: 14px; border-top: 1px solid var(--line); }
.soh { font-size: 3.1rem; font-weight: 800; line-height: 1; font-variant-numeric: tabular-nums; font-family: "JetBrains Mono", ui-monospace, monospace; }
.verdict { font-weight: 700; font-size: 1.2rem; margin-bottom: 4px; }
.good { color: var(--good); } .watch { color: var(--watch); } .bad { color: var(--bad); }
table { width: 100%; border-collapse: collapse; }
td { padding: 10px 0; border-bottom: 1px solid var(--line); vertical-align: top; font-size: 0.925rem; }
td:first-child { color: var(--text-2); padding-right: 16px; }
td:last-child { text-align: right; font-weight: 600; font-variant-numeric: tabular-nums; font-family: "JetBrains Mono", ui-monospace, monospace; }
tr:last-child td { border-bottom: 0; }
.bars { display: grid; gap: 8px; }
.bar { display: grid; grid-template-columns: 9.5rem 1fr auto; gap: 12px; align-items: center; font-variant-numeric: tabular-nums; font-size: 0.875rem; }
.bar span:first-child { color: var(--text-2); }
.track { background: var(--inset); border: 1px solid var(--line); border-radius: 999px; height: 9px; overflow: hidden; }
.fill { background: var(--accent); height: 100%; border-radius: 999px; }
footer { max-width: 820px; margin: 24px auto 0; color: var(--text-2); font-size: .85rem; text-align: center; }
a { color: var(--accent); }
.vin { font-family: "JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, monospace; }
@media (max-width: 540px) { .card { padding: 18px; } .bar { grid-template-columns: 1fr auto; } .bar .track { grid-column: 1 / -1; order: 3; } }`;

function page(options: { title: string; description: string; body: string; locale: string }): string {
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
<link rel="stylesheet" href="/p/passport.css">
</head>
<body>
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

  app.get('/p/:slug', { config: { rateLimit: { max: 120, timeWindow: '1 minute' } } }, async (request, reply) => {
    const slug = (request.params as { slug: string }).slug;
    const requested = (request.query as { lang?: string }).lang;
    const passport = store.passports.bySlug(slug);
    const gone = (message: string, title: string) =>
      reply
        .code(404)
        .header('Content-Type', 'text/html; charset=utf-8')
        .header('Cache-Control', 'no-store')
        .send(page({ title, description: message, locale: 'en', body: `<section class="card"><h1>${escape(title)}</h1><p class="sub">${escape(message)}</p></section>` }));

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

    const company = store.settings.get().companyName;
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
  <p class="sub">${escape(t('passport.issuedBy', { company: company || t('app.name') }))}</p>
</section>
<footer>${escape(t('passport.footer'))}</footer>`;

    store.passports.countViewed(passport.userId, passport.id);
    return reply
      .header('Content-Type', 'text/html; charset=utf-8')
      // Not indexed and not cached: the owner can switch the link off at any moment.
      .header('Cache-Control', 'no-store')
      .header('X-Robots-Tag', 'noindex, nofollow')
      .send(page({ title, description, body, locale }));
  });
}
