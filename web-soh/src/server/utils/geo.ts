/**
 * Coarse privacy-safe visitor metadata helpers (no IP address is ever stored).
 * Resolves country, region, city, and coarse coordinates from trusted reverse-proxy
 * headers, optional free public-IP geolocation (in-memory LRU only), or client IANA
 * timezone, and classifies coarse device form factor from User-Agent.
 */
import { isIP } from 'node:net';

export type DeviceKind = 'desktop' | 'mobile' | 'tablet' | 'unknown';

export interface VisitorLocation {
  country: string | null;
  region: string | null;
  city: string | null;
  lat: number | null;
  lon: number | null;
}

const INVALID_COUNTRY = new Set(['XX', 'T1', 'A1', 'A2', 'O1', 'ZZ', 'EU', 'AP']);
const COUNTRY_RE = /^[A-Z]{2}$/;
const INVALID_LABELS = new Set(['', '-', 'unknown', 'n/a', 'na', 'none', 'null', 'xx']);

const COUNTRY_HEADER_KEYS = [
  'cf-ipcountry',
  'x-vercel-ip-country',
  'cloudfront-viewer-country',
  'x-country-code',
  'x-geo-country',
  'fastly-client-ip-country',
] as const;

const REGION_HEADER_KEYS = [
  'cf-region',
  'x-vercel-ip-country-region',
  'cloudfront-viewer-country-region-name',
  'cloudfront-viewer-country-region',
  'x-geo-region',
  'x-region',
] as const;

const CITY_HEADER_KEYS = [
  'cf-ipcity',
  'x-vercel-ip-city',
  'cloudfront-viewer-city',
  'x-geo-city',
  'x-city',
] as const;

const LAT_HEADER_KEYS = [
  'cf-iplatitude',
  'x-vercel-ip-latitude',
  'cloudfront-viewer-latitude',
  'x-geo-lat',
] as const;

const LON_HEADER_KEYS = [
  'cf-iplongitude',
  'x-vercel-ip-longitude',
  'cloudfront-viewer-longitude',
  'x-geo-lon',
] as const;

