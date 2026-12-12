/** Calls to the report service. Same-origin only; cookies are HttpOnly. */
import type { ScanReport } from '../shared/report';

export interface SessionInfo {
  authRequired: boolean;
  authenticated: boolean;
  company: string | null;
  /** Maintenance message: logins and reports are paused. */
  maintenance?: string | null;
}

async function json<T>(response: Response): Promise<T> {
  if (!response.ok) {
    const body = (await response.json().catch(() => ({}))) as { error?: string };
    throw new Error(body.error ?? `HTTP ${response.status}`);
  }
  return (await response.json()) as T;
}

export async function getSession(): Promise<SessionInfo> {
  return json<SessionInfo>(await fetch('/api/session', { credentials: 'same-origin' }));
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
export async function saveScan(report: ScanReport): Promise<'off' | 'summary' | 'full'> {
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
  return ((await response.json()) as { storage: 'off' | 'summary' | 'full' }).storage;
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
