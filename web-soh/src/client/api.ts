/** Calls to the report service. Same-origin only; cookies are HttpOnly. */
import type { AiAnalysisSource, AiReportAnalysis } from '../shared/aiReport';
import type { Branding } from '../shared/branding';
import type { Verdict } from '../shared/health';
import type { HistoryPoint } from '../shared/history';
import type {
  BatteryChemistry,
  ConfidenceLevel,
  ManualEstimateInput,
  ManualEstimateResult,
} from '../shared/manualSoh';
import type { ScanReport } from '../shared/report';
import type { Order, PaymentMethod, Product, ShopCurrency, ShopPublicConfig } from '../shared/shop';
import type { Entitlements, Tier } from '../shared/tiers';

export type { AiAnalysisSource, AiReportAnalysis };

export type Provider = 'google' | 'apple';

export interface AccountUser {
  id: number;
  email: string;
  emailVerified: boolean;
  name: string | null;
  avatarUrl: string | null;
  hasPassword: boolean;
  providers: Provider[];
}

export interface PublicModelStat {
  make: string;
  model: string;
  avgSoh: number | null;
}

export interface SessionInfo {
  authRequired: boolean;
  authenticated: boolean;
  company: string | null;
  branding?: Branding;
  /** Maintenance message: logins and reports are paused. */
  maintenance?: string | null;
  shopEnabled?: boolean;
  autoDetectVehicle?: boolean;
  debugCanEnabled?: boolean;
  manualEstimateEnabled?: boolean;
  aiAnalysisEnabled?: boolean;
  visitorCountry?: string | null;
  shopConfig?: ShopPublicConfig | null;
  publicStats?: { finishedScans: number; topModels?: PublicModelStat[] } | null;
  feedbackStats?: { likes: number };
  tier: Tier;
  entitlements: Entitlements;
  accounts: { enabled: boolean; providers: Provider[]; canSendMail: boolean; passwordMinLength: number };
  user: AccountUser | null;
  code: { label: string } | null;
}

export interface ReportRow {
  id: string;
  ts: number;
  /** When the car was read; the date every screen shows. */
  scannedAt: number;
  make: string | null;
  model: string | null;
  year: number | null;
  vin: string | null;
  soh: number | null;
  verdict: string;
  stored: boolean;
}

export interface CarRow {
  vin: string | null;
  make: string | null;
  model: string | null;
  year: number | null;
  scans: number;
  lastAt: number;
  soh: number | null;
  /** The newest scan of this car: what is shared when the car has no VIN. */
  latestReportId: string;
  profileId?: string | null;
  nominalCapacityKwh?: number | null;
  odometerKm?: number | null;
  chemistry?: BatteryChemistry | null;
  manualCount?: number;
  lastManualAt?: number | null;
  latestManualSoh?: number | null;
  latestManualMargin?: number | null;
  latestManualConfidence?: ConfidenceLevel | null;
  latestManualVerdict?: Verdict | null;
  latestManualId?: string | null;
}

export interface ManualVehicleGroup {
  vehicleKey: string;
  vin: string | null;
  profileId: string | null;
  vehicleLabel: string;
  make: string | null;
  model: string | null;
  year: number | null;
  originalUsableKwh: number;
  odometerKm: number | null;
  chemistry: BatteryChemistry | null;
  manualCount: number;
  lastManualAt: number;
  latestManualSoh: number | null;
  latestManualMargin: number | null;
  latestManualConfidence: ConfidenceLevel;
  latestManualVerdict: Verdict;
  latestManualId: string;
}

export interface ManualEstimateSummary {
  id: string;
  userId: number;
  vin: string | null;
  vehicleKey: string;
  profileId: string | null;
  vehicleLabel: string;
  make: string | null;
  model: string | null;
  year: number | null;
  originalUsableKwh: number;
  odometerKm: number | null;
  estimatedSohPct: number | null;
  confidenceLowPct: number | null;
  confidenceHighPct: number | null;
  marginPct: number | null;
  confidenceLevel: ConfidenceLevel;
  confidenceScore: number;
  verdict: Verdict;
  sessionCount: number;
  mediaCount: number;
  measuredAt: number;
  createdAt: number;
  updatedAt: number;
}

export interface ManualEstimateDetail extends ManualEstimateSummary {
  input: ManualEstimateInput;
  result: ManualEstimateResult;
}

export interface Passport {
  id: number;
  slug: string;
  url: string;
  label: string | null;
  vin: string | null;
  reportId: string | null;
  showVin: boolean;
  showCells: boolean;
  createdAt: number;
  expiresAt: number | null;
  revokedAt: number | null;
  views: number;
  lastViewedAt: number | null;
  reportCount: number;
  live: boolean;
}

