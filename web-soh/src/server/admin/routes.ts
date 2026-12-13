/**
 * Admin API (all under /api/admin; everything but the login needs the admin cookie).
 *
 *   GET    /session              { configured, authenticated }
 *   POST   /session              { password } → admin cookie
 *   DELETE /session              sign out
 *   POST   /password             { current, next }
 *   GET    /stats?days=30        dashboard numbers
 *   GET    /system               version, uptime, memory, database size
 *   GET    /codes                access codes
 *   POST   /codes                { label, expiresAt?, maxUses? } → { code (shown once), record }
 *   PATCH  /codes/:id            { label?, expiresAt?, maxUses?, revoked? }
 *   DELETE /codes/:id
 *   POST   /sessions/revoke      sign every client out
 *   GET    /reports?q&verdict&limit&offset
 *   GET    /reports.csv
 *   GET    /reports/:id/pdf      re-render a stored report
 *   DELETE /reports/:id
 *   GET    /events?level&type&q&before&limit
 *   GET    /settings  PUT /settings
 *   POST   /maintenance/purge    apply retention now
 */
import { statSync } from 'node:fs';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { ADMIN_COOKIE, PASSWORD_MIN_LENGTH } from '../auth.js';
import type { Context } from '../context.js';
import { renderReportPdf } from '../pdf/buildReport.js';
import { databaseFile } from '../store/db.js';
import { reportsToCsv } from '../store/reports.js';
import { SettingsPatchSchema } from '../store/settings.js';
import { buildZip, collectProjectFiles } from '../utils/zip.js';
import { adminAccount, clientEpoch } from './account.js';

const LOCK_AFTER = 5;
const LOCK_MS = 15 * 60_000;

const CodeCreateSchema = z.strictObject({
  label: z.string().trim().min(1).max(80),
  expiresAt: z.number().int().positive().nullable().optional(),
  maxUses: z.number().int().min(1).max(1_000_000).nullable().optional(),
});
const CodePatchSchema = z.strictObject({
  label: z.string().trim().min(1).max(80).optional(),
  expiresAt: z.number().int().positive().nullable().optional(),
  maxUses: z.number().int().min(1).max(1_000_000).nullable().optional(),
  revoked: z.boolean().optional(),
});
const PasswordSchema = z.strictObject({ current: z.string().max(200), next: z.string().min(PASSWORD_MIN_LENGTH).max(200) });
const EventQuerySchema = z.object({
  level: z.enum(['info', 'warn', 'error']).optional(),
  type: z.string().max(40).optional(),
  q: z.string().max(100).optional(),
  before: z.coerce.number().int().positive().optional(),
  limit: z.coerce.number().int().min(1).max(500).optional(),
});
const ReportQuerySchema = z.object({
  q: z.string().max(100).optional(),
  verdict: z.string().max(20).optional(),
  limit: z.coerce.number().int().min(1).max(1000).optional(),
  offset: z.coerce.number().int().min(0).optional(),
});

function bad(reply: FastifyReply, error: z.ZodError) {
  return reply.code(400).send({ error: 'invalid input', issues: error.issues.slice(0, 5).map((i) => `${i.path.join('.')}: ${i.message}`) });
}

