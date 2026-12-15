import type { Locale } from '../shared/report';

const tag = (locale: Locale) => (locale === 'ro' ? 'ro-RO' : 'en-GB');

export const fmtDateTime = (locale: Locale, ts: number | null) =>
  ts === null ? '' : new Intl.DateTimeFormat(tag(locale), { dateStyle: 'medium', timeStyle: 'short' }).format(ts);

export const fmtTime = (locale: Locale, ts: number) =>
  new Intl.DateTimeFormat(tag(locale), { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit' }).format(ts);

export const fmtDate = (locale: Locale, ts: number | null) =>
  ts === null ? '' : new Intl.DateTimeFormat(tag(locale), { dateStyle: 'medium' }).format(ts);

export const fmtNumber = (locale: Locale, value: number, digits = 0) =>
  new Intl.NumberFormat(tag(locale), { minimumFractionDigits: digits, maximumFractionDigits: digits }).format(value);

export function fmtDuration(seconds: number): string {
  const d = Math.floor(seconds / 86400);
  const h = Math.floor((seconds % 86400) / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  return d > 0 ? `${d}d ${h}h` : h > 0 ? `${h}h ${m}m` : `${m}m`;
}

export function fmtBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1048576) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1048576).toFixed(1)} MB`;
}

/** yyyy-mm-dd for <input type="date"> ↔ end-of-day timestamp (local time). */
export const toDateInput = (ts: number | null) => {
  if (ts === null) return '';
  const d = new Date(ts);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
export const fromDateInput = (value: string): number | null => {
  if (!value) return null;
  const [y, m, d] = value.split('-').map(Number);
  return new Date(y!, m! - 1, d!, 23, 59, 59).getTime();
};

/** Localized country name for an ISO code (UN / empty = unknown). */
export function countryName(locale: 'en' | 'ro', code: string, fallbackUnknown: string): string {
  if (!code || code === 'UN') return fallbackUnknown;
  try {
    const dn = new Intl.DisplayNames([locale === 'ro' ? 'ro-RO' : 'en-GB'], { type: 'region' });
    return dn.of(code) || code;
  } catch {
    return code;
  }
}
