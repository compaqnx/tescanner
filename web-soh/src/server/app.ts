/**
 * The report service.
 *
 *   GET    /api/health    liveness
 *   GET    /api/session   { authRequired, authenticated, company }
 *   POST   /api/session   { code } → session cookie        (when access codes are configured)
 *   DELETE /api/session   sign out
 *   POST   /api/report    ScanReport JSON → PDF            (authenticated)
 *   *                     the built web app (dist/client)
 *
 * Privacy by design: reports are rendered in memory and streamed back; the
 * server stores no scan data (VINs can be personal data under GDPR).
 */
import { existsSync } from 'node:fs';
import path from 'node:path';
import cookie from '@fastify/cookie';
import helmet from '@fastify/helmet';
import rateLimit from '@fastify/rate-limit';
import fastifyStatic from '@fastify/static';
import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from 'fastify';
import { ScanReportSchema } from '../shared/report.js';
import { issueSession, isValidAccessCode, SESSION_COOKIE, verifySession } from './auth.js';
import type { Config } from './config.js';
import { renderReportPdf } from './pdf/buildReport.js';

const PERMISSIONS_POLICY =
  'bluetooth=(self), serial=(self), screen-wake-lock=(self), usb=(), camera=(), microphone=(), geolocation=(), payment=(), interest-cohort=()';

export async function buildApp(config: Config, options: { logger?: boolean } = {}): Promise<FastifyInstance> {
  const base = {
    logger: options.logger === false ? false : { redact: ['req.headers.cookie', 'res.headers["set-cookie"]'] },
    trustProxy: config.TRUST_PROXY === 'true',
    bodyLimit: 512 * 1024,
  };
  // One instance type for both: the HTTPS variant only differs in the listener.
  const app = (config.tls ? Fastify({ ...base, https: { cert: config.tls.cert, key: config.tls.key } }) : Fastify(base)) as unknown as FastifyInstance;

  await app.register(helmet, {
    contentSecurityPolicy: {
      useDefaults: false,
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'"],
        styleSrc: ["'self'"],
        imgSrc: ["'self'", 'data:'],
        fontSrc: ["'self'"],
        connectSrc: ["'self'"],
        objectSrc: ["'none'"],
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

  // CSRF: state-changing API calls must come from our own pages. Browsers send
  // Sec-Fetch-Site on every request; fall back to comparing Origin with Host.
  app.addHook('onRequest', async (request, reply) => {
    if (!request.url.startsWith('/api/') || request.method === 'GET' || request.method === 'HEAD') return;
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

  const authenticated = (request: FastifyRequest) => verifySession(config, request.cookies[SESSION_COOKIE]);
  const requireAuth = async (request: FastifyRequest, reply: FastifyReply) => {
    if (!authenticated(request)) return reply.code(401).send({ error: 'authentication required' });
  };

  app.get('/api/health', async () => ({ ok: true }));

  app.get('/api/session', async (request) => ({
    authRequired: config.authRequired,
    authenticated: authenticated(request),
    company: config.COMPANY_NAME || null,
  }));

  app.post(
    '/api/session',
    { config: { rateLimit: { max: 5, timeWindow: '1 minute' } } },
    async (request, reply) => {
      if (!config.authRequired) return { authenticated: true };
      const code = (request.body as { code?: unknown } | null)?.code;
      if (!isValidAccessCode(config, code)) {
        request.log.warn({ ip: request.ip }, 'invalid access code');
        return reply.code(401).send({ error: 'invalid access code' });
      }
      const { token, maxAgeSeconds } = issueSession(config);
      reply.setCookie(SESSION_COOKIE, token, {
        httpOnly: true,
        sameSite: 'strict',
        secure: config.secureCookies,
        path: '/',
        maxAge: maxAgeSeconds,
      });
      return { authenticated: true };
    },
  );

  app.delete('/api/session', async (_request, reply) => {
    reply.clearCookie(SESSION_COOKIE, { path: '/' });
    return { authenticated: false };
  });

  app.post(
    '/api/report',
    { preHandler: requireAuth, config: { rateLimit: { max: config.REPORT_RATE_LIMIT, timeWindow: '1 minute' } } },
    async (request, reply) => {
      const parsed = ScanReportSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({
          error: 'invalid report',
          issues: parsed.error.issues.slice(0, 10).map((issue) => ({ path: issue.path.join('.'), message: issue.message })),
        });
      }
      const report = parsed.data;
      const rendered = await renderReportPdf(report, { companyName: config.COMPANY_NAME || undefined });
      // Log the report id and fingerprint only — never the VIN or measurements.
      request.log.info({ reportId: rendered.id, fingerprint: rendered.fingerprint, profile: report.meta.profileId }, 'report rendered');
      const vinPart = report.vehicle.vin ? report.vehicle.vin.slice(-6) : report.meta.profileId;
      const date = report.meta.createdAt.slice(0, 10);
      return reply
        .header('Content-Type', 'application/pdf')
        .header('Content-Disposition', `attachment; filename="battery-report-${vinPart}-${date}.pdf"`)
        .header('Cache-Control', 'no-store')
        .header('X-Report-Id', rendered.id)
        .send(rendered.pdf);
    },
  );

  // The built single-page app.
  const staticDir = path.resolve(process.env.STATIC_DIR ?? path.join(process.cwd(), 'dist', 'client'));
  if (existsSync(path.join(staticDir, 'index.html'))) {
    await app.register(fastifyStatic, {
      root: staticDir,
      index: 'index.html',
      cacheControl: false,
      // Hashed bundles never change; everything else (index.html) must be
      // revalidated, or browsers keep loading a deleted bundle after an update.
      setHeaders: (res, filePath) => {
        const hashed = filePath.includes(`${path.sep}assets${path.sep}`);
        res.header('Cache-Control', hashed ? 'public, max-age=31536000, immutable' : 'no-cache');
      },
    });
    app.setNotFoundHandler((request, reply) => {
      if (request.method === 'GET' && !request.url.startsWith('/api/')) return reply.sendFile('index.html');
      return reply.code(404).send({ error: 'not found' });
    });
  } else {
    app.log.info(`No built client at ${staticDir} — API only (use "npm run dev" for the UI).`);
  }

  return app;
}