/** An error the user should see, with the server's own wording kept apart. */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    readonly details: Record<string, unknown> = {},
  ) {
    super(code);
    this.name = 'ApiError';
  }
}

async function json<T>(response: Response): Promise<T> {
  if (!response.ok) {
    const body = (await response.json().catch(() => ({}))) as { error?: string };
    throw new ApiError(response.status, body.error ?? `HTTP ${response.status}`, body as Record<string, unknown>);
  }
  return (await response.json()) as T;
}

/** Every account call: same-origin, JSON in and out, HttpOnly cookies. */
async function call<T>(method: string, url: string, body?: unknown): Promise<T> {
  const response = await fetch(url, {
    method,
    credentials: 'same-origin',
    headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (response.status === 204) return undefined as T;
  return json<T>(response);
}

export async function getBranding(): Promise<Branding> {
  return json<Branding>(await fetch('/api/branding', { credentials: 'same-origin' }));
}

export async function getSession(tz?: string): Promise<SessionInfo> {
  const qs = tz ? `?tz=${encodeURIComponent(tz.slice(0, 64))}` : '';
  return json<SessionInfo>(await fetch(`/api/session${qs}`, { credentials: 'same-origin' }));
}

export async function login(code: string): Promise<boolean> {
  const response = await fetch('/api/session', {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ code }),
  });
  return response.ok;
}

export async function logout(): Promise<void> {
  await fetch('/api/session', { method: 'DELETE', credentials: 'same-origin' });
}

/** Saves the finished scan in the server history (no PDF). Returns the storage mode. */
export async function saveScan(report: ScanReport): Promise<{ stored: boolean; storage: 'off' | 'summary' | 'full' }> {
  const response = await fetch('/api/scans', {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(report),
  });
  if (!response.ok) {
    const body = (await response.json().catch(() => ({}))) as { error?: string };
    throw new Error(body.error ?? `HTTP ${response.status}`);
  }
  const body = (await response.json()) as { storage: 'off' | 'summary' | 'full'; stored?: boolean };
  return { stored: body.stored ?? body.storage !== 'off', storage: body.storage };
}

/** Sends the report, receives the PDF and triggers the download. */
export async function downloadReportPdf(report: ScanReport): Promise<void> {
  const response = await fetch('/api/report', {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(report),
  });
  if (!response.ok) {
    const body = (await response.json().catch(() => ({}))) as { error?: string };
    throw new Error(body.error ?? `HTTP ${response.status}`);
  }
  const blob = await response.blob();
  const disposition = response.headers.get('Content-Disposition') ?? '';
  const filename = /filename="([^"]+)"/.exec(disposition)?.[1] ?? 'battery-report.pdf';
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

/** Runs on-demand Premium AI report analysis (real OBD scans only; 99-100% SOH is pre-computed at 0 AI tokens). */
export async function analyzeReportWithAi(report: ScanReport): Promise<AiReportAnalysis> {
  const res = await call<{ analysis: AiReportAnalysis }>('POST', '/api/report/ai-analysis', report);
  return res.analysis;
}

export type ClientEventType = 'scan.started' | 'scan.completed' | 'scan.failed' | 'scan.stopped' | 'connect.failed';

/**
 * Tells the service how a scan or connection went (shown in the admin log).
 * Best effort: never blocks or fails the scan. Sends no VIN or measurements.
 */
export function reportEvent(event: {
  type: ClientEventType;
  message?: string;
  data?: { transport?: string; adapter?: string; profile?: string; make?: string; model?: string; durationMs?: number; focusLost?: number; steps?: number };
}): void {
  const body = JSON.stringify({ ...event, message: event.message?.slice(0, 300) });
  void fetch('/api/events', {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' },
    body,
    keepalive: true,
  }).catch(() => undefined);
}

export interface ClientCanDebugEntry {
  at?: number;
  kind: 'tx' | 'rx' | 'frame' | 'log' | 'error';
  cmd?: string;
  lines?: string[];
  text?: string;
  durationMs?: number;
}