export async function registerAdminRoutes(app: FastifyInstance, ctx: Context): Promise<void> {
  const { store, config } = ctx;
  const failures = new Map<string, { count: number; first: number; until: number }>();
  const started = Date.now();

  const audit = (request: FastifyRequest, message: string, data?: Record<string, unknown>) =>
    ctx.log(request, { level: 'info', type: 'admin.action', message, data: data ?? null });

  await app.register(
    async (admin) => {
      // Optional IP allow-list: other clients do not even learn the admin API exists.
      admin.addHook('onRequest', async (request, reply) => {
        if (config.adminAllowIps.length > 0 && !config.adminAllowIps.includes(request.ip)) {
          return reply.code(404).send({ error: 'not found' });
        }
        reply.header('Cache-Control', 'no-store');
      });
      admin.addHook('preHandler', async (request, reply) => {
        const open = request.routeOptions.url === '/api/admin/session' || request.routeOptions.url === '/api/admin/setup';
        if (!open && !ctx.isAdmin(request)) return reply.code(401).send({ error: 'admin authentication required' });
      });

      // ------------------------------------------------------------ session
      admin.get('/session', async (request) => ({
        configured: adminAccount.isConfigured(store),
        authenticated: ctx.isAdmin(request),
      }));

      admin.post('/setup', { config: { rateLimit: { max: 5, timeWindow: '1 minute' } } }, async (request, reply) => {
        if (adminAccount.isConfigured(store)) {
          return reply.code(403).send({ error: 'already configured' });
        }
        const parsed = z.strictObject({ password: z.string().min(PASSWORD_MIN_LENGTH).max(200) }).safeParse(request.body);
        if (!parsed.success) return bad(reply, parsed.error);
        await adminAccount.setPassword(store, parsed.data.password);
        ctx.startAdminSession(reply);
        ctx.log(request, { level: 'info', type: 'admin.login', message: 'Admin password configured (initial setup)' });
        return { authenticated: true };
      });

      admin.post('/session', { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } }, async (request, reply) => {
        const now = Date.now();
        const entry = failures.get(request.ip);
        if (entry && entry.until > now) {
          return reply.code(429).send({ error: 'too many attempts', retryAfterSeconds: Math.ceil((entry.until - now) / 1000) });
        }
        const password = (request.body as { password?: unknown } | null)?.password;
        if (!(await adminAccount.verify(store, password))) {
          // Failures count within a 15-minute window; the 5th locks the IP for 15 minutes.
          const recent = entry && entry.first > now - LOCK_MS;
          const count = (recent ? entry.count : 0) + 1;
          failures.set(request.ip, { count, first: recent ? entry.first : now, until: count >= LOCK_AFTER ? now + LOCK_MS : 0 });
          if (failures.size > 10_000) failures.clear(); // bound memory under a distributed attack
          ctx.log(request, {
            level: 'warn',
            type: 'admin.failed',
            message: count >= LOCK_AFTER ? `Admin sign-in failed ${count} times: locked for 15 minutes` : 'Admin sign-in failed',
          });
          return reply.code(401).send({ error: 'invalid password' });
        }
        failures.delete(request.ip);
        ctx.startAdminSession(reply);
        ctx.log(request, { level: 'info', type: 'admin.login', message: 'Admin signed in' });
        return { authenticated: true };
      });

      admin.delete('/session', async (_request, reply) => {
        reply.clearCookie(ADMIN_COOKIE, { path: '/' });
        return { authenticated: false };
      });

      admin.post('/password', async (request, reply) => {
        const parsed = PasswordSchema.safeParse(request.body);
        if (!parsed.success) return bad(reply, parsed.error);
        if (!(await adminAccount.verify(store, parsed.data.current))) return reply.code(403).send({ error: 'wrong current password' });
        await adminAccount.setPassword(store, parsed.data.next);
        ctx.startAdminSession(reply); // keep this browser signed in, end the others
        audit(request, 'Admin password changed');
        return { ok: true };
      });

      // ---------------------------------------------------------- overview
      admin.get('/stats', async (request) => {
        const days = Math.min(Math.max(Number((request.query as { days?: string }).days) || 30, 1), 365);
        return {
          ...store.stats(days),
          activeCodes: store.codes.countActive(),
          visits: store.visits.stats(days),
          users: store.users.counts(Date.now() - days * 86_400_000),
          accountsEnabled: config.accountsEnabled,
        };
      });

      // ------------------------------------------------------------- accounts

      admin.get('/users', async (request) => {
        const query = z
          .object({ q: z.string().max(80).optional(), limit: z.coerce.number().int().min(1).max(500).optional(), offset: z.coerce.number().int().min(0).optional() })
          .parse(request.query);
        const { items, total } = store.users.list(query);
        return { total, items: items.map((user) => ({ ...user, ...store.users.activity(user.id) })) };
      });

      admin.patch('/users/:id', async (request, reply) => {
        const id = Number((request.params as { id: string }).id);
        const parsed = z.strictObject({ blocked: z.boolean() }).safeParse(request.body);
        if (!parsed.success) return reply.code(400).send({ error: 'invalid request' });
        const user = store.users.setBlocked(id, parsed.data.blocked);
        if (!user) return reply.code(404).send({ error: 'not found' });
        audit(request, `Account ${parsed.data.blocked ? 'blocked' : 'unblocked'}: ${user.email}`, { userId: id });
        return user;
      });

      admin.delete('/users/:id', async (request, reply) => {
        const id = Number((request.params as { id: string }).id);
        const user = store.users.byId(id);
        if (!user) return reply.code(404).send({ error: 'not found' });
        // Their own scans go with the account, as they do when they close it.
        for (const report of store.reports.list({ userId: id, limit: 1000 }).items) store.reports.deleteOwned(id, report.id);
        store.users.delete(id);
        audit(request, `Account deleted: ${user.email}`, { userId: id });
        return reply.code(204).send();
      });

      /**
       * A one-time password link for an account, for when the service cannot
       * send e-mail. Handing it out means taking over that account, so it is
       * written to the audit log.
       */
      admin.post('/users/:id/reset-link', async (request, reply) => {
        const id = Number((request.params as { id: string }).id);
        const user = store.users.byId(id);
        if (!user) return reply.code(404).send({ error: 'not found' });
        const token = store.users.issueToken(id, 'reset', 3600_000);
        audit(request, `Password reset link issued for ${user.email}`, { userId: id });
        return { url: `${config.publicUrl || ''}/account?reset=${token}`, expiresInMinutes: 60 };
      });

      admin.get('/system', async () => {
        const file = databaseFile(config.DATA_DIR);
        const size = (path: string) => {
          try {
            return statSync(path).size;
          } catch {
            return 0;
          }
        };
        const memory = process.memoryUsage();
        return {
          version: process.env.APP_VERSION ?? process.env.npm_package_version ?? 'dev',
          node: process.version,
          startedAt: started,
          uptimeSeconds: Math.round(process.uptime()),
          memoryMb: Math.round(memory.rss / 1048576),
          heapMb: Math.round(memory.heapUsed / 1048576),
          databaseBytes: file ? size(file) + size(`${file}-wal`) : 0,
          accountsEnabled: config.accountsEnabled,
          adminIpRestricted: config.adminAllowIps.length > 0,
          trustProxy: config.TRUST_PROXY === 'true',
        };
      });

      // ------------------------------------------------------- access codes
      admin.get('/codes', async () => ({ items: store.codes.list() }));

      admin.post('/codes', async (request, reply) => {
        const parsed = CodeCreateSchema.safeParse(request.body);
        if (!parsed.success) return bad(reply, parsed.error);
        const created = store.codes.create(parsed.data);
        audit(request, `Access code created: "${created.record.label}"`, { codeId: created.record.id });
        return created;
      });

      admin.patch('/codes/:id', async (request, reply) => {
        const parsed = CodePatchSchema.safeParse(request.body);
        if (!parsed.success) return bad(reply, parsed.error);
        const updated = store.codes.update(Number((request.params as { id: string }).id), parsed.data);
        if (!updated) return reply.code(404).send({ error: 'not found' });
        const what = parsed.data.revoked === true ? 'revoked' : parsed.data.revoked === false ? 'restored' : 'updated';
        audit(request, `Access code ${what}: "${updated.label}"`, { codeId: updated.id, ...parsed.data });
        return updated;
      });

      admin.delete('/codes/:id', async (request, reply) => {
        const id = Number((request.params as { id: string }).id);
        const code = store.codes.get(id);
        if (!code || !store.codes.delete(id)) return reply.code(404).send({ error: 'not found' });
        audit(request, `Access code deleted: "${code.label}"`, { codeId: id });
        return reply.code(204).send();
      });

      admin.post('/sessions/revoke', async (request) => {
        clientEpoch.bump(store);
        audit(request, 'All client sessions ended');
        return { ok: true };
      });

      // ------------------------------------------------------------ reports
      admin.get('/reports', async (request, reply) => {
        const parsed = ReportQuerySchema.safeParse(request.query);
        if (!parsed.success) return bad(reply, parsed.error);
        return store.reports.list(parsed.data);
      });

      admin.get('/reports.csv', async (request, reply) => {
        const parsed = ReportQuerySchema.safeParse(request.query);
        if (!parsed.success) return bad(reply, parsed.error);
        const { items } = store.reports.list({ ...parsed.data, limit: 1000, offset: 0 });
        audit(request, `Report list exported (${items.length} rows)`);
        return reply
          .header('Content-Type', 'text/csv; charset=utf-8')
          .header('Content-Disposition', `attachment; filename="soh-reports-${new Date().toISOString().slice(0, 10)}.csv"`)
          .send(reportsToCsv(items));
      });

      admin.get('/reports/:id/pdf', async (request, reply) => {
        const id = (request.params as { id: string }).id;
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
          .send(rendered.pdf);
      });

      admin.delete('/reports/:id', async (request, reply) => {
        const id = (request.params as { id: string }).id;
        if (!store.reports.delete(id)) return reply.code(404).send({ error: 'not found' });
        audit(request, `Report deleted: ${id}`);
        return reply.code(204).send();
      });

      // ------------------------------------------------------------- events
      admin.get('/events', async (request, reply) => {
        const parsed = EventQuerySchema.safeParse(request.query);
        if (!parsed.success) return bad(reply, parsed.error);
        return { items: store.events.list(parsed.data) };
      });

      // ----------------------------------------------------------- settings
      admin.get('/settings', async () => store.settings.get());

      admin.put('/settings', async (request, reply) => {
        const parsed = SettingsPatchSchema.safeParse(request.body);
        if (!parsed.success) return bad(reply, parsed.error);
        const before = store.settings.get();
        const next = store.settings.update(parsed.data);
        if (next.reportStorage !== before.reportStorage) store.reports.reduceTo(next.reportStorage);
        const changed = Object.keys(parsed.data).filter(
          (key) => JSON.stringify(before[key as keyof typeof before]) !== JSON.stringify(next[key as keyof typeof next]),
        );
        if (changed.length) audit(request, `Settings changed: ${changed.join(', ')}`, Object.fromEntries(changed.map((k) => [k, next[k as keyof typeof next]])));
        return next;
      });

      admin.post('/maintenance/purge', async (request) => {
        const removed = store.purge();
        audit(request, `Retention applied: ${removed.reports} reports and ${removed.events} log entries removed`);
        return removed;
      });

      admin.get('/export.zip', async (request, reply) => {
        const archive = buildZip(collectProjectFiles(process.cwd(), 'web-soh'));
        audit(request, 'Exported web-soh source ZIP');
        return reply
          .header('Content-Type', 'application/zip')
          .header('Content-Disposition', 'attachment; filename="tescanner-web-soh-updated.zip"')
          .send(archive);
      });
    },
    { prefix: '/api/admin' },
  );
}
