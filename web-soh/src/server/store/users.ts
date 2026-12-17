/**
 * Personal accounts: car owners who keep a history of their scans and share a
 * battery passport. Workshops keep using access codes (store/codes.ts); the
 * two live side by side and never mix.
 *
 * Passwords are hashed with scrypt (auth.ts). Sign-in links (verification,
 * password reset) are random strings of which only a SHA-256 hash is stored,
 * so the database never holds anything that can be used to sign in.
 */
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import type { Db } from './db.js';

export const PROVIDERS = ['google', 'apple'] as const;
export type Provider = (typeof PROVIDERS)[number];
export type TokenKind = 'verify' | 'reset';

export interface UserRecord {
  id: number;
  email: string;
  emailVerified: boolean;
  /** Whether a password is set (an account created with Google or Apple has none). */
  hasPassword: boolean;
  name: string | null;
  avatarUrl: string | null;
  locale: string | null;
  createdAt: number;
  lastSeenAt: number | null;
  tokenEpoch: number;
  blockedAt: number | null;
  providers: Provider[];
}

export interface UserQuery {
  q?: string;
  limit?: number;
  offset?: number;
}

/** Lower case and trimmed: what the user types must always find the account. */
export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

/** Deliberately simple: the real check is that the verification mail arrives. */
export function isEmailFormat(email: string): boolean {
  return /^[^\s@]{1,64}@[^\s@.]+(\.[^\s@.]+)+$/.test(email) && email.length <= 180;
}

const hashToken = (token: string) => createHash('sha256').update(token).digest('base64url');

function fromRow(row: Record<string, unknown>): UserRecord {
  return {
    id: Number(row.id),
    email: String(row.email),
    emailVerified: Boolean(row.email_verified),
    hasPassword: Boolean(row.password_hash),
    name: (row.name as string | null) ?? null,
    avatarUrl: (row.avatar_url as string | null) ?? null,
    locale: (row.locale as string | null) ?? null,
    createdAt: Number(row.created_at),
    lastSeenAt: row.last_seen_at === null ? null : Number(row.last_seen_at),
    tokenEpoch: Number(row.token_epoch),
    blockedAt: row.blocked_at === null ? null : Number(row.blocked_at),
    providers: String(row.providers ?? '')
      .split(',')
      .filter((p): p is Provider => (PROVIDERS as readonly string[]).includes(p)),
  };
}

const COLUMNS = `u.id, u.email, u.email_verified, u.password_hash, u.name, u.avatar_url, u.locale, u.created_at, u.last_seen_at, u.token_epoch, u.blocked_at,
  (SELECT GROUP_CONCAT(provider) FROM user_identities i WHERE i.user_id = u.id) AS providers`;

export class UserStore {
  constructor(private readonly db: Db) {}

  byId(id: number): UserRecord | null {
    const row = this.db.prepare(`SELECT ${COLUMNS} FROM users u WHERE u.id = ?`).get(id) as Record<string, unknown> | undefined;
    return row ? fromRow(row) : null;
  }

  byEmail(email: string): UserRecord | null {
    const row = this.db.prepare(`SELECT ${COLUMNS} FROM users u WHERE u.email = ?`).get(normalizeEmail(email)) as Record<string, unknown> | undefined;
    return row ? fromRow(row) : null;
  }

  /** The stored password hash, for verification only. */
  passwordHash(id: number): string | null {
    const row = this.db.prepare('SELECT password_hash FROM users WHERE id = ?').get(id) as { password_hash: string | null } | undefined;
    return row?.password_hash ?? null;
  }

  create(
    input: { email: string; passwordHash?: string | null; name?: string | null; avatarUrl?: string | null; locale?: string | null; emailVerified?: boolean },
    now = Date.now(),
  ): UserRecord {
    const email = normalizeEmail(input.email);
    this.db
      .prepare('INSERT INTO users (email, email_verified, password_hash, name, avatar_url, locale, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(
        email,
        input.emailVerified ? 1 : 0,
        input.passwordHash ?? null,
        input.name?.slice(0, 80) ?? null,
        input.avatarUrl ?? null,
        input.locale ?? null,
        now,
      );
    return this.byEmail(email)!;
  }

  /** Profile fields only; e-mail and password have their own paths. */
  updateProfile(id: number, patch: { name?: string | null; locale?: string | null; avatarUrl?: string | null }): UserRecord | null {
    if (patch.name !== undefined) this.db.prepare('UPDATE users SET name = ? WHERE id = ?').run(patch.name?.slice(0, 80) ?? null, id);
    if (patch.locale !== undefined) this.db.prepare('UPDATE users SET locale = ? WHERE id = ?').run(patch.locale, id);
    if (patch.avatarUrl !== undefined) this.db.prepare('UPDATE users SET avatar_url = ? WHERE id = ?').run(patch.avatarUrl ?? null, id);
    return this.byId(id);
  }

  /** A new password ends every other session of this account. */
  setPassword(id: number, passwordHash: string): void {
    this.db.prepare('UPDATE users SET password_hash = ?, token_epoch = token_epoch + 1 WHERE id = ?').run(passwordHash, id);
  }

  signOutEverywhere(id: number): void {
    this.db.prepare('UPDATE users SET token_epoch = token_epoch + 1 WHERE id = ?').run(id);
  }

