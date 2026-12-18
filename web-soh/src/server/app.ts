/**
 * The web service: the scanner app, its report API and the admin area.
 *
 *   GET  /api/health      liveness
 *   /api/session, /api/report, /api/events    client API     (routes/client.ts)
 *   /api/account/*, /api/auth/*               accounts       (routes/account.ts)
 *   /p/<slug>                                 public battery passport
 *   /api/admin/*                              admin API      (admin/routes.ts)
 *   /admin                                    admin web app  (dist/client/admin.html)
 *   *                                         scanner web app (dist/client/index.html)
 *
 * State lives in one SQLite file (DATA_DIR/soh.db): access codes, settings,
 * the event log and the report history (whose detail the admin chooses).
 */
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import cookie from '@fastify/cookie';
import helmet from '@fastify/helmet';
import rateLimit from '@fastify/rate-limit';
import fastifyStatic from '@fastify/static';
import Fastify, { type FastifyInstance } from 'fastify';
import { adminAccount } from './admin/account.js';
import { registerAdminRoutes } from './admin/routes.js';
import type { ReportAiAnalyzer } from './ai/reportAnalysis.js';
import type { Config } from './config.js';
import { createContext } from './context.js';
import { registerAccountRoutes } from './routes/account.js';
import { registerClientRoutes } from './routes/client.js';
import { registerPassportRoutes } from './routes/passport.js';
import { registerSeoHtmlRoutes, registerSeoRoutes } from './routes/seo.js';
import { registerShopRoutes } from './routes/shop.js';
import { Store } from './store/index.js';

const PERMISSIONS_POLICY =
  'bluetooth=(self), serial=(self), screen-wake-lock=(self), usb=(), camera=(), microphone=(), geolocation=(), payment=(), interest-cohort=()';
const HOUR = 3_600_000;

