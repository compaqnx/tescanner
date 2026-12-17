/**
 * Runtime branding settings (site name, dominant color, logo image) and
 * accessible light/dark color derivation shared between client, admin, and server.
 */

export interface Branding {
  siteName: string;
  brandColor: string;
  logoDataUrl: string | null;
}

export const DEFAULT_SITE_NAME = 'EVxScanner EV Health';
export const DEFAULT_BRAND_COLOR = '#1e50ff';

export const DEFAULT_BRANDING: Branding = {
  siteName: DEFAULT_SITE_NAME,
  brandColor: DEFAULT_BRAND_COLOR,
  logoDataUrl: null,
};

export const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;
/** Restrict uploaded logos to raster formats so SVG script payloads cannot exist. */
export const SAFE_LOGO_DATA_URL_RE = /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/;

export function normalizeHexColor(value: string | undefined | null): string {
  if (!value) return DEFAULT_BRAND_COLOR;
  const trimmed = value.trim();
  return HEX_COLOR_RE.test(trimmed) ? trimmed.toLowerCase() : DEFAULT_BRAND_COLOR;
}

export function isSafeLogoDataUrl(value: string | undefined | null): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= 300_000 && SAFE_LOGO_DATA_URL_RE.test(value);
}

function hexToRgb(hex: string): [number, number, number] {
  const clean = normalizeHexColor(hex).slice(1);
  return [parseInt(clean.slice(0, 2), 16), parseInt(clean.slice(2, 4), 16), parseInt(clean.slice(4, 6), 16)];
}

function rgbToHex(r: number, g: number, b: number): string {
  const clamp = (n: number) => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, '0');
  return `#${clamp(r)}${clamp(g)}${clamp(b)}`;
}

function rgbToHsl(r: number, g: number, b: number): [number, number, number] {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l * 100];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h = 0;
  switch (max) {
    case rn:
      h = (gn - bn) / d + (gn < bn ? 6 : 0);
      break;
    case gn:
      h = (bn - rn) / d + 2;
      break;
    default:
      h = (rn - gn) / d + 4;
      break;
  }
  return [h * 60, s * 100, l * 100];
}

function hslToRgb(h: number, s: number, l: number): [number, number, number] {
  const hn = ((h % 360) + 360) % 360;
  const sn = Math.max(0, Math.min(100, s)) / 100;
  const ln = Math.max(0, Math.min(100, l)) / 100;
  const c = (1 - Math.abs(2 * ln - 1)) * sn;
  const x = c * (1 - Math.abs(((hn / 60) % 2) - 1));
  const m = ln - c / 2;
  let r1 = 0;
  let g1 = 0;
  let b1 = 0;
  if (hn < 60) [r1, g1, b1] = [c, x, 0];
  else if (hn < 120) [r1, g1, b1] = [x, c, 0];
  else if (hn < 180) [r1, g1, b1] = [0, c, x];
  else if (hn < 240) [r1, g1, b1] = [0, x, c];
  else if (hn < 300) [r1, g1, b1] = [x, 0, c];
  else [r1, g1, b1] = [c, 0, x];
  return [(r1 + m) * 255, (g1 + m) * 255, (b1 + m) * 255];
}

function hslToHex(h: number, s: number, l: number): string {
  const [r, g, b] = hslToRgb(h, s, l);
  return rgbToHex(r, g, b);
}