/** Sends captured raw CAN / OBD debug traces when Debug CAN is enabled by admin. */
export function submitCanDebug(payload: {
  phase: 'done' | 'error' | 'stopped';
  profileId?: string | null;
  make?: string | null;
  model?: string | null;
  year?: number | null;
  transport: 'ble' | 'serial' | 'simulator';
  adapterName?: string | null;
  adapterFirmware?: string | null;
  protocol?: string | null;
  errorMessage?: string | null;
  entries: ClientCanDebugEntry[];
}): void {
  const body = JSON.stringify({
    ...payload,
    errorMessage: payload.errorMessage ? payload.errorMessage.slice(0, 500) : null,
    entries: payload.entries.slice(0, 2000),
  });
  void fetch('/api/can-debug', {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' },
    body,
    keepalive: true,
  }).catch(() => undefined);
}

export interface VisitPingOptions {
  pageView?: boolean;
  tz?: string;
  ref?: string;
  utmSource?: string;
  utmMedium?: string;
  gclid?: boolean;
  fbclid?: boolean;
  msclkid?: boolean;
  /** navigator.webdriver is set: the browser is driven by automation. */
  automated?: boolean;
}

/** Reports active foreground dwell duration and optional page view / attribution (no cookies or IPs stored). */
export function pingVisit(deltaMs: number, options?: VisitPingOptions): void {
  const clamped = Math.min(Math.max(0, Math.round(deltaMs)), 120_000);
  const hasAttr = Boolean(
    options?.ref || options?.utmSource || options?.utmMedium || options?.gclid || options?.fbclid || options?.msclkid,
  );
  if (clamped === 0 && !options?.pageView && !hasAttr) return;
  const body = JSON.stringify({
    deltaMs: clamped,
    ...(options?.pageView ? { pageView: true } : {}),
    ...(options?.tz ? { tz: options.tz.slice(0, 64) } : {}),
    ...(options?.ref ? { ref: options.ref.slice(0, 500) } : {}),
    ...(options?.utmSource ? { utmSource: options.utmSource.slice(0, 80) } : {}),
    ...(options?.utmMedium ? { utmMedium: options.utmMedium.slice(0, 80) } : {}),
    ...(options?.gclid ? { gclid: true } : {}),
    ...(options?.fbclid ? { fbclid: true } : {}),
    ...(options?.msclkid ? { msclkid: true } : {}),
    ...(options?.automated ? { automated: true } : {}),
  });
  void fetch('/api/visits/ping', {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' },
    body,
    keepalive: true,
  }).catch(() => undefined);
}

// ------------------------------------------------------------- accounts

export const signUp = (input: { email: string; password: string; name?: string; locale?: string }) =>
  call<{ user: AccountUser; verificationSent: boolean }>('POST', '/api/account', input);

export const signIn = (email: string, password: string) => call<{ user: AccountUser }>('POST', '/api/account/session', { email, password });

export const signOutAccount = () => call<void>('DELETE', '/api/account/session');

export const signOutEverywhere = () => call<void>('POST', '/api/account/sessions/end');

export const updateProfile = (patch: { name?: string | null; locale?: string; avatarUrl?: string | null }) =>
  call<{ user: AccountUser }>('PATCH', '/api/account', patch);

export const changePassword = (password: string, current?: string) =>
  call<{ user: AccountUser }>('POST', '/api/account/password', current === undefined ? { password } : { current, password });

export const forgotPassword = (email: string, locale: string) => call<{ sent: boolean }>('POST', '/api/account/password/forgot', { email, locale });

export const resetPassword = (token: string, password: string) => call<{ user: AccountUser }>('POST', '/api/account/password/reset', { token, password });

export const verifyEmail = (token: string) => call<{ user: AccountUser }>('POST', '/api/account/verify', { token });

export const resendVerification = () => call<{ sent: boolean; verified: boolean }>('POST', '/api/account/verify/resend');

export const closeAccount = (password?: string) => call<void>('DELETE', '/api/account', password === undefined ? {} : { password });

export const myReports = (limit = 100) => call<{ items: ReportRow[]; total: number }>('GET', `/api/account/reports?limit=${limit}`);

export const myCars = () => call<{ items: CarRow[]; manualVehicles?: ManualVehicleGroup[] }>('GET', '/api/account/cars');

export const deleteMyReport = (id: string) => call<void>('DELETE', `/api/account/reports/${encodeURIComponent(id)}`);

export const myReport = (id: string) => call<{ id: string; report: ScanReport }>('GET', `/api/account/reports/${encodeURIComponent(id)}`);

export const myReportPdfUrl = (id: string) => `/api/account/reports/${encodeURIComponent(id)}/pdf`;

export const myPassports = () => call<{ items: Passport[] }>('GET', '/api/account/passports');