const TIMEZONE_TO_COUNTRY: Record<string, string> = {
  // Europe
  'Europe/Bucharest': 'RO',
  'Europe/Chisinau': 'MD',
  'Europe/Sofia': 'BG',
  'Europe/Budapest': 'HU',
  'Europe/Warsaw': 'PL',
  'Europe/Prague': 'CZ',
  'Europe/Bratislava': 'SK',
  'Europe/Vienna': 'AT',
  'Europe/Berlin': 'DE',
  'Europe/Zurich': 'CH',
  'Europe/Amsterdam': 'NL',
  'Europe/Brussels': 'BE',
  'Europe/Luxembourg': 'LU',
  'Europe/Paris': 'FR',
  'Europe/London': 'GB',
  'Europe/Dublin': 'IE',
  'Europe/Madrid': 'ES',
  'Atlantic/Canary': 'ES',
  'Europe/Lisbon': 'PT',
  'Europe/Rome': 'IT',
  'Europe/Athens': 'GR',
  'Europe/Istanbul': 'TR',
  'Asia/Istanbul': 'TR',
  'Europe/Kiev': 'UA',
  'Europe/Kyiv': 'UA',
  'Europe/Belgrade': 'RS',
  'Europe/Zagreb': 'HR',
  'Europe/Ljubljana': 'SI',
  'Europe/Sarajevo': 'BA',
  'Europe/Podgorica': 'ME',
  'Europe/Skopje': 'MK',
  'Europe/Tirane': 'AL',
  'Europe/Copenhagen': 'DK',
  'Europe/Stockholm': 'SE',
  'Europe/Oslo': 'NO',
  'Europe/Helsinki': 'FI',
  'Europe/Tallinn': 'EE',
  'Europe/Riga': 'LV',
  'Europe/Vilnius': 'LT',
  'Europe/Minsk': 'BY',
  'Europe/Moscow': 'RU',
  'Atlantic/Reykjavik': 'IS',
  // North America
  'America/New_York': 'US',
  'America/Chicago': 'US',
  'America/Denver': 'US',
  'America/Los_Angeles': 'US',
  'America/Phoenix': 'US',
  'America/Anchorage': 'US',
  'America/Detroit': 'US',
  'America/Indiana/Indianapolis': 'US',
  'Pacific/Honolulu': 'US',
  'America/Toronto': 'CA',
  'America/Vancouver': 'CA',
  'America/Edmonton': 'CA',
  'America/Winnipeg': 'CA',
  'America/Halifax': 'CA',
  'America/St_Johns': 'CA',
  'America/Mexico_City': 'MX',
  'America/Monterrey': 'MX',
  'America/Tijuana': 'MX',
  // South America
  'America/Sao_Paulo': 'BR',
  'America/Fortaleza': 'BR',
  'America/Manaus': 'BR',
  'America/Argentina/Buenos_Aires': 'AR',
  'America/Buenos_Aires': 'AR',
  'America/Santiago': 'CL',
  'America/Bogota': 'CO',
  'America/Lima': 'PE',
  // Asia / Middle East
  'Asia/Dubai': 'AE',
  'Asia/Riyadh': 'SA',
  'Asia/Jerusalem': 'IL',
  'Asia/Tel_Aviv': 'IL',
  'Asia/Amman': 'JO',
  'Asia/Qatar': 'QA',
  'Asia/Kolkata': 'IN',
  'Asia/Calcutta': 'IN',
  'Asia/Tokyo': 'JP',
  'Asia/Seoul': 'KR',
  'Asia/Shanghai': 'CN',
  'Asia/Hong_Kong': 'HK',
  'Asia/Taipei': 'TW',
  'Asia/Singapore': 'SG',
  'Asia/Bangkok': 'TH',
  'Asia/Jakarta': 'ID',
  'Asia/Manila': 'PH',
  'Asia/Kuala_Lumpur': 'MY',
  'Asia/Ho_Chi_Minh': 'VN',
  'Asia/Saigon': 'VN',
  // Oceania
  'Australia/Sydney': 'AU',
  'Australia/Melbourne': 'AU',
  'Australia/Brisbane': 'AU',
  'Australia/Perth': 'AU',
  'Australia/Adelaide': 'AU',
  'Pacific/Auckland': 'NZ',
  // Africa
  'Africa/Johannesburg': 'ZA',
  'Africa/Cairo': 'EG',
  'Africa/Casablanca': 'MA',
  'Africa/Lagos': 'NG',
  'Africa/Nairobi': 'KE',
};

function firstHeader(headers: Record<string, string | string[] | undefined>, keys: readonly string[]): string | undefined {
  for (const key of keys) {
    const val = headers[key];
    const first = Array.isArray(val) ? val[0] : val;
    if (typeof first === 'string' && first.trim()) return first;
  }
  return undefined;
}

export function normalizeCountryCode(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const code = raw.trim().toUpperCase();
  if (!COUNTRY_RE.test(code) || INVALID_COUNTRY.has(code)) return null;
  return code;
}

export function cleanGeoLabel(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  let decoded = raw;
  if (decoded.includes('%')) {
    try {
      decoded = decodeURIComponent(decoded);
    } catch {
      // keep raw string when not valid URI percent-encoding
    }
  }
  const cleaned = decoded
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80);
  if (!cleaned || INVALID_LABELS.has(cleaned.toLowerCase())) return null;
  return cleaned;
}

export function parseCoord(raw: unknown, min: number, max: number): number | null {
  if (raw === null || raw === undefined || raw === '') return null;
  const num = typeof raw === 'number' ? raw : Number(String(raw).trim());
  if (!Number.isFinite(num) || num < min || num > max) return null;
  // Round to 3 decimal places (~110m city-level precision; avoids storing pinpoint coordinates).
  return Math.round(num * 1000) / 1000;
}

export function countryFromHeaders(headers: Record<string, string | string[] | undefined>): string | null {
  for (const key of COUNTRY_HEADER_KEYS) {
    const val = headers[key];
    const first = Array.isArray(val) ? val[0] : val;
    const code = normalizeCountryCode(first);
    if (code) return code;
  }
  return null;
}

