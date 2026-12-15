/**
 * National EUR -> RON exchange rate service (free, zero API key required).
 * Primary source: National Bank of Romania (BNR) official daily XML feed.
 * Fallback source: Frankfurter / European Central Bank (ECB) JSON API.
 * Falls back cleanly to the cached DB value or admin manual rate if offline.
 */
import type { Config } from '../config.js';
import type { Store } from '../store/index.js';
import type { FxMode, FxSource } from '../../shared/shop.js';

/**
 * BNR moved the daily feed to curs.bnr.ro (December 2026): the old
 * www.bnr.ro address now redirects to the HTML home page. Kept as a backup.
 */
export const BNR_RATES_URLS = ['https://curs.bnr.ro/nbrfxrates.xml', 'https://www.bnr.ro/nbrfxrates.xml'] as const;
export const ECB_RATES_URL = 'https://api.frankfurter.app/latest?from=EUR&to=RON';
export const DEFAULT_FALLBACK_EUR_TO_RON = 5.35;
export const FX_CACHE_SETTING_KEY = 'fx_cache_v1';
const FX_CACHE_TTL_MS = 6 * 3_600_000;

export interface CachedFxRate {
  eurToRon: number;
  source: 'bnr' | 'ecb';
  updatedAt: number;
  bnrDate: string | null;
}

export interface ShopPricingContext {
  fxMode: FxMode;
  fxSource: FxSource;
  eurToRonRate: number;
  fxUpdatedAt: number | null;
  bnrDate: string | null;
  fxManualEurToRon: number;
  shippingFeeEurCents: number;
  freeShippingMinEurCents: number;
}

let memoryCache: CachedFxRate | null = null;
let inFlight: Promise<CachedFxRate | null> | null = null;

function isValidRate(rate: number): boolean {
  return Number.isFinite(rate) && rate >= 2.0 && rate <= 20.0;
}

export function roundRate(rate: number): number {
  return Math.round(rate * 10_000) / 10_000;
}

export function parseBnrEurToRonXml(xml: string): { rate: number; bnrDate: string | null } | null {
  if (typeof xml !== 'string' || !xml) return null;
  const rateMatch = /<Rate\b[^>]*\bcurrency=["']EUR["'][^>]*>([0-9]+(?:[.,][0-9]+)?)\s*<\/Rate>/i.exec(xml);
  if (!rateMatch) return null;
  const multMatch = /\bmultiplier=["'](\d+)["']/i.exec(rateMatch[0]);
  const multiplier = multMatch ? Math.max(1, Number(multMatch[1])) : 1;
  const rawNum = Number((rateMatch[1] ?? '').replace(',', '.'));
  const normalized = rawNum / multiplier;
  if (!isValidRate(normalized)) return null;
  const dateMatch = /<PublishingDate>(\d{4}-\d{2}-\d{2})<\/PublishingDate>/i.exec(xml);
  return {
    rate: roundRate(normalized),
    bnrDate: dateMatch?.[1] ?? null,
  };
}

export async function fetchNationalEurToRonRate(fetchImpl: typeof fetch = fetch): Promise<CachedFxRate | null> {
  // 1. Official National Bank of Romania (BNR) XML feed
  for (const url of BNR_RATES_URLS) {
    try {
      const res = await fetchImpl(url, {
        headers: { accept: 'application/xml, text/xml' },
        signal: AbortSignal.timeout(3000),
      });
      if (!res.ok) continue;
      // A moved feed redirects to the HTML home page: the parser rejects it.
      const parsed = parseBnrEurToRonXml(await res.text());
      if (parsed) {
        return {
          eurToRon: parsed.rate,
          source: 'bnr',
          updatedAt: Date.now(),
          bnrDate: parsed.bnrDate,
        };
      }
    } catch {
      // try the next BNR address, then the ECB/Frankfurter fallback
    }
  }

  // 2. European Central Bank (via Frankfurter) free JSON fallback
  try {
    const res = await fetchImpl(ECB_RATES_URL, {
      headers: { accept: 'application/json' },
      signal: AbortSignal.timeout(3000),
    });
    if (res.ok) {
      const body = (await res.json()) as { rates?: { RON?: unknown }; date?: unknown };
      const rawRate = Number(body?.rates?.RON);
      if (isValidRate(rawRate)) {
        return {
          eurToRon: roundRate(rawRate),
          source: 'ecb',
          updatedAt: Date.now(),
          bnrDate: typeof body?.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.date) ? body.date : null,
        };
      }
    }
  } catch {
    // offline or timed out
  }

  return null;
}

function readPersistedFx(store: Store): CachedFxRate | null {
  if (memoryCache) return memoryCache;
  const raw = store.settings.getValue(FX_CACHE_SETTING_KEY);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<CachedFxRate>;
    if (
      typeof parsed.eurToRon === 'number' &&
      isValidRate(parsed.eurToRon) &&
      (parsed.source === 'bnr' || parsed.source === 'ecb') &&
      typeof parsed.updatedAt === 'number'
    ) {
      const normalized: CachedFxRate = {
        eurToRon: roundRate(parsed.eurToRon),
        source: parsed.source,
        updatedAt: parsed.updatedAt,
        bnrDate: typeof parsed.bnrDate === 'string' ? parsed.bnrDate : null,
      };
      memoryCache = normalized;
      return normalized;
    }
  } catch {
    // ignore corrupt cache
  }
  return null;
}

