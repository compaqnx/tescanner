import type { Locale } from '../report.js';
import { en, type MessageKey } from './en.js';
import { ro } from './ro.js';

export type { MessageKey };
export type Params = Record<string, string | number>;
export type Translate = (key: MessageKey, params?: Params) => string;

const DICTIONARIES: Record<Locale, Record<MessageKey, string>> = { en, ro };

export function translator(locale: Locale): Translate {
  const dict = DICTIONARIES[locale] ?? en;
  return (key, params) => {
    const template = dict[key] ?? en[key] ?? key;
    if (!params) return template;
    return template.replace(/\{(\w+)\}/g, (match, name: string) =>
      name in params ? String(params[name]) : match,
    );
  };
}

/** Number formatting that follows the locale (Romanian uses a decimal comma). */
export function formatNumber(locale: Locale, value: number, digits = 1): string {
  return new Intl.NumberFormat(locale === 'ro' ? 'ro-RO' : 'en-GB', {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  }).format(value);
}

export function formatDateTime(locale: Locale, iso: string): string {
  return new Intl.DateTimeFormat(locale === 'ro' ? 'ro-RO' : 'en-GB', {
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(new Date(iso));
}