export async function buildApp(
  config: Config,
  options: { logger?: boolean; store?: Store; aiAnalyzer?: ReportAiAnalyzer } = {},
): Promise<FastifyInstance> {
  const base = {
    logger: options.logger === false ? false : { redact: ['req.headers.cookie', 'res.headers["set-cookie"]'] },
    trustProxy: config.TRUST_PROXY === 'true',
    bodyLimit: 512 * 1024,
  };
  // One instance type for both: the HTTPS variant only differs in the listener.
  const app = (config.tls ? Fastify({ ...base, https: { cert: config.tls.cert, key: config.tls.key } }) : Fastify(base)) as unknown as FastifyInstance;

  const store = options.store ?? Store.open(config.DATA_DIR, config.defaults);
  store.codes.seed(config.accessCodes);
  if (config.ADMIN_PASSWORD && !adminAccount.isConfigured(store)) await adminAccount.setPassword(store, config.ADMIN_PASSWORD);
  const ctx = createContext(config, store, { aiAnalyzer: options.aiAnalyzer });

  // Retention: hourly clean-up of old reports and log entries.
  const purge = () => {
    try {
      const removed = store.purge();
      if (removed.reports + removed.events > 0) app.log.info(removed, 'retention purge');
    } catch (error) {
      app.log.error({ err: error }, 'retention purge failed');
    }
  };
  purge();
  const timer = setInterval(purge, HOUR);
  timer.unref();
  app.addHook('onClose', async () => {
    clearInterval(timer);
    if (!options.store) store.close();
  });

  await app.register(helmet, {
    contentSecurityPolicy: {
      useDefaults: false,
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'"],
        styleSrc: ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
        imgSrc: [
          "'self'",
          'data:',
          'blob:',
          'https://tile.openstreetmap.org',
          'https://*.tile.openstreetmap.org',
          'https://*.basemaps.cartocdn.com',
          'https://basemaps.cartocdn.com',
          'https://server.arcgisonline.com',
          'https://*.arcgisonline.com',
          'https://*.googleusercontent.com',
        ],
        fontSrc: ["'self'", 'https://fonts.gstatic.com'],
        connectSrc: [
          "'self'",
          'https://*.basemaps.cartocdn.com',
          'https://basemaps.cartocdn.com',
          'https://server.arcgisonline.com',
          'https://*.arcgisonline.com',
        ],
        objectSrc: ["'none'"],
        workerSrc: ["'self'"],
        manifestSrc: ["'self'"],
        baseUri: ["'none'"],
        formAction: ["'self'"],
        frameAncestors: ["'none'"],
        ...(config.secureCookies ? { upgradeInsecureRequests: [] } : {}),
      },
    },
    // HSTS only makes sense when the browser reaches us over HTTPS.
    hsts: config.secureCookies ? { maxAge: 31536000, includeSubDomains: true } : false,
    crossOriginEmbedderPolicy: false,
    referrerPolicy: { policy: 'no-referrer' },
  });
  app.addHook('onSend', async (_request, reply) => {
    reply.header('Permissions-Policy', PERMISSIONS_POLICY);
  });

  await app.register(cookie);
  await app.register(rateLimit, { max: 300, timeWindow: '1 minute' });

  // Obfuscate admin console: block direct probes to /admin, /admin.html, /api/admin/*,
  // and common CMS admin scanners when a custom/obfuscated ADMIN_PATH is active.
  app.addHook('onRequest', async (request, reply) => {
    const pathname = request.url.split('?')[0]!;
    if (pathname === '/admin.html' || pathname === '/wp-admin' || pathname.startsWith('/wp-admin/') || pathname === '/administrator' || pathname.startsWith('/administrator/')) {
      return reply
        .code(404)
        .header('Cache-Control', 'no-store')
        .header('X-Robots-Tag', 'noindex, nofollow, noarchive')
        .send({ error: 'not found' });
    }
    if (
      config.adminPath !== '/admin' &&
      (pathname === '/admin' || pathname.startsWith('/admin/') || pathname === '/api/admin' || pathname.startsWith('/api/admin/'))
    ) {
      return reply
        .code(404)
        .header('Cache-Control', 'no-store')
        .header('X-Robots-Tag', 'noindex, nofollow, noarchive')
        .send({ error: 'not found' });
    }
  });

  // CSRF: state-changing API calls must come from our own pages. Browsers send
  // Sec-Fetch-Site on every request; fall back to comparing Origin with Host.
  app.addHook('onRequest', async (request, reply) => {
    if (!request.url.startsWith('/api/') || request.method === 'GET' || request.method === 'HEAD') return;
    // Google and Apple send the browser back with a cross-site POST; those
    // callbacks carry their own one-time state and nonce instead.
    if (request.url.startsWith('/api/auth/')) return;
    const site = request.headers['sec-fetch-site'];
    if (site !== undefined) {
      if (site !== 'same-origin' && site !== 'none') return reply.code(403).send({ error: 'cross-site request' });
      return;
    }
    const origin = request.headers.origin;
    if (origin) {
      let host: string | undefined;
      try {
        host = new URL(origin).host;
      } catch {
        host = undefined;
      }
      if (host !== request.headers.host) return reply.code(403).send({ error: 'cross-origin request' });
    }
  });

  app.get('/api/health', async () => ({ ok: true }));
  registerClientRoutes(app, ctx);
  registerAccountRoutes(app, ctx);
  registerPassportRoutes(app, ctx);
  registerShopRoutes(app, ctx);
  registerSeoRoutes(app, ctx);
  await registerAdminRoutes(app, ctx);

  // The built web apps.
  const staticDir = path.resolve(process.cwd(), process.env.STATIC_DIR ?? path.join('dist', 'client'));
  const indexHtmlPath = path.join(staticDir, 'index.html');
  if (existsSync(indexHtmlPath)) {
    const indexHtml = readFileSync(indexHtmlPath, 'utf8');
    const adminHtmlPath = path.join(staticDir, 'admin.html');
    const adminHtmlRaw = existsSync(adminHtmlPath) ? readFileSync(adminHtmlPath, 'utf8') : null;
    const adminHtml = adminHtmlRaw
      ? adminHtmlRaw
          .replace(/<meta\s+name="admin-api-base"[^>]*>\s*/gi, '')
          .replace('</head>', `    <meta name="admin-api-base" content="${config.adminApiPath}" />\n  </head>`)
      : null;

    await app.register(fastifyStatic, {
      root: staticDir,
      index: false,
      cacheControl: false,
      // Hashed bundles never change; everything else must be revalidated.
      setHeaders: (res, filePath) => {
        const hashed = filePath.includes(`${path.sep}assets${path.sep}`);
        res.header('Cache-Control', hashed ? 'public, max-age=31536000, immutable' : 'no-cache');
      },
    });

    registerSeoHtmlRoutes(app, ctx, indexHtml);

    if (adminHtml) {
      const serveAdmin = async (request: { ip: string }, reply: { code: (n: number) => typeof reply; header: (k: string, v: string) => typeof reply; send: (b: unknown) => unknown }) => {
        if (config.adminAllowIps.length > 0 && !config.adminAllowIps.includes(request.ip)) {
          return reply.code(404).send({ error: 'not found' });
        }
        return reply
          .code(200)
          .header('Content-Type', 'text/html; charset=utf-8')
          .header('Cache-Control', 'no-store')
          .header('X-Robots-Tag', 'noindex, nofollow, noarchive')
          .send(adminHtml);
      };
      app.get(config.adminPath, serveAdmin);
      app.get(`${config.adminPath}/`, serveAdmin);
    }

    app.setNotFoundHandler((request, reply) => {
      const pathname = request.url.split('?')[0]!;
      const looksLikeAsset = pathname.startsWith('/assets/') || /\.[a-zA-Z0-9]{1,16}$/.test(pathname);
      if (request.method !== 'GET' || pathname.startsWith('/api/') || looksLikeAsset) {
        return reply.code(404).send({ error: 'not found' });
      }
      return reply
        .code(200)
        .header('Content-Type', 'text/html; charset=utf-8')
        .header('Cache-Control', 'no-cache')
        .header('X-Robots-Tag', 'noindex, nofollow')
        .send(indexHtml);
    });
  } else {
    app.log.info(`No built client at ${staticDir} — API only (use "npm run dev" for the UI).`);
  }

  return app;
}