function writePersistedFx(store: Store, entry: CachedFxRate): void {
  memoryCache = entry;
  store.settings.setValue(FX_CACHE_SETTING_KEY, JSON.stringify(entry));
}

export async function refreshNationalEurToRonRate(
  store: Store,
  fetchImpl: typeof fetch = fetch,
): Promise<CachedFxRate | null> {
  if (inFlight) return inFlight;
  inFlight = (async () => {
    const fresh = await fetchNationalEurToRonRate(fetchImpl);
    if (fresh) {
      writePersistedFx(store, fresh);
    }
    return fresh;
  })().finally(() => {
    inFlight = null;
  });
  return inFlight;
}

export async function resolveShopPricingContext(
  store: Store,
  config: Pick<Config, 'NODE_ENV'>,
  options: { forceRefresh?: boolean; fetchImpl?: typeof fetch } = {},
): Promise<ShopPricingContext> {
  const settings = store.settings.get();
  const manualRate = isValidRate(settings.fxManualEurToRon)
    ? roundRate(settings.fxManualEurToRon)
    : DEFAULT_FALLBACK_EUR_TO_RON;

  if (settings.fxMode === 'manual') {
    return {
      fxMode: 'manual',
      fxSource: 'manual',
      eurToRonRate: manualRate,
      fxUpdatedAt: null,
      bnrDate: null,
      fxManualEurToRon: manualRate,
      shippingFeeEurCents: settings.shopShippingFeeCents,
      freeShippingMinEurCents: settings.shopFreeShippingMinCents,
    };
  }

  let cached = readPersistedFx(store);
  const now = Date.now();
  const isFresh = Boolean(cached && now - cached.updatedAt < FX_CACHE_TTL_MS);

  if (options.forceRefresh || (!isFresh && (options.fetchImpl || config.NODE_ENV !== 'test'))) {
    const refreshed = await refreshNationalEurToRonRate(store, options.fetchImpl);
    if (refreshed) cached = refreshed;
  }

  if (cached) {
    return {
      fxMode: 'auto',
      fxSource: cached.source,
      eurToRonRate: cached.eurToRon,
      fxUpdatedAt: cached.updatedAt,
      bnrDate: cached.bnrDate,
      fxManualEurToRon: manualRate,
      shippingFeeEurCents: settings.shopShippingFeeCents,
      freeShippingMinEurCents: settings.shopFreeShippingMinCents,
    };
  }

  return {
    fxMode: 'auto',
    fxSource: 'fallback',
    eurToRonRate: manualRate,
    fxUpdatedAt: null,
    bnrDate: null,
    fxManualEurToRon: manualRate,
    shippingFeeEurCents: settings.shopShippingFeeCents,
    freeShippingMinEurCents: settings.shopFreeShippingMinCents,
  };
}

export function clearFxCacheForTests(): void {
  memoryCache = null;
  inFlight = null;
}
