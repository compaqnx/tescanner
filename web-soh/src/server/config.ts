/**
 * Server configuration from environment variables (validated at startup:
 * a misconfigured security setting stops the server instead of running open).
 * Everything an administrator may want to change at runtime lives in the
 * database settings instead (see store/settings.ts); the variables here only
 * provide their first values.
 */
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { z } from 'zod';
import { DEFAULT_BRAND_COLOR, DEFAULT_SITE_NAME } from '../shared/branding.js';
import type { Settings } from './store/settings.js';

const EnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  HOST: z.string().default('127.0.0.1'),
  PORT: z.coerce.number().int().min(1).max(65535).default(8787),
  /** Where the SQLite database lives (":memory:" for a throwaway one; the default in tests). */
  DATA_DIR: z.string().optional(),
  /** Initial access codes, imported once into the database. */
  ACCESS_CODES: z.string().default(''),
  /** HMAC key for session cookies. Required in production and when ACCESS_CODES is set. */
  SESSION_SECRET: z.string().default(''),
  SESSION_TTL_HOURS: z.coerce.number().min(0.25).max(24 * 30).default(8),
  /** Admin sessions last this long. */
  ADMIN_SESSION_HOURS: z.coerce.number().min(0.25).max(72).default(12),
  /** Sets the admin password at startup if none is set yet (first-time setup). */
  ADMIN_PASSWORD: z.string().default(''),
  /** Optional comma-separated client IPs allowed to use the admin API (empty = any). */
  ADMIN_ALLOW_IPS: z.string().default(''),
  /** Paths to a TLS certificate and key: serve HTTPS directly. */
  TLS_CERT_FILE: z.string().optional(),
  TLS_KEY_FILE: z.string().optional(),
  /** Set when running behind a reverse proxy that terminates TLS. */
  TRUST_PROXY: z.enum(['true', 'false']).default('false'),
  /** Max PDF reports per client IP per minute. */
  REPORT_RATE_LIMIT: z.coerce.number().int().min(1).max(1000).default(10),
  /** Initial company name (printed in the PDF header and the app header). */
  COMPANY_NAME: z.string().max(80).default(''),
  /** Public address of this service, e.g. https://soh.example.com. Needed for
   *  sign-in links in e-mails and for the Google / Apple redirect URL. */
  PUBLIC_URL: z.string().default(''),
  /** Personal accounts: sign-up and sign-in. Off leaves only access codes. */
  ACCOUNTS: z.enum(['true', 'false']).default('true'),
  USER_SESSION_DAYS: z.coerce.number().min(1).max(400).default(30),
  /** Google sign-in (OAuth client of type "Web application"). */
  GOOGLE_CLIENT_ID: z.string().default(''),
  GOOGLE_CLIENT_SECRET: z.string().default(''),
  /** Sign in with Apple: service id, team id, key id and the .p8 key. */
  APPLE_CLIENT_ID: z.string().default(''),
  APPLE_TEAM_ID: z.string().default(''),
  APPLE_KEY_ID: z.string().default(''),
  APPLE_PRIVATE_KEY: z.string().default(''),
  APPLE_PRIVATE_KEY_FILE: z.string().default(''),
  /** Outgoing e-mail (verification and password reset). Empty = no e-mail. */
  SMTP_HOST: z.string().default(''),
  SMTP_PORT: z.coerce.number().int().min(1).max(65535).default(587),
  SMTP_USER: z.string().default(''),
  SMTP_PASSWORD: z.string().default(''),
  /** Plain SMTP without TLS: only for a local test server. */
  SMTP_INSECURE: z.enum(['true', 'false']).default('false'),
  MAIL_FROM: z.string().default(''),
  /** Optional map API key (CARTO / Stadia / custom) to remove watermarks. */
  MAP_API_KEY: z.string().default(''),
  CARTO_API_KEY: z.string().default(''),
  /** Optional custom map XYZ tile URL template (e.g. https://.../{z}/{x}/{y}.png). */
  MAP_TILE_URL: z.string().default(''),
  /** Obfuscated URL path for the admin UI (default: /ops-7k9m2p outside tests). */
  ADMIN_PATH: z.string().default(''),
});