export const createPassport = (input: {
  vin?: string | null;
  reportId?: string | null;
  label?: string | null;
  showVin?: boolean;
  showCells?: boolean;
  expiresInDays?: number | null;
  /** Return the live link that already shares this car or scan, if any. */
  reuse?: boolean;
  scope?: 'car' | 'scan';
}) => call<Passport & { reused: boolean }>('POST', '/api/account/passports', input);

export const updatePassport = (id: number, patch: { label?: string | null; showVin?: boolean; showCells?: boolean; expiresInDays?: number | null; revoked?: boolean }) =>
  call<Passport>('PATCH', `/api/account/passports/${id}`, patch);

export const deletePassport = (id: number) => call<void>('DELETE', `/api/account/passports/${id}`);

/** Leaves the page: the provider's sign-in screen opens. */
export function startProviderSignIn(provider: Provider, next = '/account'): void {
  window.location.href = `/api/auth/${provider}/start?next=${encodeURIComponent(next)}`;
}

export const carHistory = (reportId: string) =>
  call<{ car: { vin: string | null; make: string | null; model: string | null; year: number | null }; points: HistoryPoint[] }>(
    'GET',
    `/api/account/cars/${encodeURIComponent(reportId)}/history`,
  );

// ------------------------------------------------------------- marketplace

export const listShopProducts = (options?: string | { category?: string; tz?: string }) => {
  const category = typeof options === 'string' ? options : options?.category;
  const tz = typeof options === 'object' ? options?.tz : undefined;
  const search = new URLSearchParams();
  if (category) search.set('category', category);
  if (tz) search.set('tz', tz.slice(0, 64));
  const qs = search.toString();
  return call<{ items: Product[]; visitorCountry?: string | null; config?: ShopPublicConfig }>(
    'GET',
    qs ? `/api/shop/products?${qs}` : '/api/shop/products',
  );
};

export const createShopOrder = (input: {
  customerName: string;
  customerEmail: string;
  customerPhone: string;
  shippingAddress: string;
  shippingCity: string;
  postalCode: string;
  notes?: string;
  paymentMethod: PaymentMethod;
  currency?: ShopCurrency;
  items: Array<{ productId: string; quantity: number }>;
}) => call<{ order: Order }>('POST', '/api/shop/orders', input);

export const myShopOrders = () => call<{ items: Order[] }>('GET', '/api/shop/my-orders');

export const updateMyOrder = (
  id: string,
  patch: { customerPhone: string; shippingAddress: string; shippingCity: string; postalCode: string; notes?: string | null },
) => call<{ order: Order }>('PATCH', `/api/shop/my-orders/${encodeURIComponent(id)}`, patch);

export const cancelMyOrder = (id: string) => call<{ order: Order }>('POST', `/api/shop/my-orders/${encodeURIComponent(id)}/cancel`);

// ------------------------------------------------------------- feedback

export type FeedbackCategory = 'connection' | 'readings' | 'vehicle_support' | 'pdf_report' | 'other';

export const submitFeedback = (input: {
  kind: 'like' | 'issue';
  scanId?: string;
  category?: FeedbackCategory;
  message?: string;
  contactEmail?: string;
  locale?: string;
  context?: {
    profileId?: string;
    make?: string;
    model?: string;
    year?: number;
    transport?: 'ble' | 'serial' | 'simulator';
    soh?: number;
    verdict?: string;
  };
}) => call<{ id: string; kind: 'like' | 'issue'; duplicate: boolean; totalLikes: number }>('POST', '/api/feedback', input);

// ------------------------------------------------------------- manual SOH estimation

export const submitManualEstimate = (input: ManualEstimateInput) =>
  call<{ result: ManualEstimateResult }>('POST', '/api/manual-estimate', input);

export const myManualEstimates = (limit = 100) =>
  call<{ items: ManualEstimateSummary[] }>('GET', `/api/account/manual-estimates?limit=${limit}`);

export const getMyManualEstimate = (id: string) =>
  call<{ estimate: ManualEstimateDetail }>('GET', `/api/account/manual-estimates/${encodeURIComponent(id)}`);

export const saveMyManualEstimate = (input: ManualEstimateInput) =>
  call<{ estimate: ManualEstimateSummary; result: ManualEstimateResult }>('POST', '/api/account/manual-estimates', input);

export const updateMyManualEstimate = (id: string, input: ManualEstimateInput) =>
  call<{ estimate: ManualEstimateSummary; result: ManualEstimateResult }>('PUT', `/api/account/manual-estimates/${encodeURIComponent(id)}`, input);

export const deleteMyManualEstimate = (id: string) =>
  call<void>('DELETE', `/api/account/manual-estimates/${encodeURIComponent(id)}`);

