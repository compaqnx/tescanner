/**
 * Token-optimized AI diagnostic analysis for real EV OBD-II battery scans.
 *
 * Key cost & privacy controls:
 * 1. Local zero-token verdict for 99-100% SOH healthy packs (zero Gemini API request).
 * 2. Compact diagnostic digest (~90-140 input tokens): strips VIN, scan IDs,
 *    timestamps, raw per-cell arrays (up to 400 floats), and raw module temp arrays.
 * 3. Uses lightweight `gemini-3.5-flash-lite` with `thinking_level: 'minimal'`,
 *    `store: false`, tight system instructions, and schema-constrained JSON output.
 * 4. Bounded in-memory response cache + in-flight deduplication so repeat requests cost 0 tokens.
 */
import { createHash } from 'node:crypto';
import { GoogleGenAI } from '@google/genai';
import { z } from 'zod';
import type { AiReportAnalysis } from '../../shared/aiReport.js';
import { assess, type Assessment } from '../../shared/health.js';
import type { Locale, ScanReport } from '../../shared/report.js';

export const AI_REPORT_MODEL = 'gemini-3.5-flash-lite';
const CACHE_TTL_MS = 6 * 60 * 60 * 1000;
const CACHE_MAX_ENTRIES = 400;

export class AiAnalysisError extends Error {
  constructor(
    readonly statusCode: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'AiAnalysisError';
  }
}

export interface CompactDiagnosticDigest {
  veh: {
    profile: string;
    make?: string;
    model?: string;
    year?: number;
    chem?: string;
    odoKm?: number;
    refKwh?: number;
  };
  soh: {
    pct: number | null;
    src?: string | null;
    verdict: string;
    reason?: string | null;
  };
  pack?: {
    v?: number;
    a?: number;
    socPct?: number;
    usableKwh?: number;
    remKwh?: number;
    bufKwh?: number;
    hxPct?: number;
    chg?: 'idle' | 'charging';
    isolKohm?: number;
    hvilFault?: boolean;
  };
  cells?: {
    n: number;
    minV: number;
    maxV: number;
    avgV: number;
    dMv: number;
    stdMv: number;
    lowNo?: number;
  };
  temps?: {
    minC?: number;
    maxC?: number;
    spreadC?: number;
    inletC?: number;
  };
  use?: {
    cyc?: number;
    chgKwh?: number;
    disKwh?: number;
    acKwh?: number;
    dcKwh?: number;
    dcSharePct?: number;
    acCnt?: number;
    dcCnt?: number;
  };
  dtcs?: Array<{ c: string; s: string }>;
  flags?: Array<{ id: string; val: number; u: string; st: string }>;
}

const round = (value: number | undefined | null, decimals = 1): number | undefined => {
  if (typeof value !== 'number' || !Number.isFinite(value)) return undefined;
  const f = 10 ** decimals;
  return Math.round(value * f) / f;
};

function omitUndefined<T extends Record<string, unknown>>(obj: T): T {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v !== undefined) out[k] = v;
  }
  return out as T;
}

/**
 * Compacts a ScanReport into a tiny privacy-safe diagnostic digest for LLM inference.
 * Never includes VIN, timestamps, adapter serials, or full raw cell arrays.
 */