  markVerified(id: number): void {
    this.db.prepare('UPDATE users SET email_verified = 1 WHERE id = ?').run(id);
  }

  touch(id: number, now = Date.now()): void {
    this.db.prepare('UPDATE users SET last_seen_at = ? WHERE id = ?').run(now, id);
  }

  setBlocked(id: number, blocked: boolean, now = Date.now()): UserRecord | null {
    this.db.prepare('UPDATE users SET blocked_at = ?, token_epoch = token_epoch + 1 WHERE id = ?').run(blocked ? now : null, id);
    return this.byId(id);
  }

  /** Removes the account and everything attached to it; scans are kept, unlinked. */
  delete(id: number): boolean {
    return Number(this.db.prepare('DELETE FROM users WHERE id = ?').run(id).changes) > 0;
  }

  list(query: UserQuery = {}): { items: UserRecord[]; total: number } {
    const params: Array<string | number> = [];
    let clause = '';
    if (query.q) {
      clause = 'WHERE (u.email LIKE ? OR u.name LIKE ?)';
      params.push(`%${query.q}%`, `%${query.q}%`);
    }
    const total = Number((this.db.prepare(`SELECT COUNT(*) AS n FROM users u ${clause}`).get(...params) as { n: number }).n);
    const limit = Math.min(Math.max(query.limit ?? 50, 1), 500);
    const offset = Math.max(query.offset ?? 0, 0);
    const items = this.db
      .prepare(`SELECT ${COLUMNS} FROM users u ${clause} ORDER BY u.created_at DESC LIMIT ${limit} OFFSET ${offset}`)
      .all(...params)
      .map(fromRow);
    return { items, total };
  }

  /** For the admin dashboard: how many accounts there are, and how many are new. */
  counts(since: number): { total: number; created: number; blocked: number } {
    const row = this.db
      .prepare('SELECT COUNT(*) AS total, SUM(created_at >= ?) AS created, SUM(blocked_at IS NOT NULL) AS blocked FROM users')
      .get(since) as { total: number; created: number | null; blocked: number | null };
    return { total: Number(row.total), created: Number(row.created ?? 0), blocked: Number(row.blocked ?? 0) };
  }

  /** How many scans this account has, and when the last one was. */
  activity(id: number): { reports: number; lastReportAt: number | null } {
    const row = this.db.prepare('SELECT COUNT(*) AS n, MAX(ts) AS last FROM reports WHERE user_id = ?').get(id) as { n: number; last: number | null };
    return { reports: Number(row.n), lastReportAt: row.last === null ? null : Number(row.last) };
  }

  // ---------------------------------------------------------- identities

  byIdentity(provider: Provider, subject: string): UserRecord | null {
    const row = this.db
      .prepare(`SELECT ${COLUMNS} FROM users u JOIN user_identities i ON i.user_id = u.id WHERE i.provider = ? AND i.subject = ?`)
      .get(provider, subject) as Record<string, unknown> | undefined;
    return row ? fromRow(row) : null;
  }

  linkIdentity(userId: number, provider: Provider, subject: string, email: string | null, now = Date.now()): void {
    this.db
      .prepare('INSERT INTO user_identities (user_id, provider, subject, email, created_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT (provider, subject) DO NOTHING')
      .run(userId, provider, subject, email, now);
  }

  /** Refuses to remove the last way of signing in. */
  unlinkIdentity(userId: number, provider: Provider): boolean {
    const user = this.byId(userId);
    if (!user) return false;
    if (!user.hasPassword && user.providers.length <= 1) return false;
    return Number(this.db.prepare('DELETE FROM user_identities WHERE user_id = ? AND provider = ?').run(userId, provider).changes) > 0;
  }

  // -------------------------------------------------------------- tokens

  /** Returns the link token; only its hash is stored. */
  issueToken(userId: number, kind: TokenKind, ttlMs: number, now = Date.now()): string {
    const token = randomBytes(32).toString('base64url');
    // One live link per kind: asking again replaces the previous one.
    this.db.prepare('DELETE FROM user_tokens WHERE user_id = ? AND kind = ?').run(userId, kind);
    this.db
      .prepare('INSERT INTO user_tokens (user_id, kind, token_hash, created_at, expires_at) VALUES (?, ?, ?, ?, ?)')
      .run(userId, kind, hashToken(token), now, now + ttlMs);
    return token;
  }

  /** Uses up a link token and returns its account, or null when it is not valid. */
  consumeToken(token: string, kind: TokenKind, now = Date.now()): UserRecord | null {
    if (!token || token.length > 200) return null;
    const row = this.db
      .prepare('SELECT id, user_id, token_hash, expires_at, used_at FROM user_tokens WHERE kind = ? AND used_at IS NULL AND expires_at > ?')
      .all(kind, now)
      .find((candidate) => {
        const stored = Buffer.from(String((candidate as { token_hash: string }).token_hash));
        const given = Buffer.from(hashToken(token));
        return stored.length === given.length && timingSafeEqual(stored, given);
      }) as { id: number; user_id: number } | undefined;
    if (!row) return null;
    this.db.prepare('UPDATE user_tokens SET used_at = ? WHERE id = ?').run(now, row.id);
    return this.byId(Number(row.user_id));
  }

  purgeTokens(now = Date.now()): number {
    return Number(this.db.prepare('DELETE FROM user_tokens WHERE expires_at < ?').run(now).changes);
  }
}
