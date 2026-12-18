/** What route modules share: configuration, persistent state and session helpers. */
import type { FastifyReply, FastifyRequest } from 'fastify';
import { adminAccount, clientEpoch } from './admin/account.js';
import { ADMIN_COOKIE, issueToken, readToken, SESSION_COOKIE, USER_COOKIE } from './auth.js';
import type { Tier } from '../shared/tiers.js';
import { createReportAiAnalyzer, type ReportAiAnalyzer } from './ai/reportAnalysis.js';
import type { Config } from './config.js';
import type { AccessCode } from './store/codes.js';
import type { EventInput } from './store/events.js';
import type { Store } from './store/index.js';
import type { UserRecord } from './store/users.js';
import { visitorDay, visitorKey, type VisitorKind } from './store/visits.js';
import {
  deviceFromUserAgent,
  extractPublicIp,
  getCachedIpLocation,
  locationFromHeaders,
  lookupPublicIpLocation,
  mergeLocations,
} from './utils/geo.js';
import { classifyTraffic, classifyTrafficSource } from './utils/traffic.js';

export interface ClientSession {
  code: AccessCode | null;
}

/** Who is making this request, and therefore what they may do. */
export interface Caller {
  tier: Tier;
  user: UserRecord | null;
  code: AccessCode | null;
}

export type CookieSameSite = 'strict' | 'lax' | 'none';

export interface VisitAction {
  scan?: boolean;
  report?: boolean;
  durationDeltaMs?: number;
  pageView?: boolean;
  tz?: string;
  ref?: string;
  utmSource?: string;
  utmMedium?: string;
  hasGclid?: boolean;
  hasFbclid?: boolean;
  hasMsclkid?: boolean;
  /** The page reported navigator.webdriver: a real browser driven by automation. */
  automated?: boolean;
}

export interface Context {
  config: Config;
  store: Store;
  /** The signed-in client (null = not allowed). In open mode everyone is allowed. */
  clientSession(request: FastifyRequest): ClientSession | null;
  startClientSession(reply: FastifyReply, code: AccessCode | null): void;
  isAdmin(request: FastifyRequest): boolean;
  startAdminSession(reply: FastifyReply): void;
  /** The signed-in account, or null. Blocked accounts count as signed out. */
  userSession(request: FastifyRequest): UserRecord | null;
  startUserSession(reply: FastifyReply, user: UserRecord): void;
  endUserSession(reply: FastifyReply): void;
  /** Account first, then access code, then visitor. */
  caller(request: FastifyRequest): Caller;
  cookieOptions(maxAgeSeconds: number, sameSite?: CookieSameSite): { httpOnly: true; sameSite: CookieSameSite; secure: boolean; path: '/'; maxAge: number };
  /** Counts the visitor behind this request (no cookie, no stored IP). */
  countVisit(request: FastifyRequest, kind: VisitorKind, action?: VisitAction): void;
  log(request: FastifyRequest | null, event: EventInput): void;
  /** An absolute link to a page of this service: PUBLIC_URL, else the address the request came to. */
  publicLink(request: FastifyRequest | null, path: string): string;
  /** Token-optimized EV battery AI report analyzer. */
  aiAnalyzer: ReportAiAnalyzer;
}