export function buildCompactDiagnosticDigest(report: ScanReport, health: Assessment = assess(report)): CompactDiagnosticDigest {
  const { vehicle, battery, counters } = report;

  const veh = omitUndefined({
    profile: report.meta.profileId,
    make: vehicle.make || undefined,
    model: vehicle.model || undefined,
    year: vehicle.year,
    chem: vehicle.chemistry || undefined,
    odoKm: round(vehicle.odometerKm, 0),
    refKwh: round(health.referenceKwh ?? vehicle.nominalCapacityKwh, 1),
  });

  const soh = omitUndefined({
    pct: round(health.sohPct, 1) ?? null,
    src: health.sohSource ?? undefined,
    verdict: health.verdict,
    reason: health.verdictReason ?? undefined,
  });

  const packObj = omitUndefined({
    v: round(battery.packVoltageV, 1),
    a: round(battery.packCurrentA, 1),
    socPct: round(battery.socBmsPct ?? battery.socDisplayPct, 1),
    usableKwh: round(battery.nominalFullKwh, 1),
    remKwh: round(battery.energyRemainingKwh, 1),
    bufKwh: round(battery.energyBufferKwh, 1),
    hxPct: round(battery.hxPct, 1),
    chg: battery.charging,
    isolKohm: round(battery.isolationKohm, 0),
    hvilFault: battery.hvilFault || undefined,
  });

  const cells = health.cells
    ? omitUndefined({
        n: health.cells.count,
        minV: round(health.cells.minV, 3)!,
        maxV: round(health.cells.maxV, 3)!,
        avgV: round(health.cells.avgV, 3)!,
        dMv: Math.round(health.cells.deltaMv),
        stdMv: round(health.cells.stdMv, 1)!,
        lowNo: health.cells.uniform ? undefined : health.cells.minNo,
      })
    : battery.cellVoltageMinV !== undefined && battery.cellVoltageMaxV !== undefined
      ? omitUndefined({
          n: battery.cellCountExpected ?? 0,
          minV: round(battery.cellVoltageMinV, 3)!,
          maxV: round(battery.cellVoltageMaxV, 3)!,
          avgV: round((battery.cellVoltageMinV + battery.cellVoltageMaxV) / 2, 3)!,
          dMv: Math.round((battery.cellVoltageMaxV - battery.cellVoltageMinV) * 1000),
          stdMv: 0,
          lowNo: battery.cellVoltageMinNo,
        })
      : undefined;

  const tempsArr = report.moduleTempsC;
  const minC = tempsArr.length >= 2 ? Math.min(...tempsArr) : battery.tempMinC;
  const maxC = tempsArr.length >= 2 ? Math.max(...tempsArr) : battery.tempMaxC;
  const tempsObj = omitUndefined({
    minC: round(minC, 1),
    maxC: round(maxC, 1),
    spreadC: minC !== undefined && maxC !== undefined ? round(maxC - minC, 1) : undefined,
    inletC: round(battery.tempInletC, 1),
  });

  const dcFactor = health.factors.find((f) => f.id === 'fastCharge');
  const useObj = omitUndefined({
    cyc: round(health.equivalentCycles, 0),
    chgKwh: round(counters.chargedKwh, 0),
    disKwh: round(counters.dischargedKwh, 0),
    acKwh: round(counters.acChargedKwh, 0),
    dcKwh: round(counters.dcChargedKwh, 0),
    dcSharePct: dcFactor ? round(dcFactor.value, 1) : undefined,
    acCnt: counters.acChargeCount,
    dcCnt: counters.dcChargeCount,
  });

  const dtcs = report.dtcs.slice(0, 12).map((d) => ({ c: d.code, s: d.status }));
  const flags = health.factors
    .filter((f) => f.state === 'watch' || f.state === 'bad')
    .map((f) => ({ id: f.id, val: round(f.value, 1) ?? f.value, u: f.unit, st: f.state }));

  return omitUndefined({
    veh,
    soh,
    pack: Object.keys(packObj).length > 0 ? packObj : undefined,
    cells,
    temps: Object.keys(tempsObj).length > 0 ? tempsObj : undefined,
    use: Object.keys(useObj).length > 0 ? useObj : undefined,
    dtcs: dtcs.length > 0 ? dtcs : undefined,
    flags: flags.length > 0 ? flags : undefined,
  });
}

/**
 * Healthy packs at 99-100% SOH without fault codes or severe imbalance/safety warnings
 * get a fast deterministic local verdict with zero Gemini API token spend.
 */
export function isPredefinedHealthyPackEligible(report: ScanReport, health: Assessment = assess(report)): boolean {
  if (health.sohPct === null || health.sohPct < 99) return false;
  if (health.verdict === 'check' || health.verdict === 'unknown') return false;
  if (report.dtcs.length > 0) return false;
  if (health.factors.some((f) => f.state === 'bad')) return false;
  const spreadMv =
    health.cells?.deltaMv ??
    (report.battery.cellVoltageMaxV !== undefined && report.battery.cellVoltageMinV !== undefined
      ? (report.battery.cellVoltageMaxV - report.battery.cellVoltageMinV) * 1000
      : null);
  if (spreadMv !== null && spreadMv > 45) return false;
  return true;
}

