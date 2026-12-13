/**
 * Signed, stateless session tokens and admin password hashing.
 *
 * Token: base64url(JSON payload) "." base64url(HMAC-SHA256(scope + "." + payload))
 * The scope ("client" / "user" / "admin") is part of the signature, so a
 * client token can never be replayed as a user or admin token. Cookies are HttpOnly,
 * SameSite=Strict and Secure over HTTPS.
 */
import { createHmac, randomBytes, scrypt as scryptCallback, timingSafeEqual, type ScryptOptions } from 'node:crypto';

export const SESSION_COOKIE = 'soh_session';
export const ADMIN_COOKIE = 'soh_admin';
export const USER_COOKIE = 'soh_user';
/** Short-lived cookie holding the state of a Google / Apple sign-in in progress. */
export const OAUTH_COOKIE = 'soh_oauth';

export type Scope = 'client' | 'user' | 'admin' | 'oauth';

export interface TokenPayload {
  exp: number;
  /** Client: access-code id (null in open mode). */
  cid?: number | null;
  /** Admin: password version; changing the password ends every admin session. */
  pv?: number;
  /** Client: sign-out-everyone epoch at issue time. */
  ep?: number;
  /** User: account id and that account's token epoch. */
  uid?: number;
  ue?: number;
  /** OAuth: provider, state, PKCE verifier, nonce and where to go afterwards. */
  pr?: string;
  st?: string;
  cv?: string;
  no?: string;
  rt?: string;
}

function sign(secret: string, scope: Scope, data: string): string {
  return createHmac('sha256', secret).update(`${scope}.${data}`).digest('base64url');
}

export function issueToken(secret: string, scope: Scope, payload: Omit<TokenPayload, 'exp'>, ttlSeconds: number, now = Date.now()): string {
  const body = Buffer.from(JSON.stringify({ ...payload, exp: now + ttlSeconds * 1000, n: randomBytes(9).toString('base64url') })).toString('base64url');
  return `${body}.${sign(secret, scope, body)}`;
}

export function readToken(secret: string, scope: Scope, token: string | undefined, now = Date.now()): TokenPayload | null {
  if (!token || token.length > 600) return null;
  const [body, signature, extra] = token.split('.');
  if (!body || !signature || extra !== undefined) return null;
  const expected = Buffer.from(sign(secret, scope, body));
  const given = Buffer.from(signature);
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return null;
  try {
    const payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as TokenPayload;
    return typeof payload.exp === 'number' && payload.exp > now ? payload : null;
  } catch {
    return null;
  }
}

// ------------------------------------------------------------- passwords

const scrypt = (password: string, salt: Buffer, keylen: number, options: ScryptOptions) =>
  new Promise<Buffer>((resolve, reject) =>
    scryptCallback(password, salt, keylen, options, (error, key) => (error ? reject(error) : resolve(key))),
  );

const SCRYPT = { N: 2 ** 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };

/** "scrypt$N$r$p$salt$hash" (base64url parts). */
export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const key = await scrypt(password.normalize('NFKC'), salt, 32, SCRYPT);
  return ['scrypt', SCRYPT.N, SCRYPT.r, SCRYPT.p, salt.toString('base64url'), key.toString('base64url')].join('$');
}

export async function verifyPassword(password: unknown, stored: string | null): Promise<boolean> {
  if (typeof password !== 'string' || password.length === 0 || password.length > 200 || !stored) return false;
  const [kind, n, r, p, salt, hash] = stored.split('$');
  if (kind !== 'scrypt' || !salt || !hash) return false;
  const expected = Buffer.from(hash, 'base64url');
  const key = await scrypt(password.normalize('NFKC'), Buffer.from(salt, 'base64url'), expected.length, {
    N: Number(n),
    r: Number(r),
    p: Number(p),
    maxmem: SCRYPT.maxmem,
  });
  return timingSafeEqual(key, expected);
}

/** A random, readable password for first-time setup. */
export function generatePassword(): string {
  return randomBytes(15).toString('base64url');
}

/** Admin password: one shared secret, so it is held to a higher length. */
export const PASSWORD_MIN_LENGTH = 12;
/** Personal accounts: long enough to resist guessing, short enough to be used. */
export const USER_PASSWORD_MIN_LENGTH = 10;
