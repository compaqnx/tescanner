/** Admin API client (same-origin, HttpOnly admin cookie). */
import type { AccessCode } from '../server/store/codes';
import type { SnapshotCounts, SnapshotKind, SnapshotSummary } from '../server/store/backup';
import type { CanDebugSessionDetail, CanDebugSessionSummary, CanDebugStats, CanDebugTraceEntry } from '../server/store/canDebug';
import type { EventRecord } from '../server/store/events';
import type { FeedbackCategory, FeedbackKind, FeedbackRecord, FeedbackStats, FeedbackStatus } from '../server/store/feedback';
import type { ReportRecord } from '../server/store/reports';
import type { Settings } from '../server/store/settings';
import type { Order, OrderStatus, Product, ProductCategory, ProductImageKey } from '../shared/shop';
import type { Stats } from '../server/store/stats';
import type { UserRecord } from '../server/store/users';
import type { TrafficFilter, VisitRow, VisitStats } from '../server/store/visits';
import type { ShopPricingContext } from '../server/utils/fx';

export type {
  AccessCode,
  CanDebugSessionDetail,
  CanDebugSessionSummary,
  CanDebugStats,
  CanDebugTraceEntry,
  EventRecord,
  FeedbackCategory,
  FeedbackKind,
  FeedbackRecord,
  FeedbackStats,
  FeedbackStatus,
  Order,
  OrderStatus,
  Product,
  ProductCategory,
  ProductImageKey,
  ReportRecord,
  Settings,
  ShopPricingContext,
  SnapshotCounts,
  SnapshotKind,
  SnapshotSummary,
  Stats,
  TrafficFilter,
};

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
  adminPath?: string;
  adminApiPath?: string;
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

export function adminApiBase(): string {
  if (typeof document !== 'undefined') {
    const meta = document.querySelector('meta[name="admin-api-base"]')?.getAttribute('content')?.trim();
    if (meta && meta.startsWith('/api/')) return meta.replace(/\/+$/, '');
  }
  return '/api/admin';
}

