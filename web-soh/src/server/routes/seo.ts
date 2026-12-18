/**
 * Search Engine Optimization (Google, Bing) & AI Mode / LLM visibility routes:
 *   - GET /robots.txt
 *   - GET /sitemap.xml
 *   - GET /llms.txt
 *   - GET /llms-full.txt
 *   - Route-specific HTML metadata, canonical tags, OpenGraph, Twitter Cards,
 *     Schema.org JSON-LD, and <noscript> semantic fallback with HTTP 200.
 *
 * Security rule: NEVER include or reference the obfuscated admin path here.
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { ACADEMY_ARTICLES } from '../../shared/academy.js';
import { DEFAULT_SITE_NAME } from '../../shared/branding.js';
import { PROFILES } from '../../shared/profiles.js';
import type { Config } from '../config.js';
import type { Context } from '../context.js';
import { classifyTraffic } from '../utils/traffic.js';

const DEFAULT_CANONICAL_ORIGIN = 'https://sohastic.com';

const escapeHtml = (value: string): string =>
  value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

const escapeXml = (value: string): string =>
  value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');

export function resolveOrigin(request: FastifyRequest, config: Config): string {
  if (config.publicUrl) return config.publicUrl;
  const host = String(request.headers.host ?? '').trim();
  if (host && !/^localhost(?::|$)|^127\.|^0\.0\.0\.0(?::|$)/.test(host)) {
    return `${request.protocol}://${host}`;
  }
  return DEFAULT_CANONICAL_ORIGIN;
}

interface RouteSeoSpec {
  path: string;
  title: string;
  description: string;
  robots: string;
  ogType: string;
  jsonLd: (origin: string, siteName: string, ctx: Context) => Array<Record<string, unknown>>;
  noscriptHtml: (siteName: string) => string;
}

const FAQ_ENTRIES = [
  {
    q: 'How does Sohastic check EV battery State of Health (SOH) in the browser?',
    a: 'Sohastic connects directly from Chrome or Edge via Web Bluetooth or Web Serial to an ELM327 OBD-II adapter (such as vLinker MC+/BM+ or OBDLink CX/MX+), reads live Battery Management System (BMS) capacity, cell voltages, temperatures, and fault codes, and computes battery health instantly.',
  },
  {
    q: 'Which electric vehicles are supported by Sohastic?',
    a: 'Sohastic supports Hyundai and Kia EVs (Kona Electric, Ioniq 5/6, Niro EV, EV6), Tesla Model 3/Y/S/X (with diagnostic harness), Nissan Leaf and e-NV200, Volkswagen Group MEB/MQB EVs (ID.3, ID.4, ID.5, ID.7, Skoda Enyaq, Cupra Born, Audi Q4 e-tron), smart EQ, Mercedes-Benz EQA/EQB live telemetry, plus generic OBD-II.',
  },
  {
    q: 'Does Sohastic store my vehicle data or VIN?',
    a: 'Public visitors can scan and inspect full results in the browser without storing vehicle data on the server. Signed-in users and workshops control report retention, and VINs are treated as personal data under EU GDPR.',
  },
  {
    q: 'Can I share a verified battery health report with buyers?',
    a: 'Yes. Sohastic generates downloadable PDF battery health certificates with QR verification and live Battery Passport links showing SOH, degradation trends, cell balance, and pack metrics.',
  },
];

function buildProfileSummaryList(): string {
  return PROFILES.filter((p) => p.id !== 'generic')
    .map((p) => `<li><strong>${escapeHtml(p.make)}</strong> — ${escapeHtml(p.name)} (${escapeHtml(p.years)})</li>`)
    .join('\n');
}

const ROUTES: Record<string, RouteSeoSpec> = {
  '/': {
    path: '/',
    title: 'Sohastic — Browser EV Battery Health (SOH) Scanner & OBD Diagnostics',
    description:
      'Check electric vehicle high-voltage battery State of Health (SOH), cell voltages, temperatures, and degradation directly in your browser using Web Bluetooth or USB OBD-II adapters.',
    robots: 'index, follow, max-snippet:-1, max-image-preview:large, max-video-preview:-1',
    ogType: 'website',
    jsonLd: (origin, siteName) => [
      {
        '@context': 'https://schema.org',
        '@type': 'WebApplication',
        name: siteName,
        alternateName: 'Sohastic EV Battery Health',
        url: `${origin}/`,
        applicationCategory: 'UtilitiesApplication',
        operatingSystem: 'Web Browser (Chrome, Edge, Android, macOS, Windows, Linux)',
        browserRequirements: 'Requires Web Bluetooth or Web Serial for live OBD-II hardware scanning; demo simulator runs in any modern browser.',
        offers: {
          '@type': 'Offer',
          price: '0',
          priceCurrency: 'EUR',
        },
        featureList: [
          'EV Battery State of Health (SOH) estimation',
          'Individual cell voltage balance & delta (mV)',
          'Battery module temperature monitoring',
          'OBD-II diagnostic trouble codes (DTC)',
          'Downloadable PDF Battery Health Report & QR Battery Passport',
        ],
      },
      {
        '@context': 'https://schema.org',
        '@type': 'Organization',
        name: siteName,
        url: origin,
        logo: `${origin}/favicon.svg`,
      },
      {
        '@context': 'https://schema.org',
        '@type': 'FAQPage',
        mainEntity: FAQ_ENTRIES.map((item) => ({
          '@type': 'Question',
          name: item.q,
          acceptedAnswer: {
            '@type': 'Answer',
            text: item.a,
          },
        })),
      },
    ],
    noscriptHtml: (siteName) => `
      <main style="max-width:860px;margin:40px auto;padding:0 20px;font-family:system-ui,sans-serif;line-height:1.6">
        <h1>${escapeHtml(siteName)} — EV Battery Health (SOH) Directly in Your Browser</h1>
        <p>Check high-voltage EV battery State of Health (SOH), cell voltage balance, module temperatures, and BMS diagnostic codes directly from your browser via Web Bluetooth or Web Serial OBD-II adapters — no mobile app install required.</p>
        <h2>Supported Electric Vehicles</h2>
        <ul>${buildProfileSummaryList()}</ul>
        <h2>Key Features &amp; Navigation</h2>
        <ul>
          <li><a href="/how-it-works">How EV Battery Diagnostics Works</a></li>
          <li><a href="/shop">Compatible OBD-II Scanners &amp; EV Diagnostic Adapters</a></li>
          <li><a href="/gdpr">GDPR &amp; Privacy Policy</a></li>
          <li><a href="/terms">Terms &amp; Conditions</a></li>
        </ul>
      </main>`,
  },
  '/how-it-works': {
    path: '/how-it-works',
    title: 'How EV Battery Diagnostics Work — Sohastic SOH Scanner Guide',
    description:
      'Step-by-step guide to measuring EV battery State of Health (SOH), supported Bluetooth/USB OBD-II adapters, cell delta analysis, and PDF battery passports.',
    robots: 'index, follow, max-snippet:-1, max-image-preview:large, max-video-preview:-1',
    ogType: 'article',
    jsonLd: (origin, siteName) => [
      {
        '@context': 'https://schema.org',
        '@type': 'HowTo',
        name: 'How to scan an EV battery State of Health (SOH) in your browser',
        description: 'Connect an ELM327 Bluetooth or USB OBD-II adapter to your EV and generate a verified battery health report with Sohastic.',
        step: [
          { '@type': 'HowToStep', name: 'Prepare', text: 'Select your EV family or choose automatic VIN detection, and switch the vehicle to READY / ignition mode.' },
          { '@type': 'HowToStep', name: 'Connect OBD-II adapter', text: 'Plug in a compatible Web Bluetooth (BLE) or USB serial ELM327 adapter and pair from Chrome or Edge.' },
          { '@type': 'HowToStep', name: 'Read BMS telemetry', text: 'Sohastic queries the battery management system for capacity, SOH, cell voltages, temperatures, and fault codes.' },
          { '@type': 'HowToStep', name: 'Export PDF & Passport', text: 'Review cell balance and verdict, download a PDF health certificate, or publish a Battery Passport.' },
        ],
      },
      {
        '@context': 'https://schema.org',
        '@type': 'BreadcrumbList',
        itemListElement: [
          { '@type': 'ListItem', position: 1, name: siteName, item: `${origin}/` },
          { '@type': 'ListItem', position: 2, name: 'How it works', item: `${origin}/how-it-works` },
        ],
      },
    ],
    noscriptHtml: (siteName) => `
      <main style="max-width:860px;margin:40px auto;padding:0 20px;font-family:system-ui,sans-serif;line-height:1.6">
        <h1>How ${escapeHtml(siteName)} EV Battery Diagnostics Work</h1>
        <p>Connect a compatible ELM327 Bluetooth LE or USB OBD-II adapter in Chrome or Edge to inspect high-voltage battery State of Health, cell balance, thermal modules, and fault codes.</p>
        <h2>Supported EV Families</h2>
        <ul>${buildProfileSummaryList()}</ul>
      </main>`,
  },
  '/academy': {
    path: '/academy',
    title: 'EV High-Voltage (HV) Academy & Troubleshooting — Sohastic EV',
    description:
      'Comprehensive indexed guides explaining how EV high-voltage battery packs, BMS SOH estimation, cell balancing, cooling loops, isolation safety, and HV fault troubleshooting work.',
    robots: 'index, follow, max-snippet:-1, max-image-preview:large, max-video-preview:-1',
    ogType: 'website',
    jsonLd: (origin, siteName) => [
      {
        '@context': 'https://schema.org',
        '@type': 'CollectionPage',
        name: `EV High-Voltage Academy — ${siteName}`,
        url: `${origin}/academy`,
        hasPart: ACADEMY_ARTICLES.map((article) => ({
          '@type': 'TechArticle',
          position: Number(article.index),
          headline: article.title.en,
          description: article.summary.en,
          url: `${origin}/academy#${article.id}`,
        })),
      },
      {
        '@context': 'https://schema.org',
        '@type': 'BreadcrumbList',
        itemListElement: [
          { '@type': 'ListItem', position: 1, name: siteName, item: `${origin}/` },
          { '@type': 'ListItem', position: 2, name: 'EV HV Academy', item: `${origin}/academy` },
        ],
      },
    ],
    noscriptHtml: (siteName) => `
      <main style="max-width:860px;margin:40px auto;padding:0 20px;font-family:system-ui,sans-serif;line-height:1.6">
        <h1>${escapeHtml(siteName)} — EV High-Voltage Academy &amp; Troubleshooting</h1>
        <ul>
          ${ACADEMY_ARTICLES.map((a) => `<li><strong>${escapeHtml(a.index)}</strong>: ${escapeHtml(a.title.en)} — ${escapeHtml(a.summary.en)}</li>`).join('\n')}
        </ul>
      </main>`,
  },
  '/faq': {
    path: '/faq',
    title: 'FAQs & Troubleshooting — Sohastic EV Battery Health Scanner',
    description:
      'Answers and troubleshooting steps for Web Bluetooth & USB OBD-II adapters, Bluetooth pairing errors, incomplete readings, SOH calculations, and Battery Passports.',
    robots: 'index, follow, max-snippet:-1, max-image-preview:large, max-video-preview:-1',
    ogType: 'website',
    jsonLd: (origin, siteName) => [
      {
        '@context': 'https://schema.org',
        '@type': 'FAQPage',
        mainEntity: FAQ_ENTRIES.map((item) => ({
          '@type': 'Question',
          name: item.q,
          acceptedAnswer: {
            '@type': 'Answer',
            text: item.a,
          },
        })),
      },
      {
        '@context': 'https://schema.org',
        '@type': 'BreadcrumbList',
        itemListElement: [
          { '@type': 'ListItem', position: 1, name: siteName, item: `${origin}/` },
          { '@type': 'ListItem', position: 2, name: 'FAQs & Troubleshooting', item: `${origin}/faq` },
        ],
      },
    ],
    noscriptHtml: (siteName) => `
      <main style="max-width:860px;margin:40px auto;padding:0 20px;font-family:system-ui,sans-serif;line-height:1.6">
        <h1>${escapeHtml(siteName)} — FAQs &amp; Troubleshooting</h1>
        <p>Resolve Bluetooth pairing failures, dropped browser scans, unknown SOH values, and learn how EV battery diagnostics and Battery Passports work.</p>
      </main>`,
  },
  '/estimate': {
    path: '/estimate',
    title: 'Manual EV Battery SOH Estimator (No OBD Required) — Sohastic EV',
    description:
      'Estimate your electric vehicle high-voltage battery State of Health (SOH) without an OBD-II adapter using real charging sessions, efficiency losses, trip consumption, and rated range.',
    robots: 'index, follow, max-snippet:-1, max-image-preview:large, max-video-preview:-1',
    ogType: 'website',
    jsonLd: (origin, siteName) => [
      {
        '@context': 'https://schema.org',
        '@type': 'WebApplication',
        name: `${siteName} — Manual EV Battery SOH Estimator`,
        url: `${origin}/estimate`,
        applicationCategory: 'UtilitiesApplication',
        operatingSystem: 'Any Web Browser',
        description:
          'Estimate EV battery capacity retention, usable kWh, confidence bounds, and charging efficiency from charging sessions without an OBD-II dongle.',
      },
    ],
    noscriptHtml: (siteName) => `
      <main style="max-width:860px;margin:40px auto;padding:0 20px;font-family:system-ui,sans-serif;line-height:1.6">
        <h1>Manual EV Battery SOH Estimator — ${escapeHtml(siteName)}</h1>
        <p>Don&apos;t have an OBD-II adapter? Estimate EV battery health (SOH %) and remaining usable kWh from your AC/DC charging sessions, ambient temperature, trip efficiency, and range.</p>
      </main>`,
  },
  '/shop': {
    path: '/shop',
    title: 'OBD-II EV Scanners, Adapters & Harnesses — Sohastic Store',
    description:
      'Verified Web Bluetooth and USB-C CAN-FD OBD-II adapters, Tesla diagnostic harnesses, and workshop EV inspection kits tested with Sohastic.',
    robots: 'index, follow, max-snippet:-1, max-image-preview:large, max-video-preview:-1',
    ogType: 'website',
    jsonLd: (origin, siteName, ctx) => {
      const products = ctx.store.shop.listProducts({ includeInactive: false });
      return [
        {
          '@context': 'https://schema.org',
          '@type': 'CollectionPage',
          name: `${siteName} Hardware Store`,
          url: `${origin}/shop`,
          mainEntity: {
            '@type': 'ItemList',
            itemListElement: products.map((p, index) => ({
              '@type': 'ListItem',
              position: index + 1,
              item: {
                '@type': 'Product',
                name: p.title,
                description: p.description,
                category: p.category,
                offers: {
                  '@type': 'Offer',
                  price: (p.priceCents / 100).toFixed(2),
                  priceCurrency: p.currency,
                  availability: p.stock > 0 ? 'https://schema.org/InStock' : 'https://schema.org/OutOfStock',
                },
              },
            })),
          },
        },
      ];
    },
    noscriptHtml: (siteName) => `
      <main style="max-width:860px;margin:40px auto;padding:0 20px;font-family:system-ui,sans-serif;line-height:1.6">
        <h1>${escapeHtml(siteName)} Hardware Store — EV OBD-II Scanners &amp; Harnesses</h1>
        <p>Tested Bluetooth LE and USB-C OBD-II adapters and Tesla diagnostic harnesses compatible with browser-based EV battery health diagnostics.</p>
      </main>`,
  },
  '/gdpr': {
    path: '/gdpr',
    title: 'GDPR & Privacy Policy — Sohastic EV Battery Health',
    description:
      'How Sohastic protects personal data, VIN handling, IP anonymization, retention controls, and EU GDPR rights.',
    robots: 'index, follow',
    ogType: 'website',
    jsonLd: (origin, siteName) => [
      {
        '@context': 'https://schema.org',
        '@type': 'WebPage',
        name: `GDPR & Privacy Policy — ${siteName}`,
        url: `${origin}/gdpr`,
      },
    ],
    noscriptHtml: (siteName) => `
      <main style="max-width:860px;margin:40px auto;padding:0 20px;font-family:system-ui,sans-serif;line-height:1.6">
        <h1>GDPR &amp; Privacy Policy — ${escapeHtml(siteName)}</h1>
        <p>Visitor IP addresses are never stored in plain text. Diagnostic data retention and VIN storage comply with Regulation (EU) 2016/679 (GDPR).</p>
      </main>`,
  },
  '/terms': {
    path: '/terms',
    title: 'Terms & Conditions — Sohastic EV Battery Health',
    description:
      'Usage terms, OBD diagnostic safety guidelines, marketplace return policy, and disclaimers for Sohastic EV Health.',
    robots: 'index, follow',
    ogType: 'website',
    jsonLd: (origin, siteName) => [
      {
        '@context': 'https://schema.org',
        '@type': 'WebPage',
        name: `Terms & Conditions — ${siteName}`,
        url: `${origin}/terms`,
      },
    ],
    noscriptHtml: (siteName) => `
      <main style="max-width:860px;margin:40px auto;padding:0 20px;font-family:system-ui,sans-serif;line-height:1.6">
        <h1>Terms &amp; Conditions — ${escapeHtml(siteName)}</h1>
        <p>Perform OBD-II diagnostics only while the vehicle is safely parked in READY or ignition mode.</p>
      </main>`,
  },
  '/account': {
    path: '/account',
    title: 'Account & Saved Reports — Sohastic EV Battery Health',
    description: 'Manage your saved EV battery health reports, vehicle garage, and shareable battery passports.',
    robots: 'noindex, nofollow',
    ogType: 'website',
    jsonLd: () => [],
    noscriptHtml: (siteName) => `
      <main style="max-width:860px;margin:40px auto;padding:0 20px;font-family:system-ui,sans-serif;line-height:1.6">
        <h1>Account — ${escapeHtml(siteName)}</h1>
        <p>Sign in to manage saved EV battery diagnostic reports and battery passports.</p>
      </main>`,
  },
};

function renderRouteHtml(template: string, spec: RouteSeoSpec, request: FastifyRequest, ctx: Context): string {
  const settings = ctx.store.settings.get();
  const siteName = settings.siteName || DEFAULT_SITE_NAME;
  const origin = resolveOrigin(request, ctx.config);
  const canonical = `${origin}${spec.path === '/' ? '/' : spec.path}`;
  const ogImage = `${origin}/og-image.svg`;
  const robots =
    (spec.path === '/shop' && !settings.shopEnabled) || (spec.path === '/estimate' && !settings.manualEstimateEnabled)
      ? 'noindex, follow'
      : spec.robots;
  const ldEntries = spec.jsonLd(origin, siteName, ctx);
  const ldHtml = ldEntries
    .map((entry) => `<script type="application/ld+json">${JSON.stringify(entry).replace(/</g, '\\u003c')}</script>`)
    .join('\n    ');

  const metaTags = [
    `<title>${escapeHtml(spec.title)}</title>`,
    `<meta name="description" content="${escapeHtml(spec.description)}" />`,
    `<meta name="robots" content="${escapeHtml(robots)}" />`,
    `<link rel="canonical" href="${escapeHtml(canonical)}" />`,
    `<link rel="alternate" hreflang="en" href="${escapeHtml(canonical)}" />`,
    `<link rel="alternate" hreflang="ro" href="${escapeHtml(canonical)}" />`,
    `<link rel="alternate" hreflang="x-default" href="${escapeHtml(canonical)}" />`,
    `<meta property="og:type" content="${escapeHtml(spec.ogType)}" />`,
    `<meta property="og:site_name" content="${escapeHtml(siteName)}" />`,
    `<meta property="og:title" content="${escapeHtml(spec.title)}" />`,
    `<meta property="og:description" content="${escapeHtml(spec.description)}" />`,
    `<meta property="og:url" content="${escapeHtml(canonical)}" />`,
    `<meta property="og:image" content="${escapeHtml(ogImage)}" />`,
    `<meta property="og:locale" content="en_US" />`,
    `<meta property="og:locale:alternate" content="ro_RO" />`,
    `<meta name="twitter:card" content="summary_large_image" />`,
    `<meta name="twitter:title" content="${escapeHtml(spec.title)}" />`,
    `<meta name="twitter:description" content="${escapeHtml(spec.description)}" />`,
    `<meta name="twitter:image" content="${escapeHtml(ogImage)}" />`,
    ldHtml,
  ]
    .filter(Boolean)
    .join('\n    ');

  // Strip baseline SEO tags so route-specific head tags replace them cleanly without duplicates.
  let html = template
    .replace(/<title>[\s\S]*?<\/title>\s*/i, '')
    .replace(/<meta\s+name="description"[^>]*>\s*/gi, '')
    .replace(/<meta\s+name="robots"[^>]*>\s*/gi, '')
    .replace(/<link\s+rel="canonical"[^>]*>\s*/gi, '')
    .replace(/<link\s+rel="alternate"[^>]*>\s*/gi, '')
    .replace(/<meta\s+property="og:[^"]+"[^>]*>\s*/gi, '')
    .replace(/<meta\s+name="twitter:[^"]+"[^>]*>\s*/gi, '')
    .replace(/<script\s+type="application\/ld\+json">[\s\S]*?<\/script>\s*/gi, '');

  html = html.replace('</head>', `    ${metaTags}\n  </head>`);
  html = html.replace('<div id="root"></div>', `<div id="root"></div>\n    <noscript>${spec.noscriptHtml(siteName)}</noscript>`);
  return html;
}

