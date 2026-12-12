/**
 * Optional access-code gate.
 *
 * A valid code is exchanged for a stateless session cookie:
 *   base64url(JSON{exp, nonce}) "." base64url(HMAC-SHA256)
 * HttpOnly, SameSite=Strict, Secure over HTTPS. Codes are compared in
 * constant time on their SHA-256 digests (no length leak).
 */
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import type { Config } from './config.js';

export const SESSION_COOKIE = 'soh_session';

const digest = (value: string) => createHash('sha256').update(value, 'utf8').digest();

export function isValidAccessCode(config: Config, candidate: unknown): boolean {
  if (typeof candidate !== 'string' || candidate.length === 0 || candidate.length > 200) return false;
  const given = digest(candidate.trim());
  // Check every code so timing does not reveal which one matched.
  let match = false;
  for (const code of config.accessCodes) {
    if (timingSafeEqual(given, digest(code))) match = true;
  }
  return match;
}

function sign(secret: string, data: string): string {
  return createHmac('sha256', secret).update(data).digest('base64url');
}

export function issueSession(config: Config, now = Date.now()): { token: string; maxAgeSeconds: number } {
  const maxAgeSeconds = Math.round(config.SESSION_TTL_HOURS * 3600);
  const body = Buffer.from(
    JSON.stringify({ exp: now + maxAgeSeconds * 1000, nonce: randomBytes(12).toString('base64url') }),
  ).toString('base64url');
  return { token: `${body}.${sign(config.SESSION_SECRET, body)}`, maxAgeSeconds };
}

export function verifySession(config: Config, token: string | undefined, now = Date.now()): boolean {
  if (!config.authRequired) return true;
  if (!token || token.length > 500) return false;
  const [body, signature] = token.split('.');
  if (!body || !signature) return false;
  const expected = Buffer.from(sign(config.SESSION_SECRET, body));
  const given = Buffer.from(signature);
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return false;
  try {
    const { exp } = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as { exp?: unknown };
    return typeof exp === 'number' && exp > now;
  } catch {
    return false;
  }
}