export function createContext(config: Config, store: Store, options: { aiAnalyzer?: ReportAiAnalyzer } = {}): Context {
  const aiAnalyzer = options.aiAnalyzer ?? createReportAiAnalyzer();
  const secret = config.SESSION_SECRET;
  const cookieOptions = (maxAge: number, sameSite: CookieSameSite = 'strict') => ({
    httpOnly: true as const,
    sameSite,
    secure: config.secureCookies,
    path: '/' as const,
    maxAge,
  });

  const context: Context = {
    config,
    store,
    aiAnalyzer,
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

    userSession(request) {
      if (!config.accountsEnabled) return null;
      const payload = readToken(secret, 'user', request.cookies[USER_COOKIE]);
      if (!payload || typeof payload.uid !== 'number') return null;
      const user = store.users.byId(payload.uid);
      // A password change, "sign out everywhere" or a block raises the epoch.
      if (!user || user.blockedAt !== null || user.tokenEpoch !== payload.ue) return null;
      return user;
    },

    startUserSession(reply, user) {
      const ttl = Math.round(config.USER_SESSION_DAYS * 86_400);
      const token = issueToken(secret, 'user', { uid: user.id, ue: user.tokenEpoch }, ttl);
      // Lax, not Strict: the browser must send it when coming back from the
      // Google / Apple sign-in page, which is a cross-site navigation.
      reply.setCookie(USER_COOKIE, token, cookieOptions(ttl, 'lax'));
    },

    endUserSession(reply) {
      reply.clearCookie(USER_COOKIE, { path: '/' });
    },

    caller(request) {
      const user = context.userSession(request);
      if (user) return { tier: 'user', user, code: null };
      const client = context.clientSession(request);
      if (client?.code) return { tier: 'code', user: null, code: client.code };
      // With accounts switched off there is no way to register, so an open
      // service stays fully open; otherwise this is a visitor.
      if (client && !config.accountsEnabled) return { tier: 'code', user: null, code: null };
      return { tier: 'visitor', user: null, code: null };
    },

    countVisit(request, kind, action) {
      try {
        const ua = String(request.headers['user-agent'] ?? '');
        const day = visitorDay();
        const key = visitorKey(secret, day, request.ip, ua);
        const uaTraffic = classifyTraffic(ua);
        // Headless / automated browsers often send a normal Chrome user agent,
        // but navigator.webdriver (reported by the page) still gives them away.
        const traffic =
          action?.automated && !uaTraffic.isBot
            ? { isBot: true, botKind: 'headless' as const, botLabel: 'Automated browser' }
            : uaTraffic;
        const sourceInfo = classifyTrafficSource({
          referrer: action?.ref ?? (typeof request.headers.referer === 'string' ? request.headers.referer : null),
          utmSource: action?.utmSource,
          utmMedium: action?.utmMedium,
          hasGclid: action?.hasGclid,
          hasFbclid: action?.hasFbclid,
          hasMsclkid: action?.hasMsclkid,
          isBot: traffic.isBot,
          botLabel: traffic.botLabel,
          siteHost: typeof request.headers.host === 'string' ? request.headers.host : null,
        });
        const headerLoc = locationFromHeaders(request.headers, action?.tz);
        const device = deviceFromUserAgent(ua);
        const publicIp = !traffic.isBot && !headerLoc.city && config.NODE_ENV !== 'test' ? extractPublicIp(request.ip) : null;
        const cached = publicIp ? getCachedIpLocation(publicIp) : undefined;
        const loc = mergeLocations(headerLoc, cached ?? null);

        store.visits.record(key, kind, {
          scan: action?.scan,
          report: action?.report,
          durationDeltaMs: action?.durationDeltaMs,
          pageView: action?.pageView,
          country: loc.country,
          region: loc.region,
          city: loc.city,
          lat: loc.lat,
          lon: loc.lon,
          device,
          isBot: traffic.isBot,
          botKind: traffic.botKind,
          botLabel: traffic.botLabel,
          source: sourceInfo.source,
          sourceCategory: sourceInfo.category,
        });

        if (publicIp && cached === undefined) {
          void lookupPublicIpLocation(publicIp)
            .then((geo) => {
              if (geo && (geo.city || geo.country || geo.lat !== null)) {
                store.visits.enrichLocation(day, key, geo);
              }
            })
            .catch(() => undefined);
        }
      } catch (error) {
        request.log.error({ err: error }, 'visit count failed');
      }
    },

    publicLink(request, path) {
      const base = config.publicUrl || (request ? `${request.protocol}://${request.host}` : '');
      return `${base}${path}`;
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