export function countryFromTimezone(tz: unknown): string | null {
  if (typeof tz !== 'string') return null;
  const cleaned = tz.trim();
  if (!cleaned) return null;
  return TIMEZONE_TO_COUNTRY[cleaned] ?? null;
}

export function resolveVisitorCountry(
  headers: Record<string, string | string[] | undefined>,
  clientTimezone?: unknown,
): string | null {
  return countryFromHeaders(headers) ?? countryFromTimezone(clientTimezone);
}

/**
 * Country used to pick the shop's display currency. Order: a CDN/proxy country
 * header, then the IP location the visit counter already looked up (cached, so
 * no extra request here), then the browser's timezone.
 */
export function shopVisitorCountry(
  headers: Record<string, string | string[] | undefined>,
  rawIp: unknown,
  clientTimezone?: unknown,
): string | null {
  return (
    countryFromHeaders(headers) ??
    normalizeCountryCode(getCachedIpLocation(rawIp)?.country ?? null) ??
    countryFromTimezone(clientTimezone)
  );
}

export function locationFromHeaders(
  headers: Record<string, string | string[] | undefined>,
  clientTimezone?: unknown,
): VisitorLocation {
  const country = resolveVisitorCountry(headers, clientTimezone);
  const region = cleanGeoLabel(firstHeader(headers, REGION_HEADER_KEYS));
  const city = cleanGeoLabel(firstHeader(headers, CITY_HEADER_KEYS));
  let lat = parseCoord(firstHeader(headers, LAT_HEADER_KEYS), -90, 90);
  let lon = parseCoord(firstHeader(headers, LON_HEADER_KEYS), -180, 180);
  if (lat === null || lon === null || (lat === 0 && lon === 0)) {
    lat = null;
    lon = null;
  }
  return { country, region, city, lat, lon };
}

export function mergeLocations(primary: VisitorLocation, fallback: VisitorLocation | null): VisitorLocation {
  if (!fallback) return primary;
  const hasPrimaryCoords = primary.lat !== null && primary.lon !== null;
  const hasFallbackCoords = fallback.lat !== null && fallback.lon !== null;
  return {
    country: primary.country ?? fallback.country,
    region: primary.region ?? fallback.region,
    city: primary.city ?? fallback.city,
    lat: hasPrimaryCoords ? primary.lat : hasFallbackCoords ? fallback.lat : null,
    lon: hasPrimaryCoords ? primary.lon : hasFallbackCoords ? fallback.lon : null,
  };
}

export function extractPublicIp(rawIp: unknown): string | null {
  if (typeof rawIp !== 'string') return null;
  let ip = rawIp.trim().split('%')[0] ?? '';
  if (!ip) return null;
  if (ip.startsWith('::ffff:')) ip = ip.slice(7);
  const kind = isIP(ip);
  if (kind === 4) {
    const parts = ip.split('.').map(Number);
    if (parts.length !== 4 || parts.some((p) => !Number.isInteger(p) || p < 0 || p > 255)) return null;
    const [a, b] = parts as [number, number, number, number];
    if (a === 0 || a === 10 || a === 127) return null;
    if (a === 100 && b >= 64 && b <= 127) return null;
    if (a === 169 && b === 254) return null;
    if (a === 172 && b >= 16 && b <= 31) return null;
    if (a === 192 && b === 168) return null;
    if (a >= 224) return null;
    return ip;
  }
  if (kind === 6) {
    const lower = ip.toLowerCase();
    if (
      lower === '::' ||
      lower === '::1' ||
      lower.startsWith('fe80:') ||
      lower.startsWith('fc') ||
      lower.startsWith('fd') ||
      lower.startsWith('ff') ||
      lower.startsWith('2001:db8:')
    ) {
      return null;
    }
    return lower;
  }
  return null;
}

interface GeoCacheEntry {
  expiresAt: number;
  geo: VisitorLocation | null;
}

