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
});

export type Config = Omit<z.infer<typeof EnvSchema>, 'DATA_DIR'> & {
  DATA_DIR: string;
  accessCodes: string[];
  adminAllowIps: string[];
  tls?: { cert: Buffer; key: Buffer };
  secureCookies: boolean;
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

  return {
    ...parsed,
    DATA_DIR: parsed.DATA_DIR ?? (parsed.NODE_ENV === 'test' ? ':memory:' : 'data'),
    // Development without a secret: a random one (sessions end on restart).
    SESSION_SECRET: parsed.SESSION_SECRET || randomBytes(48).toString('base64url'),
    accessCodes,
    adminAllowIps: parsed.ADMIN_ALLOW_IPS.split(',').map((ip) => ip.trim()).filter(Boolean),
    tls,
    // Secure cookies whenever the browser reaches us over HTTPS (directly or via a proxy).
    secureCookies: Boolean(tls) || parsed.TRUST_PROXY === 'true' || production,
    defaults: {
      companyName: parsed.COMPANY_NAME.trim(),
      requireCode: production || accessCodes.length > 0,
      reportStorage: 'summary',
      retentionDays: 365,
      maintenance: false,
      maintenanceMessage: '',
      sessionTtlHours: parsed.SESSION_TTL_HOURS,
    },
  };
}
