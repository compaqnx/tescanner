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
import { estimateManualBatterySoh, ManualEstimateInputSchema } from '../../shared/manualSoh.js';
import { ScanReportSchema, TransportKindSchema, type ScanReport } from '../../shared/report.js';
import { entitlements } from '../../shared/tiers.js';
import { enabledProviders } from '../oauth.js';
import { canSendMail } from '../email.js';
import { USER_PASSWORD_MIN_LENGTH } from '../auth.js';
import { SESSION_COOKIE } from '../auth.js';
import { AiAnalysisError } from '../ai/reportAnalysis.js';
import type { Context } from '../context.js';
import { renderReportPdf } from '../pdf/buildReport.js';
import { CanDebugUploadSchema } from '../store/canDebug.js';
import { resolveShopPricingContext } from '../utils/fx.js';
import { resolveVisitorCountry, shopVisitorCountry } from '../utils/geo.js';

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

const VisitPingSchema = z.strictObject({
  deltaMs: z.number().int().min(0).max(120_000),
  pageView: z.boolean().optional(),
  tz: z.string().max(64).optional(),
  ref: z.string().max(500).optional(),
  utmSource: z.string().max(80).optional(),
  utmMedium: z.string().max(80).optional(),
  gclid: z.boolean().optional(),
  fbclid: z.boolean().optional(),
  msclkid: z.boolean().optional(),
  /** navigator.webdriver: the page is driven by automation (Selenium, Playwright, ...). */
  automated: z.boolean().optional(),
});

