/** The single administrator account: a scrypt hash plus a version that ends old sessions. */
import { generatePassword, hashPassword, PASSWORD_MIN_LENGTH, verifyPassword } from '../auth.js';
import type { Store } from '../store/index.js';

const KEY = 'admin.password';

interface Stored {
  hash: string;
  version: number;
  changedAt: number;
}

function read(store: Store): Stored | null {
  const raw = store.settings.getValue(KEY);
  if (!raw) return null;
  try {
    return JSON.parse(raw) as Stored;
  } catch {
    return null;
  }
}

export const adminAccount = {
  isConfigured(store: Store): boolean {
    return read(store) !== null;
  },
  version(store: Store): number {
    return read(store)?.version ?? 0;
  },
  async verify(store: Store, password: unknown): Promise<boolean> {
    return verifyPassword(password, read(store)?.hash ?? null);
  },
  /** Sets a new password (generated when omitted) and ends all admin sessions. */
  async setPassword(store: Store, password?: string): Promise<string> {
    const next = password ?? generatePassword();
    if (next.length < PASSWORD_MIN_LENGTH) throw new Error(`The password must be at least ${PASSWORD_MIN_LENGTH} characters.`);
    const version = (read(store)?.version ?? 0) + 1;
    store.settings.setValue(KEY, JSON.stringify({ hash: await hashPassword(next), version, changedAt: Date.now() } satisfies Stored));
    return next;
  },
};

/** Bumping this number signs every client out (their tokens carry the old value). */
export const clientEpoch = {
  get(store: Store): number {
    return Number(store.settings.getValue('client.epoch') ?? 0);
  },
  bump(store: Store): number {
    const next = clientEpoch.get(store) + 1;
    store.settings.setValue('client.epoch', String(next));
    return next;
  },
};
