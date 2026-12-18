/** Runtime settings an administrator can change without a redeploy. */
import { z } from 'zod';
import { HEX_COLOR_RE, SAFE_LOGO_DATA_URL_RE } from '../../shared/branding.js';
import type { Db } from './db.js';

export const REPORT_STORAGE = ['off', 'summary', 'full'] as const;
export type ReportStorage = (typeof REPORT_STORAGE)[number];

export const SettingsSchema = z.strictObject({
  /** Site wordmark displayed in headers and page titles. */
  siteName: z.string().trim().max(80),
  /** Dominant hex accent color (light/dark variants derived automatically). */
  brandColor: z.string().trim().regex(HEX_COLOR_RE, 'Must be a 6-digit hex color like #1e50ff'),
  /** Optional base64 PNG/JPEG/WebP logo image stored safely as a data URL. */
  logoDataUrl: z
    .string()
    .max(300_000)
    .refine((value) => value === '' || SAFE_LOGO_DATA_URL_RE.test(value), 'Logo must be a PNG, JPEG, or WebP image'),
  /** Printed in the app header and the PDF. */
  companyName: z.string().trim().max(80),
  /** When false the scanner is open to anyone with the link. */
  requireCode: z.boolean(),
  /**
   * What the server keeps of each generated report:
   *   off     — nothing (only an anonymous "report created" event)
   *   summary — make, model, year, SOH, verdict and the last 6 VIN characters
   *   full    — the whole report incl. full VIN, so the PDF can be downloaded again
   */
  reportStorage: z.enum(REPORT_STORAGE),
  /** Reports and log entries older than this are deleted. */
  retentionDays: z.number().int().min(1).max(3650),
  /** Maintenance: logins and new reports are refused with this message. */
  maintenance: z.boolean(),
  maintenanceMessage: z.string().trim().max(300),
  /** How long a client stays signed in after entering a code. */
  sessionTtlHours: z.number().min(0.25).max(720),
  /** When false, the marketplace page, nav menu, and order/catalog APIs are hidden/disabled. */
  shopEnabled: z.boolean(),
  /** Show finished scans/reports counter at the bottom of the homepage. */
  scanCounterEnabled: z.boolean(),
  /** Baseline offset added to the finished scans counter shown to visitors. */
  scanCounterOffset: z.number().int().min(0).max(10_000_000),
  /** Optional map API key (for CARTO basemaps, Stadia, etc.) to remove watermarks. */
  mapApiKey: z.string().trim().max(200).default(''),
  /** Optional custom XYZ map tile URL template (e.g. https://.../{z}/{x}/{y}.png). */
  mapTileUrl: z.string().trim().max(300).default(''),
  /** Exchange rate mode for EUR -> RON storefront conversion: 'auto' (BNR/ECB) or 'manual'. */
  fxMode: z.enum(['auto', 'manual']).default('auto'),
  /** Manual EUR -> RON rate (used when fxMode is 'manual' or as offline fallback). */
  fxManualEurToRon: z.number().min(2).max(20).default(5.35),
  /** Base shipping fee in EUR cents (0 = free shipping on all orders). */
  shopShippingFeeCents: z.number().int().min(0).max(500_000).default(1200),
  /** Minimum subtotal in EUR cents for free shipping (0 = always charge shipping fee when > 0). */
  shopFreeShippingMinCents: z.number().int().min(0).max(5_000_000).default(15000),
  /** Allow automatic vehicle profile detection from VIN on the scanner Prepare step. */
  autoDetectVehicle: z.boolean().default(true),
  /** When true, scans capture raw OBD/CAN TX/RX debug traces into the separate CAN debug DB. */
  debugCanEnabled: z.boolean().default(false),
  /** Allow users without an OBD adapter to estimate battery SOH from charging sessions & inputs. */
  manualEstimateEnabled: z.boolean().default(true),
  /** Allow Premium AI report analysis on real OBD-II scans (Gemini lightweight model + 99-100% local verdict). */
  aiAnalysisEnabled: z.boolean().default(true),
});
export type Settings = z.infer<typeof SettingsSchema>;
export const SettingsPatchSchema = SettingsSchema.partial();

const KEY = 'app';

export class SettingsStore {
  private cache: Settings;

  constructor(
    private readonly db: Db,
    private readonly defaults: Settings,
  ) {
    this.cache = this.load();
  }

  private load(): Settings {
    const row = this.db.prepare('SELECT value FROM settings WHERE key = ?').get(KEY) as { value: string } | undefined;
    if (!row) return { ...this.defaults };
    try {
      // Unknown or invalid stored keys fall back to the defaults instead of failing startup.
      const stored = SettingsPatchSchema.safeParse(JSON.parse(row.value));
      const data = stored.success ? { ...stored.data } : {};
      if (data.siteName === 'TeScanner EV Health' || data.siteName === 'EVxScanner EV Health') {
        data.siteName = this.defaults.siteName;
      }
      return { ...this.defaults, ...data };
    } catch {
      return { ...this.defaults };
    }
  }

  get(): Settings {
    return this.cache;
  }

  reload(): Settings {
    this.cache = this.load();
    return this.cache;
  }

  update(patch: Partial<Settings>): Settings {
    const next = SettingsSchema.parse({ ...this.cache, ...patch });
    this.db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(KEY, JSON.stringify(next));
    this.cache = next;
    return next;
  }

  /** Raw key/value access for internal values (e.g. the admin password hash). */
  getValue(key: string): string | null {
    const row = this.db.prepare('SELECT value FROM settings WHERE key = ?').get(key) as { value: string } | undefined;
    return row?.value ?? null;
  }

  setValue(key: string, value: string): void {
    this.db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, value);
  }
}