const FeedbackSchema = z
  .strictObject({
    kind: z.enum(['like', 'issue']),
    scanId: z.string().uuid().optional(),
    category: z.enum(['connection', 'readings', 'vehicle_support', 'pdf_report', 'other']).optional(),
    message: z.string().trim().max(1500).optional(),
    contactEmail: z.string().trim().email().max(120).optional().or(z.literal('')),
    locale: z.string().max(8).optional(),
    context: z
      .strictObject({
        profileId: z.string().max(40).optional(),
        make: z.string().max(50).optional(),
        model: z.string().max(80).optional(),
        year: z.number().int().min(1990).max(2100).optional(),
        transport: TransportKindSchema.optional(),
        soh: z.number().min(0).max(150).optional(),
        verdict: z.string().max(24).optional(),
      })
      .optional(),
  })
  .superRefine((val, ctx) => {
    if (val.kind === 'issue' && (!val.message || val.message.trim().length < 5)) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['message'], message: 'issue description must be at least 5 characters' });
    }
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
    const query = request.query as { tz?: string } | undefined;
    const tz = typeof query?.tz === 'string' ? query.tz.slice(0, 64) : undefined;
    // The scanner's first call: also counts the visit (no cookie, no stored IP).
    ctx.countVisit(request, caller.tier === 'visitor' ? 'visitor' : caller.tier, tz ? { tz } : undefined);
    const visitorCountry = shopVisitorCountry(request.headers, request.ip, tz) ?? resolveVisitorCountry(request.headers, tz);
    const defaultCurrency = visitorCountry === 'RO' ? 'RON' : 'EUR';
    const pricing = settings.shopEnabled ? await resolveShopPricingContext(store, ctx.config) : null;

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
      shopEnabled: settings.shopEnabled,
      autoDetectVehicle: settings.autoDetectVehicle,
      debugCanEnabled: settings.debugCanEnabled,
      manualEstimateEnabled: settings.manualEstimateEnabled,
      aiAnalysisEnabled: settings.aiAnalysisEnabled,
      visitorCountry,
      shopConfig: pricing
        ? {
            defaultCurrency,
            eurToRonRate: pricing.eurToRonRate,
            fxMode: pricing.fxMode,
            fxSource: pricing.fxSource,
            fxUpdatedAt: pricing.fxUpdatedAt,
            bnrDate: pricing.bnrDate,
            shippingFeeEurCents: pricing.shippingFeeEurCents,
            freeShippingMinEurCents: pricing.freeShippingMinEurCents,
          }
        : null,
      publicStats: settings.scanCounterEnabled
        ? {
            finishedScans: store.finishedScansCount() + settings.scanCounterOffset,
            topModels: store.publicModels(100),
          }
        : null,
      feedbackStats: { likes: store.feedback.stats().likes },
      tier: caller.tier,
      entitlements: entitlements(caller.tier),
      accounts: {
        enabled: ctx.config.accountsEnabled,
        providers: enabledProviders(ctx.config),
        canSendMail: canSendMail(ctx.config) && Boolean(ctx.config.publicUrl),
        passwordMinLength: USER_PASSWORD_MIN_LENGTH,
      },
      user: caller.user
        ? {
            id: caller.user.id,
            email: caller.user.email,
            emailVerified: caller.user.emailVerified,
            name: caller.user.name,
            avatarUrl: caller.user.avatarUrl,
            providers: caller.user.providers,
            hasPassword: caller.user.hasPassword,
          }
        : null,
      code: caller.code ? { label: caller.code.label } : null,
    };
  });

  app.post(
    '/api/feedback',
    { config: { rateLimit: { max: 15, timeWindow: '1 minute' } } },
    async (request, reply) => {
      const parsed = FeedbackSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({
          error: 'invalid feedback',
          issues: parsed.error.issues.slice(0, 5).map((i) => `${i.path.join('.')}: ${i.message}`),
        });
      }
      const d = parsed.data;
      const caller = ctx.caller(request);
      const { record, duplicate } = store.feedback.create({
        kind: d.kind,
        scanId: d.scanId ?? null,
        category: d.category ?? null,
        message: d.message ?? null,
        contactEmail: d.contactEmail || caller.user?.email || null,
        profileId: d.context?.profileId ?? null,
        make: d.context?.make ?? null,
        model: d.context?.model ?? null,
        year: d.context?.year ?? null,
        transport: d.context?.transport ?? null,
        soh: d.context?.soh ?? null,
        verdict: d.context?.verdict ?? null,
        locale: d.locale ?? 'en',
      });
      if (!duplicate) {
        const vehicleLabel = [record.make, record.model].filter(Boolean).join(' ') || record.profileId || 'EV';
        ctx.log(request, {
          level: record.kind === 'issue' ? 'warn' : 'info',
          type: record.kind === 'issue' ? 'feedback.issue' : 'feedback.like',
          message:
            record.kind === 'issue'
              ? `Issue reported (${record.category ?? 'other'}): ${vehicleLabel}`
              : `Scan supported / liked: ${vehicleLabel}`,
          data: {
            feedbackId: record.id,
            category: record.category,
            profile: record.profileId,
            transport: record.transport,
          },
          ...logFields(request),
        });
      }
      return reply.code(duplicate ? 200 : 201).send({
        id: record.id,
        kind: record.kind,
        duplicate,
        totalLikes: store.feedback.stats().likes,
      });
    },
  );

  app.post(
    '/api/visits/ping',
    { config: { rateLimit: { max: 90, timeWindow: '1 minute' } } },
    async (request, reply) => {
      const parsed = VisitPingSchema.safeParse(request.body);
      if (!parsed.success) return reply.code(400).send({ error: 'invalid ping' });
      const caller = ctx.caller(request);
      ctx.countVisit(request, caller.tier === 'visitor' ? 'visitor' : caller.tier, {
        durationDeltaMs: parsed.data.deltaMs,
        pageView: parsed.data.pageView,
        tz: parsed.data.tz,
        ref: parsed.data.ref,
        utmSource: parsed.data.utmSource,
        utmMedium: parsed.data.utmMedium,
        hasGclid: parsed.data.gclid,
        hasFbclid: parsed.data.fbclid,
        hasMsclkid: parsed.data.msclkid,
        automated: parsed.data.automated,
      });
      return reply.code(204).send();
    },
  );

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

  app.post(
    '/api/can-debug',
    { preHandler: requireClient, bodyLimit: 1024 * 1024, config: { rateLimit: { max: 20, timeWindow: '1 minute' } } },
    async (request, reply) => {
      if (!store.settings.get().debugCanEnabled) {
        return reply.code(202).send({ recorded: false, reason: 'disabled' });
      }
      const parsed = CanDebugUploadSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({
          error: 'invalid can debug payload',
          issues: parsed.error.issues.slice(0, 5).map((i) => `${i.path.join('.')}: ${i.message}`),
        });
      }
      if (parsed.data.transport === 'simulator') {
        return reply.code(202).send({ recorded: false, reason: 'simulator_excluded' });
      }
      const saved = store.canDebug.add(parsed.data);
      return reply.code(201).send({ recorded: true, id: saved.id, messageCount: saved.messageCount });
    },
  );

  app.post(
    '/api/manual-estimate',
    { preHandler: requireClient, bodyLimit: 18 * 1024 * 1024, config: { rateLimit: { max: 30, timeWindow: '1 minute' } } },
    async (request, reply) => {
      if (maintenanceMessage()) return reply.code(503).send({ error: 'maintenance', message: maintenanceMessage() });
      const settings = store.settings.get();
      if (!settings.manualEstimateEnabled) {
        return reply.code(403).send({ error: 'manual estimation is disabled' });
      }
      const parsed = ManualEstimateInputSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({
          error: 'invalid manual estimate input',
          issues: parsed.error.issues.slice(0, 8).map((i) => `${i.path.join('.') || 'input'}: ${i.message}`),
        });
      }
      const caller = ctx.caller(request);
      const hasMedia = parsed.data.sessions.some((s) => (s.media?.length ?? 0) > 0);
      const isMultiSession = parsed.data.sessions.length > 1;
      if ((hasMedia || isMultiSession) && !caller.user) {
        return reply.code(401).send({ error: 'account required' });
      }
      const result = estimateManualBatterySoh(parsed.data);
      ctx.log(request, {
        level: 'info',
        type: 'manual.estimated',
        message: `Manual SOH estimate: ${result.vehicleLabel}${
          result.estimatedSohPct !== null ? ` · ${result.estimatedSohPct}%` : ''
        } (${result.chargingSummary.sessionCount} sessions, ${result.chargingSummary.attachedMediaCount} media)`,
        data: {
          profileId: parsed.data.vehicle.profileId ?? null,
          sohPct: result.estimatedSohPct,
          confidenceLevel: result.confidenceLevel,
          sessions: result.chargingSummary.sessionCount,
          media: result.chargingSummary.attachedMediaCount,
        },
        ...logFields(request),
      });
      if (result.estimatedSohPct !== null) {
        ctx.countVisit(request, caller.tier === 'visitor' ? 'visitor' : caller.tier);
      }
      return reply.code(200).send({ result });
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

  app.post(
    '/api/report/ai-analysis',
    { preHandler: requireClient, config: { rateLimit: { max: 8, timeWindow: '1 minute' } } },
    async (request, reply) => {
      if (maintenanceMessage()) return reply.code(503).send({ error: 'maintenance', message: maintenanceMessage() });
      const settings = store.settings.get();
      if (!settings.aiAnalysisEnabled) {
        return reply.code(403).send({ error: 'ai_analysis_disabled' });
      }
      const caller = ctx.caller(request);
      if (!entitlements(caller.tier).aiAnalysis) {
        return reply.code(403).send({ error: 'account required', tier: caller.tier });
      }
      const report = parseReport(request, reply);
      if (!report) return reply;
      if (report.meta.adapter.transport === 'simulator') {
        return reply.code(400).send({ error: 'demo_not_supported' });
      }

      try {
        const analysis = await ctx.aiAnalyzer.analyze(report, report.meta.locale);
        ctx.log(request, {
          level: 'info',
          type: 'report.ai_analyzed',
          message: `AI analysis (${analysis.source}): ${describe(report, analysis.sohPct, analysis.verdict)}`,
          data: {
            source: analysis.source,
            model: analysis.model,
            zeroApiTokens: analysis.zeroApiTokens,
            profile: report.meta.profileId,
            transport: report.meta.adapter.transport,
            verdict: analysis.verdict,
          },
          ...logFields(request),
        });
        return reply.code(200).header('Cache-Control', 'no-store').send({ analysis });
      } catch (error) {
        if (error instanceof AiAnalysisError) {
          if (error.statusCode >= 500) {
            request.log.warn({ code: error.code }, 'AI report analysis failed');
          }
          ctx.log(request, {
            level: 'warn',
            type: 'report.ai_failed',
            message: `AI analysis failed (${error.code})`,
            data: { code: error.code, profile: report.meta.profileId },
            ...logFields(request),
          });
          return reply.code(error.statusCode).send({ error: error.code, message: error.message });
        }
        throw error;
      }
    },
  );
}