const GEO_CACHE_MAX = 1500;
const GEO_CACHE_TTL_MS = 12 * 3_600_000;
const GEO_CACHE = new Map<string, GeoCacheEntry>();
const GEO_IN_FLIGHT = new Map<string, Promise<VisitorLocation | null>>();

export function getCachedIpLocation(rawIp: unknown, now = Date.now()): VisitorLocation | null | undefined {
  const ip = extractPublicIp(rawIp);
  if (!ip) return undefined;
  const hit = GEO_CACHE.get(ip);
  if (!hit) return undefined;
  if (hit.expiresAt <= now) {
    GEO_CACHE.delete(ip);
    return undefined;
  }
  // Refresh LRU order
  GEO_CACHE.delete(ip);
  GEO_CACHE.set(ip, hit);
  return hit.geo;
}

function setCachedIpLocation(ip: string, geo: VisitorLocation | null, now = Date.now()): void {
  if (GEO_CACHE.size >= GEO_CACHE_MAX) {
    const oldest = GEO_CACHE.keys().next().value;
    if (oldest !== undefined) GEO_CACHE.delete(oldest);
  }
  GEO_CACHE.set(ip, { expiresAt: now + GEO_CACHE_TTL_MS, geo });
}

function normalizeLookupPayload(raw: Record<string, unknown>): VisitorLocation | null {
  const country = normalizeCountryCode(raw.country_code);
  const region = cleanGeoLabel(raw.region);
  const city = cleanGeoLabel(raw.city);
  let lat = parseCoord(raw.latitude, -90, 90);
  let lon = parseCoord(raw.longitude, -180, 180);
  if (lat === null || lon === null || (lat === 0 && lon === 0)) {
    lat = null;
    lon = null;
  }
  if (!country && !city && lat === null) return null;
  return { country, region, city, lat, lon };
}

export async function lookupPublicIpLocation(
  rawIp: unknown,
  fetchImpl: typeof fetch = fetch,
): Promise<VisitorLocation | null> {
  const ip = extractPublicIp(rawIp);
  if (!ip) return null;

  const cached = getCachedIpLocation(ip);
  if (cached !== undefined) return cached;

  const pending = GEO_IN_FLIGHT.get(ip);
  if (pending) return pending;

  const task = (async (): Promise<VisitorLocation | null> => {
    const encoded = encodeURIComponent(ip);
    const providers = [
      `https://ipwho.is/${encoded}?fields=success,country_code,region,city,latitude,longitude`,
      `https://get.geojs.io/v1/ip/geo/${encoded}.json`,
    ];

    for (const url of providers) {
      try {
        const res = await fetchImpl(url, {
          headers: { accept: 'application/json' },
          signal: AbortSignal.timeout(2500),
        });
        if (!res.ok) continue;
        const body = (await res.json()) as Record<string, unknown>;
        if (body.success === false) continue;
        const loc = normalizeLookupPayload(body);
        if (loc) {
          setCachedIpLocation(ip, loc);
          return loc;
        }
      } catch {
        // try next free provider
      }
    }

    setCachedIpLocation(ip, null, Date.now() - GEO_CACHE_TTL_MS + 10 * 60_000);
    return null;
  })().finally(() => {
    GEO_IN_FLIGHT.delete(ip);
  });

  GEO_IN_FLIGHT.set(ip, task);
  return task;
}

export function clearGeoCacheForTests(): void {
  GEO_CACHE.clear();
  GEO_IN_FLIGHT.clear();
}

export function deviceFromUserAgent(uaRaw: unknown): DeviceKind {
  if (typeof uaRaw !== 'string' || !uaRaw.trim()) return 'unknown';
  const ua = uaRaw;
  if (/ipad|tablet|playbook|silk|(android(?!.*mobile))/i.test(ua)) return 'tablet';
  if (/mobi|iphone|ipod|android.*mobile|windows phone|blackberry/i.test(ua)) return 'mobile';
  if (/mozilla|chrome|safari|firefox|edg|opera|headless/i.test(ua)) return 'desktop';
  return 'unknown';
}
