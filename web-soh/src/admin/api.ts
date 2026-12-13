/** Admin API client (same-origin, HttpOnly admin cookie). */
import type { AccessCode } from '../server/store/codes';
import type { EventRecord } from '../server/store/events';
import type { ReportRecord } from '../server/store/reports';
import type { Settings } from '../server/store/settings';
import type { Stats } from '../server/store/stats';
import type { UserRecord } from '../server/store/users';
import type { VisitStats } from '../server/store/visits';

export type { AccessCode, EventRecord, ReportRecord, Settings, Stats };

export interface SystemInfo {
  version: string;
  node: string;
  startedAt: number;
  uptimeSeconds: number;
  memoryMb: number;
  heapMb: number;
  databaseBytes: number;
  accountsEnabled: boolean;
  adminIpRestricted: boolean;
  trustProxy: boolean;
}

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly body: Record<string, unknown> = {},
  ) {
    super(message);
  }
}

/** Fired when the admin session ends (expired, password changed elsewhere). */
export const SESSION_LOST = 'admin-session-lost';

async function call<T>(method: string, url: string, body?: unknown): Promise<T> {
  const response = await fetch(`/api/admin${url}`, {
    method,
    credentials: 'same-origin',
    headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (response.status === 204) return undefined as T;
  const data = (await response.json().catch(() => ({}))) as Record<string, unknown>;
  if (!response.ok) {
    if (response.status === 401 && url !== '/session') window.dispatchEvent(new Event(SESSION_LOST));
    const issues = Array.isArray(data.issues) ? ` (${(data.issues as string[]).join('; ')})` : '';
    throw new ApiError(response.status, `${String(data.error ?? `HTTP ${response.status}`)}${issues}`, data);
  }
  return data as T;
}

const query = (params: Record<string, string | number | undefined>) => {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) if (value !== undefined && value !== '') search.set(key, String(value));
  const text = search.toString();
  return text ? `?${text}` : '';
};

/** An account as the admin area sees it: the record plus how much it is used. */
export interface AdminUser extends UserRecord {
  reports: number;
  lastReportAt: number | null;
}

export const adminApi = {
  session: () => call<{ configured: boolean; authenticated: boolean }>('GET', '/session'),
  setup: (password: string) => call<{ authenticated: boolean }>('POST', '/setup', { password }),
  login: (password: string) => call<{ authenticated: boolean }>('POST', '/session', { password }),
  logout: () => call<void>('DELETE', '/session'),
  changePassword: (current: string, next: string) => call<{ ok: true }>('POST', '/password', { current, next }),

  stats: (days: number) =>
    call<Stats & { activeCodes: number; visits: VisitStats; users: { total: number; created: number; blocked: number }; accountsEnabled: boolean }>(
      'GET',
      `/stats${query({ days })}`,
    ),

  users: (params: { q?: string; limit?: number; offset?: number }) => call<{ items: AdminUser[]; total: number }>('GET', `/users${query(params)}`),
  setUserBlocked: (id: number, blocked: boolean) => call<AdminUser>('PATCH', `/users/${id}`, { blocked }),
  deleteUser: (id: number) => call<void>('DELETE', `/users/${id}`),
  resetLink: (id: number) => call<{ url: string; expiresInMinutes: number }>('POST', `/users/${id}/reset-link`),
  system: () => call<SystemInfo>('GET', '/system'),

  codes: () => call<{ items: AccessCode[] }>('GET', '/codes'),
  createCode: (input: { label: string; expiresAt?: number | null; maxUses?: number | null }) =>
    call<{ code: string; record: AccessCode }>('POST', '/codes', input),
  updateCode: (id: number, patch: { label?: string; expiresAt?: number | null; maxUses?: number | null; revoked?: boolean }) =>
    call<AccessCode>('PATCH', `/codes/${id}`, patch),
  deleteCode: (id: number) => call<void>('DELETE', `/codes/${id}`),
  signOutAllClients: () => call<{ ok: true }>('POST', '/sessions/revoke'),

  reports: (params: { q?: string; verdict?: string; limit?: number; offset?: number }) =>
    call<{ items: ReportRecord[]; total: number }>('GET', `/reports${query(params)}`),
  reportsCsvUrl: (params: { q?: string; verdict?: string }) => `/api/admin/reports.csv${query(params)}`,
  reportPdfUrl: (id: string) => `/api/admin/reports/${encodeURIComponent(id)}/pdf`,
  deleteReport: (id: string) => call<void>('DELETE', `/reports/${encodeURIComponent(id)}`),

  events: (params: { level?: string; type?: string; q?: string; before?: number; limit?: number }) =>
    call<{ items: EventRecord[] }>('GET', `/events${query(params)}`),

  settings: () => call<Settings>('GET', '/settings'),
  saveSettings: (patch: Partial<Settings>) => call<Settings>('PUT', '/settings', patch),
  purge: () => call<{ reports: number; events: number }>('POST', '/maintenance/purge'),
  exportZipUrl: () => '/api/admin/export.zip',
};
