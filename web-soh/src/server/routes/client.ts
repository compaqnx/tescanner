/**
 * Client API (the scanner app).
 *
 *   GET    /api/session   { authRequired, authenticated, company, maintenance }
 *   POST   /api/session   { code } → session cookie
 *   DELETE /api/session   sign out
 *   POST   /api/scans     ScanReport JSON → { id } saved in the history (account / code)
 *   POST   /api/report    ScanReport JSON → PDF, history row updated     (account / code)
 *
 * A visitor who is not signed in may scan and see the result, but the service
 * keeps nothing and sends no PDF: see shared/tiers.ts.
 *   POST   /api/events    scan / connection outcome          (signed in; feeds the admin log)
 */
import { randomUUID } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { assess } from '../../shared/health.js';
import { DEFAULT_SITE_NAME } from '../../shared/branding.js';
import { ScanReportSchema, TransportKindSchema, type ScanReport } from '../../shared/report.js';
import { entitlements } from '../../shared/tiers.js';
import { enabledProviders } from '../oauth.js';
import { canSendMail } from '../email.js';
import { USER_PASSWORD_MIN_LENGTH } from '../auth.js';
import { SESSION_COOKIE } from '../auth.js';
import type { Context } from '../context.js';
import { renderReportPdf } from '../pdf/buildReport.js';

const ClientEventSchema = z.strictObject({
  type: z.enum(['scan.started', 'scan.completed', 'scan.failed', 'scan.stopped', 'connect.failed']),
  message: z.string().max(300).optional(),
  data: z
    .strictObject({
      transport: TransportKindSchema.optional(),
      adapter: z.string().max(80).optional(),
      profile: z.string().max(40).optional(),
      make: z.string().max(40).optional(),
      model: z.string().max(80).optional(),
      durationMs: z.number().int().min(0).max(36e5).optional(),
      focusLost: z.number().int().min(0).max(10_000).optional(),
      steps: z.number().int().min(0).max(1000).optional(),
    })
    .optional(),
});

