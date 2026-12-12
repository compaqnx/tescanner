/** What route modules share: configuration, persistent state and session helpers. */
import type { FastifyReply, FastifyRequest } from 'fastify';
import { adminAccount, clientEpoch } from './admin/account.js';
import { ADMIN_COOKIE, issueToken, readToken, SESSION_COOKIE } from './auth.js';
import type { Config } from './config.js';
import type { AccessCode } from './store/codes.js';
import type { EventInput } from './store/events.js';
import type { Store } from './store/index.js';

export interface ClientSession {
  code: AccessCode | null;
}

export interface Context {
  config: Config;
  store: Store;
  /** The signed-in client (null = not allowed). In open mode everyone is allowed. */
  clientSession(request: FastifyRequest): ClientSession | null;
  startClientSession(reply: FastifyReply, code: AccessCode | null): void;
  isAdmin(request: FastifyRequest): boolean;
  startAdminSession(reply: FastifyReply): void;
  cookieOptions(maxAgeSeconds: number): { httpOnly: true; sameSite: 'strict'; secure: boolean; path: '/'; maxAge: number };
  log(request: FastifyRequest | null, event: EventInput): void;
}

export function createContext(config: Config, store: Store): Context {
  const secret = config.SESSION_SECRET;
  const cookieOptions = (maxAge: number) => ({ httpOnly: true as const, sameSite: 'strict' as const, secure: config.secureCookies, path: '/' as const, maxAge });

  const context: Context = {
    config,
    store,
    cookieOptions,

    clientSession(request) {
      const payload = readToken(secret, 'client', request.cookies[SESSION_COOKIE]);
      const settings = store.settings.get();
      if (!settings.requireCode) {
        const code = payload?.cid ? store.codes.allowsSession(payload.cid) : null;
        return { code };
      }
      if (!payload || typeof payload.cid !== 'number') return null;
      if ((payload.ep ?? 0) !== clientEpoch.get(store)) return null;
      const code = store.codes.allowsSession(payload.cid);
      return code ? { code } : null;
    },

    startClientSession(reply, code) {
      const ttl = Math.round(store.settings.get().sessionTtlHours * 3600);
      const token = issueToken(secret, 'client', { cid: code?.id ?? null, ep: clientEpoch.get(store) }, ttl);
      reply.setCookie(SESSION_COOKIE, token, cookieOptions(ttl));
    },

    isAdmin(request) {
      const payload = readToken(secret, 'admin', request.cookies[ADMIN_COOKIE]);
      return Boolean(payload && adminAccount.isConfigured(store) && payload.pv === adminAccount.version(store));
    },

    startAdminSession(reply) {
      const ttl = Math.round(config.ADMIN_SESSION_HOURS * 3600);
      reply.setCookie(ADMIN_COOKIE, issueToken(secret, 'admin', { pv: adminAccount.version(store) }, ttl), cookieOptions(ttl));
    },

    log(request, event) {
      try {
        store.events.add({ ip: request?.ip ?? null, ...event });
      } catch (error) {
        request?.log.error({ err: error }, 'event log write failed');
      }
    },
  };
  return context;
}