function relativeLuminance(r: number, g: number, b: number): number {
  const lin = (c: number) => {
    const v = c / 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

function foregroundFor(hex: string): string {
  const [r, g, b] = hexToRgb(hex);
  const lum = relativeLuminance(r, g, b);
  const whiteContrast = 1.05 / (lum + 0.05);
  const blackContrast = (lum + 0.05) / 0.0527;
  return whiteContrast >= blackContrast ? '#ffffff' : '#09090b';
}

export interface DerivedPalette {
  light: { accent: string; hover: string; soft: string; fg: string };
  dark: { accent: string; hover: string; soft: string; fg: string };
}

export function deriveBrandPalette(hex: string): DerivedPalette {
  const base = normalizeHexColor(hex);
  const [r, g, b] = hexToRgb(base);
  const [h, s, l] = rgbToHsl(r, g, b);
  const lum = relativeLuminance(r, g, b);

  // Light mode: ensure accent has usable contrast on white while honoring chosen hex.
  const lightAccent = lum > 0.72 ? hslToHex(h, s, Math.min(46, l - 22)) : base;
  const [lr, lg, lb] = hexToRgb(lightAccent);
  const [, , ll] = rgbToHsl(lr, lg, lb);
  const lightHover = hslToHex(h, s, Math.max(8, ll - 8));

  // Dark mode: lift low-luminance colors so buttons, borders, and links stay crisp on #09090b.
  let darkAccent = base;
  if (lum < 0.14) {
    const liftedL = s < 12 ? 84 : Math.max(58, l + 20);
    darkAccent = hslToHex(h, s, Math.min(76, liftedL));
  } else if (lum > 0.85) {
    darkAccent = hslToHex(h, s, 74);
  }
  const [dr, dg, db] = hexToRgb(darkAccent);
  const [, , dl] = rgbToHsl(dr, dg, db);
  const darkHover = hslToHex(h, s, Math.min(86, dl + 7));

  return {
    light: {
      accent: lightAccent,
      hover: lightHover,
      soft: `rgba(${lr}, ${lg}, ${lb}, 0.09)`,
      fg: foregroundFor(lightAccent),
    },
    dark: {
      accent: darkAccent,
      hover: darkHover,
      soft: `rgba(${dr}, ${dg}, ${db}, 0.16)`,
      fg: foregroundFor(darkAccent),
    },
  };
}

export const BRANDING_STORAGE_KEY = 'evxscanner_branding_v1';

export function applyBrandingCss(brandColor: string, isDark?: boolean): void {
  const doc = (
    globalThis as {
      document?: {
        documentElement?: {
          classList?: { contains(cls: string): boolean };
          style?: { setProperty(name: string, value: string): void };
        };
      };
    }
  ).document;
  const html = doc?.documentElement;
  if (!html?.style) return;
  const palette = deriveBrandPalette(brandColor);
  const dark = isDark ?? Boolean(html.classList?.contains('dark'));
  const active = dark ? palette.dark : palette.light;
  html.style.setProperty('--accent', active.accent);
  html.style.setProperty('--accent-hover', active.hover);
  html.style.setProperty('--accent-soft', active.soft);
  html.style.setProperty('--accent-fg', active.fg);
  html.style.setProperty('--accent-light', palette.light.accent);
  html.style.setProperty('--accent-dark', palette.dark.accent);
}

export function cacheBranding(branding: Branding): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(
      BRANDING_STORAGE_KEY,
      JSON.stringify({
        siteName: branding.siteName || DEFAULT_SITE_NAME,
        brandColor: normalizeHexColor(branding.brandColor),
        logoDataUrl: isSafeLogoDataUrl(branding.logoDataUrl) ? branding.logoDataUrl : null,
      }),
    );
  } catch {
    // Storage quota full (rare); live in-memory state still works.
  }
}

export function readCachedBranding(): Branding {
  if (typeof localStorage === 'undefined') return DEFAULT_BRANDING;
  try {
    const raw = localStorage.getItem(BRANDING_STORAGE_KEY);
    if (!raw) return DEFAULT_BRANDING;
    const parsed = JSON.parse(raw) as Partial<Branding>;
    return {
      siteName: typeof parsed.siteName === 'string' && parsed.siteName.trim() ? parsed.siteName.trim() : DEFAULT_SITE_NAME,
      brandColor: normalizeHexColor(parsed.brandColor),
      logoDataUrl: isSafeLogoDataUrl(parsed.logoDataUrl) ? parsed.logoDataUrl : null,
    };
  } catch {
    return DEFAULT_BRANDING;
  }
}