export function buildPredefinedHealthyAnalysis(
  report: ScanReport,
  health: Assessment,
  locale: Locale,
): AiReportAnalysis {
  const carName = [report.vehicle.make, report.vehicle.model, report.vehicle.year].filter(Boolean).join(' ') || report.meta.profileId;
  const sohStr = (health.sohPct ?? 100).toFixed(1);
  const deltaMv =
    health.cells?.deltaMv ??
    (report.battery.cellVoltageMaxV !== undefined && report.battery.cellVoltageMinV !== undefined
      ? (report.battery.cellVoltageMaxV - report.battery.cellVoltageMinV) * 1000
      : null);
  const usable = report.battery.nominalFullKwh;
  const ref = health.referenceKwh ?? report.vehicle.nominalCapacityKwh;
  const dcFactor = health.factors.find((f) => f.id === 'fastCharge');
  const tempFactor = health.factors.find((f) => f.id === 'temperature');

  if (locale === 'ro') {
    const strengths: string[] = [
      `Capacitatea rămasă este practic la nivel de fabrică (${sohStr}% SOH${usable && ref ? `, ${usable.toFixed(1)} din ${ref.toFixed(1)} kWh` : ''}).`,
      deltaMv !== null
        ? `Echilibru foarte bun între celule (${Math.round(deltaMv)} mV diferență max-min), fără semne de celulă slabă izolată.`
        : 'Nu au fost detectate coduri de eroare (DTC) sau alerte pe sistemul de înaltă tensiune.',
    ];
    if (tempFactor && tempFactor.state === 'good') {
      strengths.push(`Răcire uniformă între module (${tempFactor.value.toFixed(1)} °C diferență termică).`);
    }

    const watchouts: string[] = [];
    if (dcFactor && dcFactor.value > 60) {
      watchouts.push(`Ponderea încărcărilor rapide DC este ridicată (${dcFactor.value.toFixed(0)}%) — pe termen lung poate accelera uzura.`);
    } else if (report.battery.charging === 'charging') {
      watchouts.push('Măsurătoarea a fost realizată în timpul încărcării; diferența de tensiune între celule poate fi ușor mai mare decât în repaus.');
    } else {
      watchouts.push('La baterii foarte noi (99–100%), rezerva superioară a BMS-ului poate masca primele 1–2% de uzură chimică.');
    }

    const recommendations: string[] = [
      'Menține încărcarea zilnică în intervalul 20–80% și folosește încărcarea AC acasă ori de câte ori este posibil.',
      ...(report.vehicle.chemistry?.toLowerCase().includes('lfp')
        ? ['Pentru chimie LFP, efectuează o încărcare completă până la 100% o dată la 1–2 săptămâni pentru calibrarea BMS.']
        : ['Evită staționarea îndelungată cu bateria la 100% sau sub 10% în zile foarte calde.']),
      'Repetă o scanare OBD anual sau înaintea ieșirii din garanție pentru a urmări curba de degradare.',
    ];

    return {
      source: 'predefined',
      model: null,
      zeroApiTokens: true,
      locale: 'ro',
      verdict: health.verdict,
      sohPct: health.sohPct,
      headline: `${carName}: pachet HV în stare excelentă (${sohStr}% SOH)`,
      summary: `Bateria acestui ${carName} păstrează ${sohStr}% din capacitatea de referință, fără coduri de eroare sau abateri termice ori de tensiune. Deoarece rezultatul confirmă o stare practic de fabrică (99–100%), verdictul a fost generat local fără apel AI.`,
      strengths,
      watchouts,
      recommendations,
      resaleNote: 'Argument excelent la revânzare: capacitate de 99–100% fără erori BMS, ideal de atașat printr-un pașaport de baterie.',
      generatedAt: new Date().toISOString(),
    };
  }

  const strengths: string[] = [
    `Near-factory capacity retention at ${sohStr}% SOH${usable && ref ? ` (${usable.toFixed(1)} of ${ref.toFixed(1)} kWh reference)` : ''}.`,
    deltaMv !== null
      ? `Tight cell voltage balance (${Math.round(deltaMv)} mV pack spread) with no weak-brick outlier.`
      : 'Zero diagnostic trouble codes (DTCs) or high-voltage safety warnings reported.',
  ];
  if (tempFactor && tempFactor.state === 'good') {
    strengths.push(`Uniform module thermal profile (${tempFactor.value.toFixed(1)} °C max spread).`);
  }

  const watchouts: string[] = [];
  if (dcFactor && dcFactor.value > 60) {
    watchouts.push(`DC fast-charging share is elevated (${dcFactor.value.toFixed(0)}%); keeping daily charging on AC helps preserve this 99%+ baseline.`);
  } else if (report.battery.charging === 'charging') {
    watchouts.push('Captured while actively charging; resting cell voltage spread may appear slightly tighter.');
  } else {
    watchouts.push('On 99–100% SOH packs, upper BMS buffer margins can mask the very first ~1% of early chemical ageing.');
  }

  const recommendations: string[] = [
    'Use 20–80% daily charging windows and AC charging when rapid turnaround is not needed.',
    ...(report.vehicle.chemistry?.toLowerCase().includes('lfp')
      ? ['For LFP chemistry, charge to 100% every 1–2 weeks so the BMS stays calibrated.']
      : ['Avoid leaving the car parked above 90% SOC in hot ambient weather for multiple days.']),
    'Re-scan once a year to keep a verified SOH trend in your vehicle history.',
  ];

  return {
    source: 'predefined',
    model: null,
    zeroApiTokens: true,
    locale: 'en',
    verdict: health.verdict,
    sohPct: health.sohPct,
    headline: `${carName}: near-factory HV pack (${sohStr}% SOH)`,
    summary: `This ${carName} retains ${sohStr}% SOH with zero fault codes and normal pack balance. Because telemetry sits in the 99–100% healthy tier, this expert verdict was served locally with zero AI API token usage.`,
    strengths,
    watchouts,
    recommendations,
    resaleNote: 'Strong resale asset: 99–100% SOH with clean BMS diagnostics makes an ideal verified battery passport.',
    generatedAt: new Date().toISOString(),
  };
}

