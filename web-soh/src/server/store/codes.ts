/**
 * Access codes for clients (workshops, inspectors, customers).
 *
 * Codes are random (60 bits), shown once when created and stored only as a
 * SHA-256 digest plus the last 4 characters as a hint. Input is normalised
 * (case, spaces and dashes ignored) so "abcd efgh-jkmn" matches ABCD-EFGH-JKMN.
 */
import { createHash, randomBytes } from 'node:crypto';
import type { Db } from './db.js';

const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // 32 symbols, no 0/O or 1/I

export type CodeStatus = 'active' | 'expired' | 'exhausted' | 'revoked';

export interface AccessCode {
  id: number;
  label: string;
  hint: string;
  source: 'admin' | 'env';
  createdAt: number;
  expiresAt: number | null;
  maxUses: number | null;
  uses: number;
  lastUsedAt: number | null;
  revokedAt: number | null;
  status: CodeStatus;
}

export interface CodeInput {
  label: string;
  expiresAt?: number | null;
  maxUses?: number | null;
}

export function normalizeCode(input: string): string {
  return input.toUpperCase().replace(/[^A-Z0-9]/g, '');
}

export function generateCode(): string {
  const bytes = randomBytes(12);
  const chars = Array.from(bytes, (b) => ALPHABET[b & 31]).join('');
  return `${chars.slice(0, 4)}-${chars.slice(4, 8)}-${chars.slice(8, 12)}`;
}

const hashCode = (code: string) => createHash('sha256').update(normalizeCode(code), 'utf8').digest('hex');

function statusOf(row: Omit<AccessCode, 'status'>, now: number): CodeStatus {
  if (row.revokedAt !== null) return 'revoked';
  if (row.expiresAt !== null && row.expiresAt <= now) return 'expired';
  if (row.maxUses !== null && row.uses >= row.maxUses) return 'exhausted';
  return 'active';
}

function fromRow(row: Record<string, unknown>, now = Date.now()): AccessCode {
  const base = {
    id: Number(row.id),
    label: String(row.label),
    hint: String(row.hint),
    source: row.source === 'env' ? ('env' as const) : ('admin' as const),
    createdAt: Number(row.created_at),
    expiresAt: row.expires_at === null ? null : Number(row.expires_at),
    maxUses: row.max_uses === null ? null : Number(row.max_uses),
    uses: Number(row.uses),
    lastUsedAt: row.last_used_at === null ? null : Number(row.last_used_at),
    revokedAt: row.revoked_at === null ? null : Number(row.revoked_at),
  };
  return { ...base, status: statusOf(base, now) };
}

export class CodeStore {
  constructor(private readonly db: Db) {}

  /** Imports codes from ACCESS_CODES once; a code revoked or deleted later stays that way. */
  seed(codes: string[], now = Date.now()): void {
    const seeded = this.db.prepare("SELECT value FROM settings WHERE key = 'codes.seeded'").get() as { value: string } | undefined;
    const done = new Set<string>(seeded ? (JSON.parse(seeded.value) as string[]) : []);
    for (const code of codes) {
      const hash = hashCode(code);
      if (done.has(hash)) continue;
      this.db
        .prepare('INSERT OR IGNORE INTO access_codes (label, code_hash, hint, source, created_at) VALUES (?, ?, ?, ?, ?)')
        .run('Initial code (.env)', hash, normalizeCode(code).slice(-4), 'env', now);
      done.add(hash);
    }
    this.db
      .prepare("INSERT INTO settings (key, value) VALUES ('codes.seeded', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value")
      .run(JSON.stringify([...done]));
  }

  create(input: CodeInput, now = Date.now()): { code: string; record: AccessCode } {
    const code = generateCode();
    const result = this.db
      .prepare('INSERT INTO access_codes (label, code_hash, hint, source, created_at, expires_at, max_uses) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(input.label, hashCode(code), normalizeCode(code).slice(-4), 'admin', now, input.expiresAt ?? null, input.maxUses ?? null);
    return { code, record: this.get(Number(result.lastInsertRowid))! };
  }

  get(id: number): AccessCode | null {
    const row = this.db.prepare('SELECT * FROM access_codes WHERE id = ?').get(id);
    return row ? fromRow(row) : null;
  }

  list(): AccessCode[] {
    const now = Date.now();
    return this.db
      .prepare('SELECT * FROM access_codes ORDER BY revoked_at IS NOT NULL, created_at DESC')
      .all()
      .map((row) => fromRow(row, now));
  }

  update(id: number, patch: { label?: string; expiresAt?: number | null; maxUses?: number | null; revoked?: boolean }): AccessCode | null {
    const current = this.get(id);
    if (!current) return null;
    this.db
      .prepare('UPDATE access_codes SET label = ?, expires_at = ?, max_uses = ?, revoked_at = ? WHERE id = ?')
      .run(
        patch.label ?? current.label,
        patch.expiresAt === undefined ? current.expiresAt : patch.expiresAt,
        patch.maxUses === undefined ? current.maxUses : patch.maxUses,
        patch.revoked === undefined ? current.revokedAt : patch.revoked ? (current.revokedAt ?? Date.now()) : null,
        id,
      );
    return this.get(id);
  }

  delete(id: number): boolean {
    return Number(this.db.prepare('DELETE FROM access_codes WHERE id = ?').run(id).changes) > 0;
  }

  /** Checks a code typed by a client; on success counts the use. */
  redeem(candidate: unknown, now = Date.now()): AccessCode | null {
    if (typeof candidate !== 'string' || candidate.length === 0 || candidate.length > 200) return null;
    const normalized = normalizeCode(candidate);
    if (normalized.length < 8) return null;
    const row = this.db.prepare('SELECT * FROM access_codes WHERE code_hash = ?').get(hashCode(normalized));
    if (!row) return null;
    const code = fromRow(row, now);
    if (code.status !== 'active') return null;
    this.db.prepare('UPDATE access_codes SET uses = uses + 1, last_used_at = ? WHERE id = ?').run(now, code.id);
    return { ...code, uses: code.uses + 1, lastUsedAt: now };
  }

  /** Whether a session issued for this code may continue (revocation/expiry/deletion end it). */
  allowsSession(id: number, now = Date.now()): AccessCode | null {
    const code = this.get(id);
    if (!code || code.revokedAt !== null) return null;
    if (code.expiresAt !== null && code.expiresAt <= now) return null;
    return code;
  }

  countActive(): number {
    return this.list().filter((code) => code.status === 'active').length;
  }
}
