/**
 * Server configuration from environment variables (validated at startup:
 * a misconfigured security setting stops the server instead of running open).
 */
import { readFileSync } from 'node:fs';
import { z } from 'zod';

const EnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  HOST: z.string().default('127.0.0.1'),
  PORT: z.coerce.number().int().min(1).max(65535).default(8787),
  /** Comma-separated access codes. Empty = open mode (no login). */
  ACCESS_CODES: z.string().default(''),
  /** HMAC key for session cookies. Required when ACCESS_CODES is set. */
  SESSION_SECRET: z.string().default(''),
  SESSION_TTL_HOURS: z.coerce.number().min(0.25).max(24 * 30).default(8),
  /** Paths to a TLS certificate and key: serve HTTPS directly. */
  TLS_CERT_FILE: z.string().optional(),
  TLS_KEY_FILE: z.string().optional(),
  /** Set when running behind a reverse proxy that terminates TLS. */
  TRUST_PROXY: z.enum(['true', 'false']).default('false'),
  /** Max PDF reports per client IP per minute. */
  REPORT_RATE_LIMIT: z.coerce.number().int().min(1).max(1000).default(10),
  /** Name printed in the PDF header (your workshop / company). */
  COMPANY_NAME: z.string().max(80).default(''),
});

export type Config = z.infer<typeof EnvSchema> & {
  authRequired: boolean;
  accessCodes: string[];
  tls?: { cert: Buffer; key: Buffer };
  secureCookies: boolean;
};

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const parsed = EnvSchema.parse(env);
  const accessCodes = parsed.ACCESS_CODES.split(',')
    .map((code) => code.trim())
    .filter(Boolean);
  const authRequired = accessCodes.length > 0;

  if (authRequired && parsed.SESSION_SECRET.length < 32) {
    throw new Error('SESSION_SECRET must be at least 32 characters when ACCESS_CODES is set.');
  }
  if (accessCodes.some((code) => code.length < 8)) {
    throw new Error('Each access code must be at least 8 characters.');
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
    authRequired,
    accessCodes,
    tls,
    // Secure cookies whenever the browser reaches us over HTTPS (directly or via a proxy).
    secureCookies: Boolean(tls) || parsed.TRUST_PROXY === 'true' || parsed.NODE_ENV === 'production',
  };
}