const SYSTEM_INSTRUCTION =
  'You are an EV high-voltage battery diagnostic specialist. Analyze ONLY the supplied compact telemetry JSON—never invent numbers or cite unprovided sensors. Be concise and practical. Return strictly matching JSON with short clear bullet strings (headline <= 12 words, summary <= 50 words, 2-3 strengths, 1-3 watchouts, 2-3 recommendations, resaleNote <= 28 words).';

const AI_ANALYSIS_RESPONSE_SCHEMA = {
  type: 'object',
  properties: {
    headline: { type: 'string' },
    summary: { type: 'string' },
    strengths: { type: 'array', items: { type: 'string' } },
    watchouts: { type: 'array', items: { type: 'string' } },
    recommendations: { type: 'array', items: { type: 'string' } },
    resaleNote: { type: 'string' },
  },
  required: ['headline', 'summary', 'strengths', 'watchouts', 'recommendations', 'resaleNote'],
};

const AiModelOutputSchema = z.object({
  headline: z.string().trim().min(3).max(160),
  summary: z.string().trim().min(10).max(600),
  strengths: z.array(z.string().trim().min(2).max(220)).min(1).max(4),
  watchouts: z.array(z.string().trim().min(2).max(220)).min(1).max(4),
  recommendations: z.array(z.string().trim().min(2).max(220)).min(1).max(4),
  resaleNote: z.string().trim().min(5).max(280),
});

export type AiModelGenerator = (params: {
  locale: Locale;
  digest: CompactDiagnosticDigest;
  digestJson: string;
}) => Promise<z.infer<typeof AiModelOutputSchema>>;

export interface ReportAiAnalyzer {
  analyze(report: ScanReport, localeOverride?: Locale): Promise<AiReportAnalysis>;
  cacheSize(): number;
}

