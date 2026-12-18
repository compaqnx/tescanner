/**
 * Personal accounts: sign up, sign in (e-mail, Google, Apple), the scan
 * history, and the public battery passports an owner can share.
 *
 *   GET    /api/account                 who is signed in + what this service offers
 *   POST   /api/account                 sign up with e-mail and password
 *   PATCH  /api/account                 name / language
 *   DELETE /api/account                 close the account and delete its scans
 *   POST   /api/account/session         sign in
 *   DELETE /api/account/session         sign out
 *   POST   /api/account/sessions/end    sign out on every device
 *   POST   /api/account/password        change the password
 *   POST   /api/account/password/forgot ask for a reset link
 *   POST   /api/account/password/reset  set a new password with that link
 *   POST   /api/account/verify          confirm the e-mail address
 *   POST   /api/account/verify/resend   send the confirmation again
 *   GET    /api/account/reports         the signed-in person's scans
 *   GET    /api/account/reports/:id     one stored report (to redraw its summary sticker)
 *   GET    /api/account/reports/:id/pdf download one of them again
 *   DELETE /api/account/reports/:id     delete one of them
 *   GET    /api/account/cars            their cars, newest scan first
 *   GET    /api/account/cars/:reportId/history   that car's scans, oldest first, with key figures
 *   GET/POST/PATCH/DELETE /api/account/passports[/:id]
 *   GET    /api/auth/:provider/start    begin Google / Apple sign-in
 *   GET|POST /api/auth/:provider/callback
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { LOCALES } from '../../shared/report.js';
import { hashPassword, issueToken, readToken, OAUTH_COOKIE, USER_PASSWORD_MIN_LENGTH, verifyPassword } from '../auth.js';
import type { Context } from '../context.js';
import { canSendMail, resetMail, sendMail, verificationMail } from '../email.js';
import { enabledProviders, finishAuth, OauthError, startAuth } from '../oauth.js';
import { historyPoint, manualHistoryPoint } from '../../shared/history.js';
import {
  buildManualVehicleKey,
  estimateManualBatterySoh,
  ManualEstimateInputSchema,
  normalizeManualChemistry,
} from '../../shared/manualSoh.js';
import { renderReportPdf } from '../pdf/buildReport.js';
import { isEmailFormat, normalizeEmail, PROVIDERS, type Provider, type UserRecord } from '../store/users.js';

const VERIFY_TTL = 24 * 3600_000;
const RESET_TTL = 3600_000;
const OAUTH_TTL = 900;

const EmailSchema = z.string().trim().max(180).refine(isEmailFormat, 'not an e-mail address');
const PasswordSchema = z.string().min(USER_PASSWORD_MIN_LENGTH).max(200);
const LocaleSchema = z.enum(LOCALES);

const RASTER_DATA_URL_RE = /^data:image\/(png|jpeg|jpg|webp);base64,[A-Za-z0-9+/]+={0,2}$/;

function isValidAvatarUrl(value: string): boolean {
  if (value.startsWith('data:image/')) {
    return value.length <= 180_000 && RASTER_DATA_URL_RE.test(value);
  }
  if (value.length > 500) return false;
  try {
    const parsed = new URL(value);
    return parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

const AvatarUrlSchema = z.string().trim().min(1).max(180_000).refine(isValidAvatarUrl, 'invalid avatar image');

const SignUpSchema = z.strictObject({
  email: EmailSchema,
  password: PasswordSchema,
  name: z.string().trim().max(80).optional(),
  locale: LocaleSchema.optional(),
});
const SignInSchema = z.strictObject({ email: z.string().trim().max(180), password: z.string().max(200) });
const PassportSchema = z.strictObject({
  label: z.string().trim().max(80).nullish(),
  vin: z.string().trim().max(24).nullish(),
  reportId: z.string().max(64).nullish(),
  showVin: z.boolean().optional(),
  showCells: z.boolean().optional(),
  expiresInDays: z.number().int().min(1).max(3650).nullish(),
  /** Return a live link that already shares the same car or scan instead of making another. */
  reuse: z.boolean().optional(),
  /** 'car' (default): a scan of a car with a VIN shares the car's history. 'scan': only that scan. */
  scope: z.enum(['car', 'scan']).optional(),
});