export type Config = Omit<z.infer<typeof EnvSchema>, 'DATA_DIR'> & {
  DATA_DIR: string;
  accessCodes: string[];
  adminAllowIps: string[];
  adminPath: string;
  adminApiPath: string;
  tls?: { cert: Buffer; key: Buffer };
  secureCookies: boolean;
  accountsEnabled: boolean;
  publicUrl: string;
  google: { clientId: string; clientSecret: string } | null;
  apple: { clientId: string; teamId: string; keyId: string; privateKey: string } | null;
  smtp: { host: string; port: number; user: string; password: string; insecure: boolean; from: string } | null;
  /** First values of the runtime settings. */
  defaults: Settings;
};

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const parsed = EnvSchema.parse(env);
  const accessCodes = parsed.ACCESS_CODES.split(',')
    .map((code) => code.trim())
    .filter(Boolean);
  const production = parsed.NODE_ENV === 'production';

  if (parsed.SESSION_SECRET && parsed.SESSION_SECRET.length < 32) {
    throw new Error('SESSION_SECRET must be at least 32 characters.');
  }
  if (!parsed.SESSION_SECRET && (production || accessCodes.length > 0)) {
    throw new Error('SESSION_SECRET (at least 32 characters) is required in production and when ACCESS_CODES is set.');
  }
  if (accessCodes.some((code) => code.replace(/[^A-Za-z0-9]/g, '').length < 8)) {
    throw new Error('Each access code must be at least 8 letters/digits.');
  }
  if (parsed.ADMIN_PASSWORD && parsed.ADMIN_PASSWORD.length < 12) {
    throw new Error('ADMIN_PASSWORD must be at least 12 characters.');
  }
  if ((parsed.TLS_CERT_FILE && !parsed.TLS_KEY_FILE) || (!parsed.TLS_CERT_FILE && parsed.TLS_KEY_FILE)) {
    throw new Error('Set both TLS_CERT_FILE and TLS_KEY_FILE, or neither.');
  }
  const tls =
    parsed.TLS_CERT_FILE && parsed.TLS_KEY_FILE
      ? { cert: readFileSync(parsed.TLS_CERT_FILE), key: readFileSync(parsed.TLS_KEY_FILE) }
      : undefined;

  const publicUrl = parsed.PUBLIC_URL.trim().replace(/\/+$/, '');
  if (publicUrl && !/^https?:\/\/[^\s/]+$/.test(publicUrl)) {
    throw new Error('PUBLIC_URL must be just the address, e.g. https://soh.example.com');
  }
  const google =
    parsed.GOOGLE_CLIENT_ID && parsed.GOOGLE_CLIENT_SECRET
      ? { clientId: parsed.GOOGLE_CLIENT_ID.trim(), clientSecret: parsed.GOOGLE_CLIENT_SECRET.trim() }
      : null;
  if (Boolean(parsed.GOOGLE_CLIENT_ID) !== Boolean(parsed.GOOGLE_CLIENT_SECRET)) {
    throw new Error('Set both GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET, or neither.');
  }
  const applePrivateKey = parsed.APPLE_PRIVATE_KEY_FILE
    ? readFileSync(parsed.APPLE_PRIVATE_KEY_FILE, 'utf8')
    : parsed.APPLE_PRIVATE_KEY.replace(/\\n/g, '\n');
  const appleParts = [parsed.APPLE_CLIENT_ID, parsed.APPLE_TEAM_ID, parsed.APPLE_KEY_ID, applePrivateKey].map((part) => part.trim());
  if (appleParts.some(Boolean) && !appleParts.every(Boolean)) {
    throw new Error('Sign in with Apple needs APPLE_CLIENT_ID, APPLE_TEAM_ID, APPLE_KEY_ID and APPLE_PRIVATE_KEY (or _FILE) together.');
  }
  const apple = appleParts.every(Boolean)
    ? { clientId: appleParts[0]!, teamId: appleParts[1]!, keyId: appleParts[2]!, privateKey: appleParts[3]! }
    : null;
  if ((google || apple) && !publicUrl) {
    throw new Error('PUBLIC_URL is required for Google / Apple sign-in (it builds the redirect URL).');
  }
  const smtp = parsed.SMTP_HOST
    ? {
        host: parsed.SMTP_HOST.trim(),
        port: parsed.SMTP_PORT,
        user: parsed.SMTP_USER,
        password: parsed.SMTP_PASSWORD,
        insecure: parsed.SMTP_INSECURE === 'true',
        from: (parsed.MAIL_FROM || parsed.SMTP_USER).trim(),
      }
    : null;
  if (smtp && !smtp.from) throw new Error('MAIL_FROM (or SMTP_USER) is required when SMTP_HOST is set.');

  const trimmedAdminPath = parsed.ADMIN_PATH.trim().replace(/^\/+|\/+$/g, '');
  const normalizedAdminPath = trimmedAdminPath ? `/${trimmedAdminPath}` : '';
  const defaultAdminPath = parsed.NODE_ENV === 'test' ? '/admin' : '/ops-7k9m2p';
  const adminPathCandidate = normalizedAdminPath || defaultAdminPath;
  const adminPathValid = /^\/[a-zA-Z0-9_@-]{4,64}$/.test(adminPathCandidate);
  if (!adminPathValid && production) {
    throw new Error('ADMIN_PATH must be a single path segment like /ops-7k9m2p (4-64 chars: letters, digits, _, @ or -).');
  }
  const adminPath = adminPathValid ? adminPathCandidate : defaultAdminPath;
  const reservedAdminPaths = new Set(['/api', '/shop', '/account', '/how-it-works', '/faq', '/gdpr', '/terms', '/assets', '/robots.txt', '/sitemap.xml', '/llms.txt', '/llms-full.txt']);
  if (reservedAdminPaths.has(adminPath.toLowerCase())) {
    throw new Error(`ADMIN_PATH "${adminPath}" conflicts with a public route.`);
  }
  const adminApiPath = adminPath === '/admin' ? '/api/admin' : `/api/_${adminPath.slice(1)}`;

  return {
    ...parsed,
    DATA_DIR: parsed.DATA_DIR ?? (parsed.NODE_ENV === 'test' ? ':memory:' : 'data'),
    // Development without a secret: a random one (sessions end on restart).
    SESSION_SECRET: parsed.SESSION_SECRET || randomBytes(48).toString('base64url'),
    accessCodes,
    adminAllowIps: parsed.ADMIN_ALLOW_IPS.split(',').map((ip) => ip.trim()).filter(Boolean),
    adminPath,
    adminApiPath,
    tls,
    // Secure cookies whenever the browser reaches us over HTTPS (directly or via a proxy).
    secureCookies: Boolean(tls) || parsed.TRUST_PROXY === 'true' || production,
    accountsEnabled: parsed.ACCOUNTS !== 'false',
    publicUrl,
    google,
    apple,
    smtp,
    defaults: {
      siteName: DEFAULT_SITE_NAME,
      brandColor: DEFAULT_BRAND_COLOR,
      logoDataUrl: '',
      companyName: parsed.COMPANY_NAME.trim(),
      requireCode: production || accessCodes.length > 0,
      reportStorage: 'summary',
      retentionDays: 365,
      maintenance: false,
      maintenanceMessage: '',
      sessionTtlHours: parsed.SESSION_TTL_HOURS,
      shopEnabled: true,
      scanCounterEnabled: true,
      scanCounterOffset: 0,
      mapApiKey: (parsed.MAP_API_KEY || parsed.CARTO_API_KEY || '').trim(),
      mapTileUrl: parsed.MAP_TILE_URL.trim(),
      fxMode: 'auto',
      fxManualEurToRon: 5.35,
      shopShippingFeeCents: 1200,
      shopFreeShippingMinCents: 15000,
      autoDetectVehicle: true,
      debugCanEnabled: false,
      manualEstimateEnabled: true,
      aiAnalysisEnabled: true,
    },
  };
}