export function registerSeoRoutes(app: FastifyInstance, ctx: Context): void {
  const countBotIfCrawler = (request: FastifyRequest) => {
    if (classifyTraffic(request.headers['user-agent']).isBot) {
      ctx.countVisit(request, 'visitor', { pageView: true });
    }
  };

  app.get('/robots.txt', async (request, reply) => {
    countBotIfCrawler(request);
    const origin = resolveOrigin(request, ctx.config);
    // Security: NEVER output config.adminPath in robots.txt!
    const body = [
      '# Sohastic EV Battery Health — crawler & AI search directives',
      'User-agent: *',
      'Allow: /',
      'Allow: /how-it-works',
      'Allow: /estimate',
      'Allow: /academy',
      'Allow: /faq',
      'Allow: /shop',
      'Allow: /gdpr',
      'Allow: /terms',
      'Allow: /llms.txt',
      'Allow: /llms-full.txt',
      'Allow: /sitemap.xml',
      'Disallow: /api/',
      'Disallow: /account',
      'Disallow: /p/',
      'Disallow: /v/',
      'Disallow: /admin',
      'Disallow: /admin.html',
      '',
      'User-agent: Googlebot',
      'Allow: /',
      '',
      'User-agent: Google-Extended',
      'Allow: /',
      '',
      'User-agent: OAI-SearchBot',
      'Allow: /',
      '',
      'User-agent: GPTBot',
      'Allow: /',
      '',
      'User-agent: ChatGPT-User',
      'Allow: /',
      '',
      'User-agent: ClaudeBot',
      'Allow: /',
      '',
      'User-agent: PerplexityBot',
      'Allow: /',
      '',
      'User-agent: Bingbot',
      'Allow: /',
      '',
      'User-agent: Applebot',
      'Allow: /',
      '',
      `Sitemap: ${origin}/sitemap.xml`,
      '',
    ].join('\n');

    return reply.header('Content-Type', 'text/plain; charset=utf-8').header('Cache-Control', 'public, max-age=3600').send(body);
  });

  app.get('/sitemap.xml', async (request, reply) => {
    countBotIfCrawler(request);
    const origin = resolveOrigin(request, ctx.config);
    const settings = ctx.store.settings.get();
    const lastmod = new Date().toISOString().slice(0, 10);

    const entries: Array<{ path: string; changefreq: string; priority: string }> = [
      { path: '/', changefreq: 'weekly', priority: '1.0' },
      { path: '/how-it-works', changefreq: 'monthly', priority: '0.9' },
      ...(settings.manualEstimateEnabled ? [{ path: '/estimate', changefreq: 'monthly', priority: '0.9' }] : []),
      { path: '/academy', changefreq: 'monthly', priority: '0.9' },
      { path: '/faq', changefreq: 'monthly', priority: '0.8' },
      ...(settings.shopEnabled ? [{ path: '/shop', changefreq: 'weekly', priority: '0.8' }] : []),
      { path: '/gdpr', changefreq: 'yearly', priority: '0.4' },
      { path: '/terms', changefreq: 'yearly', priority: '0.4' },
    ];

    const urlsXml = entries
      .map((entry) => {
        const loc = `${origin}${entry.path}`;
        return [
          '  <url>',
          `    <loc>${escapeXml(loc)}</loc>`,
          `    <lastmod>${lastmod}</lastmod>`,
          `    <changefreq>${entry.changefreq}</changefreq>`,
          `    <priority>${entry.priority}</priority>`,
          `    <xhtml:link rel="alternate" hreflang="en" href="${escapeXml(loc)}" />`,
          `    <xhtml:link rel="alternate" hreflang="ro" href="${escapeXml(loc)}" />`,
          `    <xhtml:link rel="alternate" hreflang="x-default" href="${escapeXml(loc)}" />`,
          '  </url>',
        ].join('\n');
      })
      .join('\n');

    const xml = [
      '<?xml version="1.0" encoding="UTF-8"?>',
      '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">',
      urlsXml,
      '</urlset>',
      '',
    ].join('\n');

    return reply.header('Content-Type', 'application/xml; charset=utf-8').header('Cache-Control', 'public, max-age=3600').send(xml);
  });

  app.get('/llms.txt', async (request, reply) => {
    countBotIfCrawler(request);
    const origin = resolveOrigin(request, ctx.config);
    const settings = ctx.store.settings.get();
    const siteName = settings.siteName || DEFAULT_SITE_NAME;
    const profiles = PROFILES.filter((p) => p.id !== 'generic')
      .map((p) => `- **${p.make}**: ${p.name} (${p.years || 'all years'}) — status: ${p.status}; metrics: ${p.coverage.join(', ')}`)
      .join('\n');

    const md = [
      `# ${siteName}`,
      '',
      `> Browser-based electric vehicle (EV) high-voltage battery State of Health (SOH) diagnostics over Web Bluetooth and Web Serial OBD-II adapters, with PDF certificates and shareable Battery Passports.`,
      '',
      `Canonical URL: ${origin}/`,
      '',
      '## Key Pages',
      `- [EV Battery Scanner](${origin}/): Connect a Bluetooth LE or USB OBD-II adapter in Chrome/Edge to check SOH, cell voltages, temperatures, and DTCs.`,
      ...(settings.manualEstimateEnabled
        ? [`- [Manual SOH Estimator](${origin}/estimate): No OBD-II adapter? Estimate EV battery State of Health from charging sessions, efficiency losses, and range.`]
        : []),
      `- [How It Works](${origin}/how-it-works): Supported adapters, diagnostic steps, and metric explanations.`,
      `- [EV HV Academy](${origin}/academy): Indexed technical guides on how EV HV packs, BMS, cell balancing, and HV fault troubleshooting work.`,
      `- [FAQs & Troubleshooting](${origin}/faq): Fixes for Bluetooth pairing, dropped scans, missing SOH data, and passport sharing.`,
      ...(settings.shopEnabled ? [`- [Hardware Store](${origin}/shop): Verified BLE 5.0 OBD-II adapters, CAN-FD USB-C interfaces, and Tesla diagnostic harnesses.`] : []),
      `- [GDPR & Privacy](${origin}/gdpr): Privacy policy, VIN handling, and IP anonymization details.`,
      `- [Terms & Conditions](${origin}/terms): Diagnostic safety and marketplace terms.`,
      `- [Full Technical Context](${origin}/llms-full.txt): Extended vehicle coverage, protocols, and capabilities.`,
      '',
      '## Supported Vehicles',
      profiles,
      '',
    ].join('\n');

    return reply.header('Content-Type', 'text/markdown; charset=utf-8').header('Cache-Control', 'public, max-age=3600').send(md);
  });

  app.get('/llms-full.txt', async (request, reply) => {
    countBotIfCrawler(request);
    const origin = resolveOrigin(request, ctx.config);
    const settings = ctx.store.settings.get();
    const siteName = settings.siteName || DEFAULT_SITE_NAME;

    const detailedProfiles = PROFILES.map((p) => [
      `### ${p.make} — ${p.name}`,
      `- Profile ID: \`${p.id}\``,
      `- Model Years: ${p.years || 'All'}`,
      `- Support Tier: ${p.status} (${p.acquisition === 'passive' ? 'Passive CAN monitor' : 'UDS/KWP active request'})`,
      `- Supported Metrics: ${p.coverage.join(', ')}`,
      ...(p.capacitiesKwh.length ? [`- Reference Capacities (kWh): ${p.capacitiesKwh.join(', ')}`] : []),
      ...(p.vinPrefixes.length ? [`- VIN Prefixes (WMI): ${p.vinPrefixes.join(', ')}`] : []),
      ...(p.note ? [`- Notes: ${p.note}`] : []),
      '',
    ].join('\n')).join('\n');

    const md = [
      `# ${siteName} — Full Technical Documentation`,
      '',
      `URL: ${origin}/`,
      'Languages: English (`en`), Romanian (`ro`)',
      '',
      '## Overview',
      `${siteName} runs EV battery State-of-Health (SOH) diagnostics directly inside Chromium-based browsers (Chrome, Edge, Android Chrome) using Web Bluetooth and Web Serial APIs. No native phone app installation is required.`,
      '',
      '## Core Capabilities',
      '- **State of Health (SOH) %**: Calculated from BMS capacity, nominal full energy, and manufacturer reference packs.',
      '- **Cell-Level Diagnostics**: Individual cell voltage distribution, min/max cell voltage, and imbalance delta in millivolts (mV).',
      '- **Thermal & Isolation Metrics**: Pack module temperatures and HV isolation resistance where exposed by the BMS.',
      '- **Reports & Battery Passports**: Downloadable PDF inspection certificates with QR verification links (`/v/<id>`) and live owner-controlled Battery Passports (`/p/<slug>`).',
      '- **Simulator Mode**: Built-in interactive EV demo mode allowing visitors to preview full diagnostics without connecting physical hardware.',
      '',
      '## Supported Vehicle Families',
      detailedProfiles,
      '## Privacy & GDPR',
      '- Visitor analytics never store raw IP addresses.',
      '- Public visitors can run diagnostics without saving VINs or personal records on the server.',
      '',
      '## Frequently Asked Questions',
      ...FAQ_ENTRIES.flatMap((item) => [`### ${item.q}`, item.a, '']),
    ].join('\n');

    return reply.header('Content-Type', 'text/markdown; charset=utf-8').header('Cache-Control', 'public, max-age=3600').send(md);
  });
}

export function registerSeoHtmlRoutes(app: FastifyInstance, ctx: Context, indexHtml: string): void {
  const sendRoute = (spec: RouteSeoSpec) => async (request: FastifyRequest, reply: FastifyReply) => {
    if (classifyTraffic(request.headers['user-agent']).isBot) {
      ctx.countVisit(request, 'visitor', { pageView: true });
    }
    const html = renderRouteHtml(indexHtml, spec, request, ctx);
    const robots =
      (spec.path === '/shop' && !ctx.store.settings.get().shopEnabled) ||
      (spec.path === '/estimate' && !ctx.store.settings.get().manualEstimateEnabled)
        ? 'noindex, follow'
        : spec.robots;
    return reply
      .code(200)
      .header('Content-Type', 'text/html; charset=utf-8')
      .header('Cache-Control', 'no-cache')
      .header('X-Robots-Tag', robots)
      .send(html);
  };

  for (const spec of Object.values(ROUTES)) {
    app.get(spec.path, sendRoute(spec));
  }
}