export function registerClientRoutes(app: FastifyInstance, ctx: Context): void {
  const { store } = ctx;
  const maintenanceMessage = () => {
    const settings = store.settings.get();
    return settings.maintenance ? settings.maintenanceMessage || 'maintenance' : null;
  };
  /** Visitors are allowed in open mode; a code or an account always is. */
  const requireClient = async (request: FastifyRequest, reply: FastifyReply) => {
    const caller = ctx.caller(request);
    if (caller.tier === 'visitor' && store.settings.get().requireCode) {
      return reply.code(401).send({ error: 'authentication required' });
    }
  };
  const codeFields = (request: FastifyRequest) => {
    const caller = ctx.caller(request);
    return { codeId: caller.code?.id ?? null, codeLabel: caller.code?.label ?? null, userId: caller.user?.id ?? null };
  };
  /** The event log takes no account id. */
  const logFields = (request: FastifyRequest) => {
    const { codeId, codeLabel } = codeFields(request);
    return { codeId, codeLabel };
  };

  app.get('/api/branding', async () => {
    const settings = store.settings.get();
    return {
      siteName: settings.siteName || DEFAULT_SITE_NAME,
      brandColor: settings.brandColor,
      logoDataUrl: settings.logoDataUrl || null,
      company: settings.companyName || null,
    };
  });

  app.get('/api/session', async (request) => {
    const settings = store.settings.get();
    const caller = ctx.caller(request);
    // The scanner's first call: also counts the visit (no cookie, no stored IP).
    ctx.countVisit(request, caller.tier === 'visitor' ? 'visitor' : caller.tier);
    return {
      authRequired: settings.requireCode,
      authenticated: caller.tier !== 'visitor',
      company: settings.companyName || null,
      branding: {
        siteName: settings.siteName || DEFAULT_SITE_NAME,
        brandColor: settings.brandColor,
        logoDataUrl: settings.logoDataUrl || null,
      },
      maintenance: maintenanceMessage(),
      tier: caller.tier,
      entitlements: entitlements(caller.tier),
      accounts: {
        enabled: ctx.config.accountsEnabled,
        providers: enabledProviders(ctx.config),
        canSendMail: canSendMail(ctx.config) && Boolean(ctx.config.publicUrl),
        passwordMinLength: USER_PASSWORD_MIN_LENGTH,
      },
      user: caller.user
        ? { id: caller.user.id, email: caller.user.email, emailVerified: caller.user.emailVerified, name: caller.user.name, providers: caller.user.providers, hasPassword: caller.user.hasPassword }
        : null,
      code: caller.code ? { label: caller.code.label } : null,
    };
  });

  app.post('/api/session', { config: { rateLimit: { max: 5, timeWindow: '1 minute' } } }, async (request, reply) => {
    if (maintenanceMessage()) return reply.code(503).send({ error: 'maintenance', message: maintenanceMessage() });
    if (!store.settings.get().requireCode) return { authenticated: true };
    const code = store.codes.redeem((request.body as { code?: unknown } | null)?.code);
    if (!code) {
      ctx.log(request, { level: 'warn', type: 'auth.failed', message: 'Invalid or inactive access code' });
      return reply.code(401).send({ error: 'invalid access code' });
    }
    ctx.startClientSession(reply, code);
    ctx.log(request, { level: 'info', type: 'auth.login', message: `Signed in with "${code.label}"`, codeId: code.id, codeLabel: code.label });
    return { authenticated: true };
  });

  app.delete('/api/session', async (request, reply) => {
    const fields = codeFields(request);
    reply.clearCookie(SESSION_COOKIE, { path: '/' });
    if (fields.codeId) ctx.log(request, { level: 'info', type: 'auth.logout', message: 'Signed out', ...fields });
    return { authenticated: false };
  });

  app.post(
    '/api/events',
    { preHandler: requireClient, config: { rateLimit: { max: 30, timeWindow: '1 minute' } } },
    async (request, reply) => {
      const parsed = ClientEventSchema.safeParse(request.body);
      if (!parsed.success) return reply.code(400).send({ error: 'invalid event' });
      const event = parsed.data;
      const level = event.type === 'scan.failed' || event.type === 'connect.failed' ? 'warn' : 'info';
      const what = event.data?.make ? ` — ${[event.data.make, event.data.model].filter(Boolean).join(' ')}` : '';
      const defaults: Record<typeof event.type, string> = {
        'scan.started': 'Scan started',
        'scan.completed': 'Scan completed',
        'scan.failed': 'Scan failed',
        'scan.stopped': 'Scan stopped by the user',
        'connect.failed': 'Adapter connection failed',
      };
      ctx.log(request, {
        level,
        type: event.type,
        message: `${event.message ? `${defaults[event.type]}: ${event.message}` : defaults[event.type]}${what}`,
        data: event.data ?? null,
        ...logFields(request),
      });
      return reply.code(204).send();
    },
  );

  const parseReport = (request: FastifyRequest, reply: FastifyReply): ScanReport | null => {
    const parsed = ScanReportSchema.safeParse(request.body);
    if (parsed.success) return parsed.data;
    void reply.code(400).send({
      error: 'invalid report',
      issues: parsed.error.issues.slice(0, 10).map((issue) => ({ path: issue.path.join('.'), message: issue.message })),
    });
    return null;
  };
  const describe = (report: ScanReport, soh: number | null, verdict: string) => {
    const vehicle = [report.vehicle.make, report.vehicle.model, report.vehicle.year].filter(Boolean).join(' ') || report.meta.profileId;
    return `${vehicle}${soh !== null ? `, SOH ${Math.round(soh * 10) / 10}%` : ''} (${verdict})`;
  };

  app.post(
    '/api/scans',
    { preHandler: requireClient, config: { rateLimit: { max: ctx.config.REPORT_RATE_LIMIT, timeWindow: '1 minute' } } },
    async (request, reply) => {
      if (maintenanceMessage()) return reply.code(503).send({ error: 'maintenance', message: maintenanceMessage() });
      const report = parseReport(request, reply);
      if (!report) return reply;
      const settings = store.settings.get();
      const caller = ctx.caller(request);
      const fields = codeFields(request);
      const id = report.meta.scanId ?? randomUUID();
      const { verdict, sohPct } = assess(report);
      ctx.countVisit(request, caller.tier === 'visitor' ? 'visitor' : caller.tier, { scan: true });
      if (!entitlements(caller.tier).store) {
        // A visitor's scan is never written down: only the anonymous count above.
        ctx.log(request, {
          level: 'info',
          type: 'scan.visitor',
          message: `Visitor scan: ${describe(report, sohPct, verdict)}`,
          data: { profile: report.meta.profileId, transport: report.meta.adapter.transport, verdict },
        });
        return { id, storage: 'off' as const, stored: false, tier: caller.tier };
      }
      if (!store.reports.add({ id, report, verdict, ...fields }, settings.reportStorage)) {
        return reply.code(409).send({ error: 'scan id in use' });
      }
      ctx.log(request, {
        level: 'info',
        type: 'scan.saved',
        message: `Scan saved: ${describe(report, sohPct, verdict)}`,
        data: { reportId: id, profile: report.meta.profileId, transport: report.meta.adapter.transport, verdict },
        ...logFields(request),
      });
      return { id, storage: caller.user ? ('full' as const) : settings.reportStorage, stored: true, tier: caller.tier };
    },
  );

  app.post(
    '/api/report',
    { preHandler: requireClient, config: { rateLimit: { max: ctx.config.REPORT_RATE_LIMIT, timeWindow: '1 minute' } } },
    async (request, reply) => {
      if (maintenanceMessage()) return reply.code(503).send({ error: 'maintenance', message: maintenanceMessage() });
      const report = parseReport(request, reply);
      if (!report) return reply;
      const caller = ctx.caller(request);
      if (!entitlements(caller.tier).pdf) {
        return reply.code(403).send({ error: 'account required', tier: caller.tier });
      }
      const settings = store.settings.get();
      const fields = codeFields(request);
      let rendered;
      try {
        rendered = await renderReportPdf(report, {
          id: report.meta.scanId,
          companyName: settings.companyName || undefined,
          verifyUrl: ctx.publicLink(request, '/v/{id}'),
        });
      } catch (error) {
        request.log.error({ err: error }, 'report rendering failed');
        ctx.log(request, { level: 'error', type: 'report.failed', message: `PDF rendering failed: ${(error as Error).message}`, ...logFields(request) });
        return reply.code(500).send({ error: 'report rendering failed' });
      }
      const { verdict, sohPct } = assess(report);
      // A scan id owned by another account or code: the PDF is still delivered, not stored.
      store.reports.add({ id: rendered.id, report, verdict, ...fields }, settings.reportStorage);
      ctx.countVisit(request, caller.tier === 'visitor' ? 'visitor' : caller.tier, { report: true });
      ctx.log(request, {
        level: 'info',
        type: 'report.created',
        message: `Report ${describe(report, sohPct, verdict)}`,
        data: { reportId: rendered.id, profile: report.meta.profileId, transport: report.meta.adapter.transport, verdict },
        ...logFields(request),
      });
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
}