/** Sign-in attempts per IP: slows down guessing without locking out an account. */
const FAILURE_WINDOW = 15 * 60_000;
const FAILURE_LIMIT = 10;

export function registerAccountRoutes(app: FastifyInstance, ctx: Context): void {
  const { config, store } = ctx;
  const failures = new Map<string, { count: number; first: number; until: number }>();

  const publicView = (user: UserRecord) => ({
    id: user.id,
    email: user.email,
    emailVerified: user.emailVerified,
    hasPassword: user.hasPassword,
    name: user.name,
    avatarUrl: user.avatarUrl,
    locale: user.locale,
    createdAt: user.createdAt,
    providers: user.providers,
  });

  const requireUser = async (request: FastifyRequest, reply: FastifyReply) => {
    const user = ctx.userSession(request);
    if (!user) {
      await reply.code(401).send({ error: 'sign in required' });
      return;
    }
    (request as FastifyRequest & { user?: UserRecord }).user = user;
  };
  const userOf = (request: FastifyRequest): UserRecord => (request as FastifyRequest & { user: UserRecord }).user;

  const accountsOn = async (_request: FastifyRequest, reply: FastifyReply) => {
    if (!config.accountsEnabled) await reply.code(404).send({ error: 'accounts are switched off' });
  };

  const tooManyFailures = (ip: string, now: number): number | null => {
    const entry = failures.get(ip);
    if (entry && entry.until > now) return Math.ceil((entry.until - now) / 1000);
    return null;
  };
  const noteFailure = (ip: string, now: number): void => {
    const entry = failures.get(ip);
    if (!entry || now - entry.first > FAILURE_WINDOW) failures.set(ip, { count: 1, first: now, until: 0 });
    else {
      entry.count += 1;
      if (entry.count >= FAILURE_LIMIT) entry.until = now + FAILURE_WINDOW;
    }
    if (failures.size > 10_000) failures.clear();
  };

  const link = (path: string) => `${config.publicUrl || ''}${path}`;
  const companyName = () => store.settings.get().companyName || 'EV battery scanner';

  /** Sends the confirmation link, or logs it when no mail server is set up. */
  const sendVerification = async (request: FastifyRequest, user: UserRecord, locale: 'en' | 'ro'): Promise<boolean> => {
    const token = store.users.issueToken(user.id, 'verify', VERIFY_TTL);
    if (!canSendMail(config) || !config.publicUrl) {
      request.log.info({ userId: user.id }, 'no mail server: e-mail confirmation link not sent');
      return false;
    }
    try {
      await sendMail(config, verificationMail(user.email, link(`/account?verify=${token}`), locale, companyName()));
      return true;
    } catch (error) {
      request.log.error({ err: error }, 'confirmation e-mail failed');
      ctx.log(request, { level: 'error', type: 'mail.failed', message: `Confirmation e-mail failed: ${(error as Error).message}` });
      return false;
    }
  };

  // ------------------------------------------------------------- identity

  app.get('/api/account', async (request) => {
    const user = ctx.userSession(request);
    if (user) store.users.touch(user.id);
    return {
      accountsEnabled: config.accountsEnabled,
      providers: enabledProviders(config),
      canSendMail: canSendMail(config) && Boolean(config.publicUrl),
      passwordMinLength: USER_PASSWORD_MIN_LENGTH,
      user: user ? publicView(user) : null,
    };
  });

  app.post('/api/account', { preHandler: accountsOn, config: { rateLimit: { max: 10, timeWindow: '1 hour' } } }, async (request, reply) => {
    const parsed = SignUpSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'invalid details', field: parsed.error.issues[0]?.path.join('.') ?? null });
    }
    const email = normalizeEmail(parsed.data.email);
    if (store.users.byEmail(email)) return reply.code(409).send({ error: 'email in use' });
    const user = store.users.create({
      email,
      passwordHash: await hashPassword(parsed.data.password),
      name: parsed.data.name ?? null,
      locale: parsed.data.locale ?? null,
    });
    ctx.startUserSession(reply, user);
    ctx.countVisit(request, 'user');
    ctx.log(request, { level: 'info', type: 'account.created', message: `Account created: ${user.email}`, data: { userId: user.id } });
    const sent = await sendVerification(request, user, parsed.data.locale ?? 'en');
    return { user: publicView(user), verificationSent: sent };
  });

  app.post('/api/account/session', { preHandler: accountsOn, config: { rateLimit: { max: 20, timeWindow: '5 minutes' } } }, async (request, reply) => {
    const now = Date.now();
    const wait = tooManyFailures(request.ip, now);
    if (wait !== null) return reply.code(429).send({ error: 'too many attempts', retryAfterSeconds: wait });
    const parsed = SignInSchema.safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid details' });
    const user = store.users.byEmail(parsed.data.email);
    const ok = user && !user.blockedAt && (await verifyPassword(parsed.data.password, store.users.passwordHash(user.id)));
    if (!ok || !user) {
      noteFailure(request.ip, now);
      ctx.log(request, { level: 'warn', type: 'account.failed', message: `Failed sign-in for ${normalizeEmail(parsed.data.email).slice(0, 80)}` });
      // One message for every case: it must not reveal which accounts exist.
      return reply.code(401).send({ error: 'wrong e-mail or password' });
    }
    failures.delete(request.ip);
    store.users.touch(user.id);
    ctx.startUserSession(reply, user);
    ctx.countVisit(request, 'user');
    ctx.log(request, { level: 'info', type: 'account.login', message: `Signed in: ${user.email}`, data: { userId: user.id } });
    return { user: publicView(user) };
  });

  app.delete('/api/account/session', async (_request, reply) => {
    ctx.endUserSession(reply);
    return reply.code(204).send();
  });

  app.post('/api/account/sessions/end', { preHandler: requireUser }, async (request, reply) => {
    store.users.signOutEverywhere(userOf(request).id);
    ctx.endUserSession(reply);
    return reply.code(204).send();
  });

  app.patch('/api/account', { preHandler: requireUser }, async (request, reply) => {
    const parsed = z
      .strictObject({
        name: z.string().trim().max(80).nullish(),
        locale: LocaleSchema.optional(),
        avatarUrl: AvatarUrlSchema.nullish(),
      })
      .safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid details' });
    const user = store.users.updateProfile(userOf(request).id, parsed.data);
    return { user: publicView(user!) };
  });

  app.post('/api/account/password', { preHandler: requireUser }, async (request, reply) => {
    const parsed = z.strictObject({ current: z.string().max(200).optional(), password: PasswordSchema }).safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid details', minLength: USER_PASSWORD_MIN_LENGTH });
    const user = userOf(request);
    // An account created with Google or Apple can set its first password here.
    if (user.hasPassword && !(await verifyPassword(parsed.data.current ?? '', store.users.passwordHash(user.id)))) {
      return reply.code(401).send({ error: 'wrong current password' });
    }
    store.users.setPassword(user.id, await hashPassword(parsed.data.password));
    const fresh = store.users.byId(user.id)!;
    ctx.startUserSession(reply, fresh);
    ctx.log(request, { level: 'info', type: 'account.password', message: `Password changed: ${user.email}`, data: { userId: user.id } });
    return { user: publicView(fresh) };
  });

  app.post('/api/account/password/forgot', { preHandler: accountsOn, config: { rateLimit: { max: 5, timeWindow: '1 hour' } } }, async (request) => {
    const parsed = z.strictObject({ email: z.string().trim().max(180), locale: LocaleSchema.optional() }).safeParse(request.body);
    const user = parsed.success ? store.users.byEmail(parsed.data.email) : null;
    if (user && canSendMail(config) && config.publicUrl) {
      const token = store.users.issueToken(user.id, 'reset', RESET_TTL);
      try {
        await sendMail(config, resetMail(user.email, link(`/account?reset=${token}`), parsed.data?.locale ?? 'en', companyName()));
      } catch (error) {
        request.log.error({ err: error }, 'reset e-mail failed');
      }
    }
    // Always the same answer: whether an account exists is not revealed.
    return { sent: true };
  });

  app.post('/api/account/password/reset', { preHandler: accountsOn, config: { rateLimit: { max: 10, timeWindow: '1 hour' } } }, async (request, reply) => {
    const parsed = z.strictObject({ token: z.string().max(200), password: PasswordSchema }).safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid details', minLength: USER_PASSWORD_MIN_LENGTH });
    const user = store.users.consumeToken(parsed.data.token, 'reset');
    if (!user) return reply.code(400).send({ error: 'this link is no longer valid' });
    store.users.setPassword(user.id, await hashPassword(parsed.data.password));
    // Resetting by e-mail also proves the address.
    store.users.markVerified(user.id);
    const fresh = store.users.byId(user.id)!;
    ctx.startUserSession(reply, fresh);
    ctx.log(request, { level: 'info', type: 'account.reset', message: `Password reset: ${user.email}`, data: { userId: user.id } });
    return { user: publicView(fresh) };
  });

  app.post('/api/account/verify', { preHandler: accountsOn }, async (request, reply) => {
    const parsed = z.strictObject({ token: z.string().max(200) }).safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid details' });
    const user = store.users.consumeToken(parsed.data.token, 'verify');
    if (!user) return reply.code(400).send({ error: 'this link is no longer valid' });
    store.users.markVerified(user.id);
    const fresh = store.users.byId(user.id)!;
    if (!ctx.userSession(request)) ctx.startUserSession(reply, fresh);
    return { user: publicView(fresh) };
  });

  app.post('/api/account/verify/resend', { preHandler: requireUser, config: { rateLimit: { max: 5, timeWindow: '1 hour' } } }, async (request) => {
    const user = userOf(request);
    if (user.emailVerified) return { sent: false, verified: true };
    return { sent: await sendVerification(request, user, (user.locale as 'en' | 'ro') ?? 'en'), verified: false };
  });

  app.delete('/api/account', { preHandler: requireUser }, async (request, reply) => {
    const parsed = z.strictObject({ password: z.string().max(200).optional() }).safeParse(request.body ?? {});
    const user = userOf(request);
    if (user.hasPassword && !(await verifyPassword(parsed.success ? (parsed.data.password ?? '') : '', store.users.passwordHash(user.id)))) {
      return reply.code(401).send({ error: 'wrong password' });
    }
    // Their scans were only kept because of the account: they go as well.
    const reports = store.reports.list({ userId: user.id, limit: 1000 }).items;
    for (const report of reports) store.reports.deleteOwned(user.id, report.id);
    store.users.delete(user.id);
    ctx.endUserSession(reply);
    ctx.log(request, { level: 'info', type: 'account.deleted', message: `Account closed: ${user.email}`, data: { reports: reports.length } });
    return reply.code(204).send();
  });

  // -------------------------------------------------------------- history

  app.get('/api/account/reports', { preHandler: requireUser }, async (request) => {
    const query = z
      .object({ limit: z.coerce.number().int().min(1).max(200).optional(), offset: z.coerce.number().int().min(0).optional(), q: z.string().max(80).optional() })
      .parse(request.query);
    return store.reports.list({ ...query, userId: userOf(request).id });
  });

  app.get('/api/account/cars', { preHandler: requireUser }, async (request) => {
    const userId = userOf(request).id;
    const obdCars = store.reports.carsOf(userId);
    const manualGroups = store.manualEstimates.vehiclesOf(userId);
    const manualByVin = new Map(manualGroups.filter((g) => g.vin).map((g) => [g.vin!, g]));
    const manualByKey = new Map(manualGroups.map((g) => [g.vehicleKey, g]));
    const matchedKeys = new Set<string>();

    const items = obdCars.map((car) => {
      const fallbackKey = buildManualVehicleKey({
        profileId: car.profileId,
        customName: [car.make, car.model, car.year].filter(Boolean).join(' '),
      });
      const m = (car.vin ? manualByVin.get(car.vin) : undefined) ?? manualByKey.get(fallbackKey);
      if (m) matchedKeys.add(m.vehicleKey);
      return {
        ...car,
        chemistry: normalizeManualChemistry(car.chemistry, car.profileId),
        manualCount: m?.manualCount ?? 0,
        lastManualAt: m?.lastManualAt ?? null,
        latestManualSoh: m?.latestManualSoh ?? null,
        latestManualMargin: m?.latestManualMargin ?? null,
        latestManualConfidence: m?.latestManualConfidence ?? null,
        latestManualVerdict: m?.latestManualVerdict ?? null,
        latestManualId: m?.latestManualId ?? null,
      };
    });

    const manualOnly = manualGroups.filter((g) => !matchedKeys.has(g.vehicleKey));
    return { items, manualVehicles: manualOnly };
  });

  app.get('/api/account/cars/:reportId/history', { preHandler: requireUser }, async (request, reply) => {
    const reportId = (request.params as { reportId: string }).reportId;
    const userId = userOf(request).id;

    if (reportId.startsWith('manual:')) {
      const manualId = reportId.slice('manual:'.length);
      const anchor = store.manualEstimates.getSummaryOwned(userId, manualId);
      if (!anchor) return reply.code(404).send({ error: 'not found' });
      const manualRecords = store.manualEstimates.forCarHistory(userId, { vin: anchor.vin, vehicleKey: anchor.vehicleKey });
      const obdRecords = anchor.vin
        ? store.reports.forPassport(userId, { vin: anchor.vin, reportId: null }).slice().reverse()
        : [];
      const points = [
        ...obdRecords.map((record) =>
          historyPoint(record.id, record.scannedAt, store.reports.getReport(record.id), { soh: record.soh, verdict: record.verdict }),
        ),
        ...manualRecords.map((m) =>
          manualHistoryPoint({
            id: m.id,
            measuredAt: m.measuredAt,
            sohPct: m.estimatedSohPct,
            verdict: m.verdict,
            usableKwh: m.estimatedSohPct !== null ? Math.round((m.estimatedSohPct / 100) * m.originalUsableKwh * 10) / 10 : null,
            originalUsableKwh: m.originalUsableKwh,
            odometerKm: m.odometerKm,
            confidenceLowPct: m.confidenceLowPct,
            confidenceHighPct: m.confidenceHighPct,
            marginPct: m.marginPct,
            sessionCount: m.sessionCount,
          }),
        ),
      ].sort((a, b) => a.scannedAt - b.scannedAt);
      return {
        car: { vin: anchor.vin, make: anchor.make, model: anchor.model ?? anchor.vehicleLabel, year: anchor.year },
        points,
      };
    }

    const records = store.reports.carHistory(userId, reportId);
    if (records.length === 0) return reply.code(404).send({ error: 'not found' });
    const newest = records[records.length - 1]!;
    const manualRecords = newest.vin
      ? store.manualEstimates.forCarHistory(userId, { vin: newest.vin })
      : store.manualEstimates.forCarHistory(userId, {
          vehicleKey: buildManualVehicleKey({
            profileId: newest.profile,
            customName: [newest.make, newest.model, newest.year].filter(Boolean).join(' '),
          }),
        });
    const points = [
      ...records.map((record) =>
        historyPoint(record.id, record.scannedAt, store.reports.getReport(record.id), { soh: record.soh, verdict: record.verdict }),
      ),
      ...manualRecords.map((m) =>
        manualHistoryPoint({
          id: m.id,
          measuredAt: m.measuredAt,
          sohPct: m.estimatedSohPct,
          verdict: m.verdict,
          usableKwh: m.estimatedSohPct !== null ? Math.round((m.estimatedSohPct / 100) * m.originalUsableKwh * 10) / 10 : null,
          originalUsableKwh: m.originalUsableKwh,
          odometerKm: m.odometerKm,
          confidenceLowPct: m.confidenceLowPct,
          confidenceHighPct: m.confidenceHighPct,
          marginPct: m.marginPct,
          sessionCount: m.sessionCount,
        }),
      ),
    ].sort((a, b) => a.scannedAt - b.scannedAt);
    return {
      car: { vin: newest.vin, make: newest.make, model: newest.model, year: newest.year },
      points,
    };
  });

  // ------------------------------------------------ manual SOH measurements

  app.get('/api/account/manual-estimates', { preHandler: requireUser }, async (request) => {
    const query = z.object({ limit: z.coerce.number().int().min(1).max(200).optional() }).parse(request.query);
    return { items: store.manualEstimates.listByUser(userOf(request).id, query.limit ?? 100) };
  });

  app.get('/api/account/manual-estimates/:id', { preHandler: requireUser }, async (request, reply) => {
    const id = (request.params as { id: string }).id;
    const estimate = store.manualEstimates.getOwned(userOf(request).id, id);
    if (!estimate) return reply.code(404).send({ error: 'not found' });
    return reply.header('Cache-Control', 'no-store').send({ estimate });
  });

  app.post(
    '/api/account/manual-estimates',
    { preHandler: requireUser, bodyLimit: 18 * 1024 * 1024, config: { rateLimit: { max: 30, timeWindow: '1 minute' } } },
    async (request, reply) => {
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
      const user = userOf(request);
      const result = estimateManualBatterySoh(parsed.data);
      const estimate = store.manualEstimates.save(user.id, { input: parsed.data, result });
      ctx.log(request, {
        level: 'info',
        type: 'manual.saved',
        message: `Manual measurement saved: ${result.vehicleLabel}${result.estimatedSohPct !== null ? ` · ${result.estimatedSohPct}%` : ''}`,
        data: { userId: user.id, sessions: result.chargingSummary.sessionCount, media: result.chargingSummary.attachedMediaCount },
      });
      return reply.code(201).send({ estimate, result });
    },
  );

  app.put(
    '/api/account/manual-estimates/:id',
    { preHandler: requireUser, bodyLimit: 18 * 1024 * 1024, config: { rateLimit: { max: 30, timeWindow: '1 minute' } } },
    async (request, reply) => {
      const settings = store.settings.get();
      if (!settings.manualEstimateEnabled) {
        return reply.code(403).send({ error: 'manual estimation is disabled' });
      }
      const id = (request.params as { id: string }).id;
      const parsed = ManualEstimateInputSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({
          error: 'invalid manual estimate input',
          issues: parsed.error.issues.slice(0, 8).map((i) => `${i.path.join('.') || 'input'}: ${i.message}`),
        });
      }
      const user = userOf(request);
      const result = estimateManualBatterySoh(parsed.data);
      const estimate = store.manualEstimates.save(user.id, { id, input: parsed.data, result });
      if (!estimate) return reply.code(404).send({ error: 'not found' });
      ctx.log(request, {
        level: 'info',
        type: 'manual.updated',
        message: `Manual measurement updated: ${result.vehicleLabel}${result.estimatedSohPct !== null ? ` · ${result.estimatedSohPct}%` : ''}`,
        data: { userId: user.id, sessions: result.chargingSummary.sessionCount, media: result.chargingSummary.attachedMediaCount },
      });
      return reply.code(200).send({ estimate, result });
    },
  );

  app.delete('/api/account/manual-estimates/:id', { preHandler: requireUser }, async (request, reply) => {
    const id = (request.params as { id: string }).id;
    if (!store.manualEstimates.deleteOwned(userOf(request).id, id)) return reply.code(404).send({ error: 'not found' });
    return reply.code(204).send();
  });

  app.get('/api/account/reports/:id/pdf', { preHandler: requireUser }, async (request, reply) => {
    const id = (request.params as { id: string }).id;
    const user = userOf(request);
    const record = store.reports.get(id);
    if (!record || record.userId !== user.id) return reply.code(404).send({ error: 'not found' });
    const report = store.reports.getReport(id);
    if (!report) return reply.code(404).send({ error: 'report not stored' });
    const rendered = await renderReportPdf(report, {
      id,
      companyName: store.settings.get().companyName || undefined,
      verifyUrl: ctx.publicLink(request, '/v/{id}'),
    });
    const vinPart = report.vehicle.vin ? report.vehicle.vin.slice(-6) : report.meta.profileId;
    return reply
      .header('Content-Type', 'application/pdf')
      .header('Content-Disposition', `attachment; filename="battery-report-${vinPart}-${report.meta.createdAt.slice(0, 10)}.pdf"`)
      .header('Cache-Control', 'no-store')
      .send(rendered.pdf);
  });

  // The stored report itself, so the browser can draw the summary sticker again.
  app.get('/api/account/reports/:id', { preHandler: requireUser }, async (request, reply) => {
    const id = (request.params as { id: string }).id;
    const record = store.reports.get(id);
    if (!record || record.userId !== userOf(request).id) return reply.code(404).send({ error: 'not found' });
    const report = store.reports.getReport(id);
    if (!report) return reply.code(404).send({ error: 'report not stored' });
    return reply.header('Cache-Control', 'no-store').send({ id, report });
  });

  app.delete('/api/account/reports/:id', { preHandler: requireUser }, async (request, reply) => {
    const id = (request.params as { id: string }).id;
    if (!store.reports.deleteOwned(userOf(request).id, id)) return reply.code(404).send({ error: 'not found' });
    return reply.code(204).send();
  });

  // ------------------------------------------------------------ passports

  // Absolute even without PUBLIC_URL: the link is copied, sent and drawn into a QR code.
  const passportView = (request: FastifyRequest, record: ReturnType<typeof store.passports.create>) => ({
    ...record,
    url: ctx.publicLink(request, `/p/${record.slug}`),
    live: store.passports.isLive(record),
  });

  app.get('/api/account/passports', { preHandler: requireUser }, async (request) => ({
    items: store.passports.listByUser(userOf(request).id).map((record) => passportView(request, record)),
  }));

  app.post('/api/account/passports', { preHandler: requireUser }, async (request, reply) => {
    const parsed = PassportSchema.safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid details' });
    const user = userOf(request);
    const { vin: givenVin, reportId, expiresInDays, reuse, scope, ...rest } = parsed.data;
    if (!givenVin && !reportId) return reply.code(400).send({ error: 'choose a car or a scan' });
    let vin = givenVin ?? null;
    // Only the owner's own data may be shared.
    if (reportId) {
      const record = store.reports.get(reportId);
      if (!record || record.userId !== user.id) return reply.code(404).send({ error: 'scan not found' });
      // A demo scan is made-up data: it never becomes a passport a buyer could trust.
      if (record.transport === 'simulator') return reply.code(400).send({ error: 'demo scan' });
      // A scan of a car with a VIN shares that car's whole history, unless only this scan was asked for.
      if (!vin && scope !== 'scan') vin = record.vin;
    } else if (vin && !store.reports.list({ userId: user.id, limit: 1000 }).items.some((item) => item.vin === vin)) {
      return reply.code(404).send({ error: 'no scan of that car' });
    }
    const target = { vin, reportId: vin ? null : (reportId ?? null) };
    if (reuse) {
      const existing = store.passports.findLive(user.id, target);
      if (existing) return { ...passportView(request, existing), reused: true };
    }
    const record = store.passports.create(user.id, {
      ...rest,
      ...target,
      expiresAt: expiresInDays ? Date.now() + expiresInDays * 86_400_000 : null,
    });
    ctx.log(request, { level: 'info', type: 'passport.created', message: `Passport shared: ${record.label ?? record.vin ?? record.slug}`, data: { userId: user.id } });
    return { ...passportView(request, record), reused: false };
  });

  app.patch('/api/account/passports/:id', { preHandler: requireUser }, async (request, reply) => {
    const parsed = PassportSchema.partial().extend({ revoked: z.boolean().optional() }).safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid details' });
    const user = userOf(request);
    const id = Number((request.params as { id: string }).id);
    const { revoked, expiresInDays, ...rest } = parsed.data;
    let record = store.passports.update(user.id, id, {
      ...rest,
      expiresAt: expiresInDays === undefined ? undefined : expiresInDays ? Date.now() + expiresInDays * 86_400_000 : null,
    });
    if (!record) return reply.code(404).send({ error: 'not found' });
    if (revoked !== undefined) record = store.passports.setRevoked(user.id, id, revoked)!;
    return passportView(request, record);
  });

  app.delete('/api/account/passports/:id', { preHandler: requireUser }, async (request, reply) => {
    const id = Number((request.params as { id: string }).id);
    if (!store.passports.delete(userOf(request).id, id)) return reply.code(404).send({ error: 'not found' });
    return reply.code(204).send();
  });

  // --------------------------------------------------- Google / Apple

  const providerParam = (request: FastifyRequest): Provider | null => {
    const value = (request.params as { provider: string }).provider;
    return (PROVIDERS as readonly string[]).includes(value) ? (value as Provider) : null;
  };

  app.get('/api/auth/:provider/start', async (request, reply) => {
    const provider = providerParam(request);
    if (!provider || !config.accountsEnabled || !enabledProviders(config).includes(provider)) {
      return reply.code(404).send({ error: 'this sign-in method is not available' });
    }
    const { url, state, verifier, nonce } = startAuth(config, provider);
    const back = typeof (request.query as { next?: string }).next === 'string' ? (request.query as { next: string }).next : '/account';
    const token = issueToken(config.SESSION_SECRET, 'oauth', { pr: provider, st: state, cv: verifier, no: nonce, rt: back }, OAUTH_TTL);
    // The provider sends the browser back to us: Apple with a cross-site POST,
    // which only a SameSite=None cookie survives.
    reply.setCookie(OAUTH_COOKIE, token, ctx.cookieOptions(OAUTH_TTL, config.secureCookies ? 'none' : 'lax'));
    return reply.redirect(url, 302);
  });

  const callback = async (request: FastifyRequest, reply: FastifyReply) => {
    const provider = providerParam(request);
    const source = (request.method === 'POST' ? request.body : request.query) as Record<string, string> | undefined;
    const fail = (reason: string) => reply.redirect(`/account?error=${encodeURIComponent(reason)}`, 302);
    if (!provider || !config.accountsEnabled) return fail('unavailable');
    reply.clearCookie(OAUTH_COOKIE, { path: '/' });
    const state = readToken(config.SESSION_SECRET, 'oauth', request.cookies[OAUTH_COOKIE]);
    if (!state || state.pr !== provider || !state.st || state.st !== source?.state) return fail('state');
    if (source?.error) return fail(String(source.error).slice(0, 40));
    if (!source?.code) return fail('code');

    let identity;
    try {
      identity = await finishAuth(config, provider, {
        code: source.code,
        verifier: state.cv ?? '',
        nonce: state.no ?? '',
        // Apple sends the name once, as JSON, in the first callback.
        appleName: readAppleName(source.user),
      });
    } catch (error) {
      const reason = error instanceof OauthError ? error.reason : 'provider';
      request.log.warn({ err: error }, 'external sign-in failed');
      ctx.log(request, { level: 'warn', type: 'account.oauthFailed', message: `${provider} sign-in failed: ${(error as Error).message}` });
      return fail(reason);
    }

    let user = store.users.byIdentity(provider, identity.subject);
    if (!user) {
      if (!identity.email) return fail('email');
      const existing = store.users.byEmail(identity.email);
      if (existing) {
        // Same address, so the same person: the provider has confirmed it.
        if (!identity.emailVerified) return fail('email');
        user = existing;
      } else {
        user = store.users.create({
          email: identity.email,
          name: identity.name,
          avatarUrl: identity.picture,
          emailVerified: identity.emailVerified,
        });
        ctx.log(request, { level: 'info', type: 'account.created', message: `Account created with ${provider}: ${user.email}`, data: { userId: user.id } });
      }
      store.users.linkIdentity(user.id, provider, identity.subject, identity.email);
      if (identity.emailVerified) store.users.markVerified(user.id);
      user = store.users.byId(user.id)!;
    }
    if (user.blockedAt) return fail('blocked');
    if (!user.avatarUrl && identity.picture) {
      user = store.users.updateProfile(user.id, { avatarUrl: identity.picture }) ?? user;
    }
    store.users.touch(user.id);
    ctx.startUserSession(reply, user);
    ctx.countVisit(request, 'user');
    ctx.log(request, { level: 'info', type: 'account.login', message: `Signed in with ${provider}: ${user.email}`, data: { userId: user.id } });
    const back = state.rt && state.rt.startsWith('/') && !state.rt.startsWith('//') ? state.rt : '/account';
    return reply.redirect(back, 302);
  };

  app.get('/api/auth/:provider/callback', callback);
  // Apple answers with response_mode=form_post.
  app.post('/api/auth/:provider/callback', callback);

  app.addHook('onClose', async () => failures.clear());
}

/** Apple's first callback carries {"name":{"firstName":…,"lastName":…}} as text. */
function readAppleName(value: string | undefined): string | null {
  if (!value) return null;
  try {
    const parsed = JSON.parse(value) as { name?: { firstName?: string; lastName?: string } };
    const name = [parsed.name?.firstName, parsed.name?.lastName].filter(Boolean).join(' ').trim();
    return name || null;
  } catch {
    return null;
  }
}