async function call<T>(method: string, url: string, body?: unknown): Promise<T> {
  const response = await fetch(`${adminApiBase()}${url}`, {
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

  stats: (days: number, traffic: TrafficFilter = 'all') =>
    call<
      Stats & {
        activeCodes: number;
        visits: VisitStats;
        feedback?: FeedbackStats;
        users: { total: number; created: number; blocked: number };
        accountsEnabled: boolean;
        mapApiKey?: string;
        mapTileUrl?: string;
      }
    >('GET', `/stats${query({ days, traffic })}`),

  visits: (params: { day?: string; days?: number; traffic?: TrafficFilter; limit?: number; offset?: number }) =>
    call<{ items: VisitRow[]; total: number }>('GET', `/visits${query(params)}`),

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
  reportsCsvUrl: (params: { q?: string; verdict?: string }) => `${adminApiBase()}/reports.csv${query(params)}`,
  reportPdfUrl: (id: string) => `${adminApiBase()}/reports/${encodeURIComponent(id)}/pdf`,
  deleteReport: (id: string) => call<void>('DELETE', `/reports/${encodeURIComponent(id)}`),

  events: (params: { level?: string; type?: string; q?: string; before?: number; limit?: number }) =>
    call<{ items: EventRecord[] }>('GET', `/events${query(params)}`),

  settings: () => call<Settings>('GET', '/settings'),
  saveSettings: (patch: Partial<Settings>) => call<Settings>('PUT', '/settings', patch),
  purge: () => call<{ reports: number; events: number }>('POST', '/maintenance/purge'),
  exportZipUrl: () => `${adminApiBase()}/export.zip`,

  backups: () => call<{ items: SnapshotSummary[] }>('GET', '/backups'),
  createBackup: (label?: string) => call<SnapshotSummary>('POST', '/backups', label ? { label } : {}),
  exportBackupUrl: (format: 'zip' | 'db') => `${adminApiBase()}/backups/export?format=${format}`,
  downloadBackupUrl: (id: string, format: 'zip' | 'db') => `${adminApiBase()}/backups/${encodeURIComponent(id)}/download?format=${format}`,
  restoreSnapshot: (id: string) =>
    call<{ restored: SnapshotSummary; preRestoreSnapshot: SnapshotSummary }>('POST', `/backups/${encodeURIComponent(id)}/restore`),
  restoreBackupFile: async (file: File) => {
    const buffer = await file.arrayBuffer();
    const response = await fetch(`${adminApiBase()}/backups/restore`, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/octet-stream' },
      body: buffer,
    });
    const data = (await response.json().catch(() => ({}))) as Record<string, unknown>;
    if (!response.ok) {
      if (response.status === 401) window.dispatchEvent(new Event(SESSION_LOST));
      throw new ApiError(response.status, String(data.error ?? `HTTP ${response.status}`), data);
    }
    return data as { restored: SnapshotCounts; preRestoreSnapshot: SnapshotSummary };
  },
  deleteBackup: (id: string) => call<void>('DELETE', `/backups/${encodeURIComponent(id)}`),

  products: () => call<{ items: Product[] }>('GET', '/products'),
  createProduct: (input: {
    title: string;
    subtitle: string;
    description: string;
    category: ProductCategory;
    priceCents: number;
    currency: 'EUR' | 'RON';
    stock: number;
    imageKey?: ProductImageKey | null;
    imageDataUrl?: string | null;
    active: boolean;
    sortOrder?: number;
  }) => call<Product>('POST', '/products', input),
  updateProduct: (
    id: string,
    patch: Partial<{
      title: string;
      subtitle: string;
      description: string;
      category: ProductCategory;
      priceCents: number;
      currency: 'EUR' | 'RON';
      stock: number;
      imageKey: ProductImageKey | null;
      imageDataUrl: string | null;
      active: boolean;
      sortOrder: number;
    }>,
  ) => call<Product>('PATCH', `/products/${encodeURIComponent(id)}`, patch),
  deleteProduct: (id: string) => call<void>('DELETE', `/products/${encodeURIComponent(id)}`),

  shopConfig: () => call<ShopPricingContext>('GET', '/shop/config'),
  refreshFx: () => call<{ refreshed: boolean; pricing: ShopPricingContext }>('POST', '/shop/fx/refresh'),

  orders: (params: { status?: string; q?: string; limit?: number; offset?: number } = {}) =>
    call<{ items: Order[]; total: number }>('GET', `/orders${query(params)}`),
  updateOrderStatus: (id: string, status: OrderStatus) => call<Order>('PATCH', `/orders/${encodeURIComponent(id)}`, { status }),

  feedback: (params: { kind?: FeedbackKind; status?: FeedbackStatus; q?: string; limit?: number; offset?: number } = {}) =>
    call<{ items: FeedbackRecord[]; total: number; stats: FeedbackStats }>('GET', `/feedback${query(params)}`),
  updateFeedback: (id: string, patch: { status?: FeedbackStatus; adminNote?: string | null }) =>
    call<FeedbackRecord>('PATCH', `/feedback/${encodeURIComponent(id)}`, patch),
  deleteFeedback: (id: string) => call<void>('DELETE', `/feedback/${encodeURIComponent(id)}`),

  canDebug: (params: { phase?: 'done' | 'error' | 'stopped'; q?: string; limit?: number; offset?: number } = {}) =>
    call<{ items: CanDebugSessionSummary[]; total: number; stats: CanDebugStats; enabled: boolean }>('GET', `/can-debug${query(params)}`),
  canDebugDetail: (id: string) => call<CanDebugSessionDetail>('GET', `/can-debug/${encodeURIComponent(id)}`),
  canDebugExportUrl: (id: string) => `${adminApiBase()}/can-debug/${encodeURIComponent(id)}/export`,
  deleteCanDebug: (id: string) => call<void>('DELETE', `/can-debug/${encodeURIComponent(id)}`),
  clearCanDebug: () => call<{ deleted: number }>('DELETE', '/can-debug'),
};