function defaultGeminiGenerator(): AiModelGenerator {
  let cachedClient: GoogleGenAI | null = null;
  let cachedKey = '';

  return async ({ locale, digestJson }) => {
    const apiKey = (process.env.GEMINI_API_KEY ?? '').trim();
    if (!apiKey) {
      throw new AiAnalysisError(503, 'ai_not_configured', 'GEMINI_API_KEY is not configured on the server.');
    }
    if (!cachedClient || cachedKey !== apiKey) {
      cachedClient = new GoogleGenAI({
        apiKey,
        httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
      });
      cachedKey = apiKey;
    }

    const langDirective = locale === 'ro' ? 'Răspunde strict în limba română.' : 'Respond strictly in English.';

    try {
      const interaction = await cachedClient.interactions.create({
        model: AI_REPORT_MODEL,
        input: `${langDirective} Telemetry:${digestJson}`,
        system_instruction: SYSTEM_INSTRUCTION,
        generation_config: { thinking_level: 'minimal' },
        store: false,
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: AI_ANALYSIS_RESPONSE_SCHEMA,
        },
      });

      const rawText = interaction.output_text?.trim();
      if (!rawText) {
        throw new AiAnalysisError(502, 'ai_empty_response', 'AI model returned an empty analysis response.');
      }
      const parsedJson = JSON.parse(rawText) as unknown;
      const validated = AiModelOutputSchema.safeParse(parsedJson);
      if (!validated.success) {
        throw new AiAnalysisError(502, 'ai_invalid_response', 'AI model returned malformed analysis JSON.');
      }
      return validated.data;
    } catch (error) {
      if (error instanceof AiAnalysisError) throw error;
      const errObj = error as { status?: number; message?: string };
      const status = typeof errObj?.status === 'number' ? errObj.status : 502;
      if (status === 429) {
        throw new AiAnalysisError(429, 'ai_rate_limited', 'AI analysis quota or rate limit reached. Please retry shortly.');
      }
      if (status === 401 || status === 403) {
        throw new AiAnalysisError(503, 'ai_auth_error', 'AI service authentication failed on the server.');
      }
      throw new AiAnalysisError(502, 'ai_unavailable', errObj?.message || 'AI service request failed.');
    }
  };
}

export function createReportAiAnalyzer(options: { generate?: AiModelGenerator } = {}): ReportAiAnalyzer {
  const generate = options.generate ?? defaultGeminiGenerator();
  const cache = new Map<string, { analysis: AiReportAnalysis; expiresAt: number }>();
  const inflight = new Map<string, Promise<AiReportAnalysis>>();

  const pruneCache = (now: number) => {
    for (const [k, entry] of cache.entries()) {
      if (entry.expiresAt <= now) cache.delete(k);
    }
    while (cache.size >= CACHE_MAX_ENTRIES) {
      const oldestKey = cache.keys().next().value;
      if (!oldestKey) break;
      cache.delete(oldestKey);
    }
  };

  return {
    cacheSize: () => cache.size,

    async analyze(report: ScanReport, localeOverride?: Locale): Promise<AiReportAnalysis> {
      const locale: Locale = localeOverride ?? report.meta.locale;
      const health = assess(report);

      // 1. Pre-defined zero-token verdict for healthy 99-100% SOH packs
      if (isPredefinedHealthyPackEligible(report, health)) {
        return buildPredefinedHealthyAnalysis(report, health, locale);
      }

      // 2. Compact privacy-preserving JSON digest
      const digest = buildCompactDiagnosticDigest(report, health);
      const digestJson = JSON.stringify(digest);
      const cacheKey = createHash('sha256').update(`${locale}|${digestJson}`).digest('hex');

      const now = Date.now();
      const cached = cache.get(cacheKey);
      if (cached && cached.expiresAt > now) {
        // Refresh insertion order (LRU)
        cache.delete(cacheKey);
        cache.set(cacheKey, cached);
        return {
          ...cached.analysis,
          source: 'cache',
          zeroApiTokens: true,
        };
      }

      // 3. Deduplicate concurrent identical requests
      const existingPromise = inflight.get(cacheKey);
      if (existingPromise) {
        const res = await existingPromise;
        return { ...res, source: 'cache', zeroApiTokens: true };
      }

      const task = (async (): Promise<AiReportAnalysis> => {
        const generated = await generate({ locale, digest, digestJson });
        const analysis: AiReportAnalysis = {
          source: 'gemini',
          model: AI_REPORT_MODEL,
          zeroApiTokens: false,
          locale,
          verdict: health.verdict,
          sohPct: health.sohPct,
          headline: generated.headline,
          summary: generated.summary,
          strengths: generated.strengths,
          watchouts: generated.watchouts,
          recommendations: generated.recommendations,
          resaleNote: generated.resaleNote,
          generatedAt: new Date().toISOString(),
        };
        pruneCache(Date.now());
        cache.set(cacheKey, { analysis, expiresAt: Date.now() + CACHE_TTL_MS });
        return analysis;
      })();

      inflight.set(cacheKey, task);
      try {
        return await task;
      } finally {
        inflight.delete(cacheKey);
      }
    },
  };
}
