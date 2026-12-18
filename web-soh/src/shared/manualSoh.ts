/**
 * Physics-grounded Manual Battery SOH Estimation engine.
 *
 * Designed for EV owners without an OBD-II adapter: fuses charging-session
 * energy measurements (accounting for AC/DC conversion losses, ambient thermal
 * overhead, auxiliary climate loads, high-SOC balancing taper, SOC rounding
 * quantization, and robust outlier damping) with optional trip consumption,
 * onboard BMS menu usable kWh, and full-charge range corroboration.
 */
import { z } from 'zod';
import type { Verdict } from './health.js';
import { getProfileInfo } from './profiles.js';

export const MANUAL_ESTIMATE_MAX_SESSIONS = 15;
export const MANUAL_MEDIA_MAX_PER_SESSION = 3;
export const MANUAL_MEDIA_MAX_FILE_BYTES = 1_500_000; // 1.5 MB per file
export const MANUAL_MEDIA_MAX_TOTAL_BYTES = 12_000_000; // 12 MB across all sessions

export const MANUAL_MEDIA_ALLOWED_MIME = ['image/png', 'image/jpeg', 'image/webp', 'application/pdf'] as const;
export type ManualMediaMime = (typeof MANUAL_MEDIA_ALLOWED_MIME)[number];

export const SAFE_MANUAL_MEDIA_DATA_URL_RE = /^data:(image\/(?:png|jpeg|webp)|application\/pdf);base64,([A-Za-z0-9+/]+={0,2})$/;

export const CHARGER_TYPES = ['ac_portable', 'ac_wallbox', 'dc_fast'] as const;
export type ChargerType = (typeof CHARGER_TYPES)[number];

export const ENERGY_SOURCES = ['charger_meter', 'car_net'] as const;
export type EnergySource = (typeof ENERGY_SOURCES)[number];

export const CHEMISTRIES = ['nmc', 'nca', 'lfp', 'unknown'] as const;
export type BatteryChemistry = (typeof CHEMISTRIES)[number];

export interface SessionMediaItem {
  id: string;
  name: string;
  mimeType: ManualMediaMime;
  sizeBytes: number;
  dataUrl: string;
}

export interface ManualChargingSession {
  id: string;
  label?: string;
  date?: string;
  chargerType: ChargerType;
  energySource: EnergySource;
  startSocPct: number;
  endSocPct: number;
  energyKwh: number;
  ambientTempC?: number | null;
  powerKw?: number | null;
  durationMin?: number | null;
  climateOrPreconditioningOn?: boolean;
  media?: SessionMediaItem[];
}

export interface ManualVehicleInput {
  profileId?: string;
  customName?: string;
  vin?: string | null;
  year?: number | null;
  originalUsableKwh: number;
  chemistry?: BatteryChemistry;
  vehicleAgeYears?: number | null;
  odometerKm?: number | null;
  originalRatedRangeKm?: number | null;
}

export interface ManualCorroborationInput {
  bmsDisplayedUsableKwh?: number | null;
  fullChargeRangeKm?: number | null;
  tripDistanceKm?: number | null;
  tripConsumptionKwhPer100km?: number | null;
  tripSocUsedPct?: number | null;
}

export interface ManualEstimateInput {
  vehicle: ManualVehicleInput;
  sessions: ManualChargingSession[];
  corroboration?: ManualCorroborationInput;
}

export function decodeDataUrlByteSize(dataUrl: string): { mimeType: ManualMediaMime; byteLength: number } | null {
  const match = SAFE_MANUAL_MEDIA_DATA_URL_RE.exec(dataUrl);
  if (!match) return null;
  const mime = match[1] as ManualMediaMime;
  const b64 = match[2]!;
  let padding = 0;
  if (b64.endsWith('==')) padding = 2;
  else if (b64.endsWith('=')) padding = 1;
  const byteLength = Math.floor((b64.length * 3) / 4) - padding;
  if (byteLength <= 0) return null;
  return { mimeType: mime, byteLength };
}

export const SessionMediaSchema = z
  .strictObject({
    id: z.string().trim().min(1).max(64),
    name: z.string().trim().min(1).max(160),
    mimeType: z.enum(MANUAL_MEDIA_ALLOWED_MIME),
    sizeBytes: z.number().int().min(1).max(MANUAL_MEDIA_MAX_FILE_BYTES),
    // Base64 overhead is ~4/3x binary limit plus small header prefix.
    dataUrl: z.string().min(32).max(2_200_000),
  })
  .superRefine((item, ctx) => {
    const decoded = decodeDataUrlByteSize(item.dataUrl);
    if (!decoded) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['dataUrl'],
        message: 'Media must be a valid base64 PNG, JPEG, WebP, or PDF file.',
      });
      return;
    }
    if (decoded.mimeType !== item.mimeType) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['mimeType'],
        message: 'Media MIME type does not match payload header.',
      });
    }
    if (decoded.byteLength > MANUAL_MEDIA_MAX_FILE_BYTES) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['sizeBytes'],
        message: `Media file exceeds the ${Math.round(MANUAL_MEDIA_MAX_FILE_BYTES / 1000)} KB limit.`,
      });
    }
  });

export const ManualChargingSessionSchema = z
  .strictObject({
    id: z.string().trim().min(1).max(64),
    label: z.string().trim().max(80).optional(),
    date: z.string().trim().max(32).optional(),
    chargerType: z.enum(CHARGER_TYPES),
    energySource: z.enum(ENERGY_SOURCES),
    startSocPct: z.number().min(0).max(99),
    endSocPct: z.number().min(1).max(100),
    energyKwh: z.number().min(0.2).max(250),
    ambientTempC: z.number().min(-40).max(60).nullish(),
    powerKw: z.number().min(0.5).max(500).nullish(),
    durationMin: z.number().min(1).max(4320).nullish(),
    climateOrPreconditioningOn: z.boolean().optional(),
    media: z.array(SessionMediaSchema).max(MANUAL_MEDIA_MAX_PER_SESSION).optional(),
  })
  .superRefine((session, ctx) => {
    if (session.endSocPct <= session.startSocPct) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['endSocPct'],
        message: 'End SOC % must be greater than start SOC %.',
      });
    }
  });

export const ManualEstimateInputSchema = z
  .strictObject({
    vehicle: z.strictObject({
      profileId: z.string().trim().max(40).optional(),
      customName: z.string().trim().max(100).optional(),
      vin: z
        .string()
        .trim()
        .toUpperCase()
        .regex(/^[A-HJ-NPR-Z0-9]{17}$/)
        .nullish()
        .or(z.literal('')),
      year: z.number().int().min(1990).max(2100).nullish(),
      originalUsableKwh: z.number().min(5).max(250),
      chemistry: z.enum(CHEMISTRIES).optional(),
      vehicleAgeYears: z.number().min(0).max(35).nullish(),
      odometerKm: z.number().min(0).max(2_000_000).nullish(),
      originalRatedRangeKm: z.number().min(40).max(1500).nullish(),
    }),
    sessions: z.array(ManualChargingSessionSchema).min(0).max(MANUAL_ESTIMATE_MAX_SESSIONS),
    corroboration: z
      .strictObject({
        bmsDisplayedUsableKwh: z.number().min(1).max(250).nullish(),
        fullChargeRangeKm: z.number().min(20).max(1500).nullish(),
        tripDistanceKm: z.number().min(1).max(10000).nullish(),
        tripConsumptionKwhPer100km: z.number().min(5).max(60).nullish(),
        tripSocUsedPct: z.number().min(1).max(100).nullish(),
      })
      .optional(),
  })
  .superRefine((data, ctx) => {
    let totalMediaBytes = 0;
    for (let i = 0; i < data.sessions.length; i++) {
      for (const item of data.sessions[i]?.media ?? []) {
        const decoded = decodeDataUrlByteSize(item.dataUrl);
        totalMediaBytes += decoded?.byteLength ?? item.sizeBytes;
      }
    }
    if (totalMediaBytes > MANUAL_MEDIA_MAX_TOTAL_BYTES) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['sessions'],
        message: 'Combined charging session media size exceeds the 12 MB limit.',
      });
    }
  });

export type ConfidenceLevel = 'high' | 'moderate' | 'low';

export type ManualWarningCode =
  | 'no_valid_signals'
  | 'small_soc_delta_noise'
  | 'implausible_high_capacity_check_trim'
  | 'cold_weather_loss_variance'
  | 'all_sessions_dc_fast'
  | 'signal_divergence'
  | 'single_session_only';

export type ConfidenceTipCode =
  | 'add_wide_soc_session'
  | 'add_second_session'
  | 'use_ac_wallbox_session'
  | 'specify_ambient_temp'
  | 'add_trip_or_range_corroboration';

export interface SessionAnalysis {
  id: string;
  label: string;
  date: string | null;
  chargerType: ChargerType;
  energySource: EnergySource;
  deltaSocPct: number;
  grossEnergyKwh: number;
  netEnergyKwh: number;
  lossKwh: number;
  efficiencyPct: number;
  impliedCapacityKwh: number | null;
  impliedSohPct: number | null;
  quantizationErrorPct: number;
  reliabilityWeight: number;
  normalizedSharePct: number;
  valid: boolean;
  invalidReason?: 'min_soc_delta' | 'implausible_capacity';
  isOutlier: boolean;
  mediaCount: number;
}

export interface SignalContribution {
  id: 'charging' | 'bms_menu' | 'trip' | 'range';
  sohPct: number;
  sigmaPct: number;
  weightPct: number;
}

export interface AgeMileageBenchmark {
  expectedMidPct: number;
  expectedMinPct: number;
  expectedMaxPct: number;
  deltaFromExpectedPct: number | null;
  standing: 'above_average' | 'typical' | 'below_average' | 'unknown';
  estimatedLifetimeCycles: number | null;
  annualFadeRatePct: number | null;
  estimatedYearsToWarrantyFloor: number | null;
}

export interface ChargingSummaryMetrics {
  sessionCount: number;
  validSessionCount: number;
  outlierCount: number;
  totalGrossEnergyKwh: number;
  totalNetEnergyKwh: number;
  totalEstimatedLossKwh: number;
  avgEfficiencyPct: number | null;
  acSessions: number;
  dcSessions: number;
  dcSharePct: number | null;
  avgTempC: number | null;
  attachedMediaCount: number;
  totalMediaBytes: number;
}

export interface ManualEstimateResult {
  estimatedSohPct: number | null;
  rawEstimatedSohPct: number | null;
  confidenceLowPct: number | null;
  confidenceHighPct: number | null;
  marginPct: number | null;
  confidenceLevel: ConfidenceLevel;
  confidenceScore: number;
  verdict: Verdict;
  originalUsableKwh: number;
  estimatedUsableKwh: number | null;
  capacityLossKwh: number | null;
  capacityLossPct: number | null;
  warrantyThresholdPct: number;
  warrantyHeadroomPct: number | null;
  estimatedRealRangeKm: number | null;
  vehicleLabel: string;
  chemistry: BatteryChemistry;
  chargingSummary: ChargingSummaryMetrics;
  sessionResults: SessionAnalysis[];
  signalsBreakdown: SignalContribution[];
  benchmark: AgeMileageBenchmark | null;
  warnings: ManualWarningCode[];
  confidenceTips: ConfidenceTipCode[];
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

export function normalizeManualChemistry(raw: string | null | undefined, profileId?: string | null): BatteryChemistry {
  const s = (raw ?? '').toLowerCase();
  if (s.includes('lfp') || s.includes('lithium iron') || s.includes('lifepo')) return 'lfp';
  if (s.includes('nca')) return 'nca';
  if (s.includes('nmc') || s.includes('ncm') || s.includes('li-ion')) return 'nmc';
  return inferChemistry(profileId ?? undefined);
}

export function buildManualVehicleKey(v: {
  vin?: string | null;
  profileId?: string | null;
  customName?: string | null;
}): string {
  const vin = v.vin?.trim().toUpperCase();
  if (vin && /^[A-HJ-NPR-Z0-9]{17}$/.test(vin)) return `vin:${vin}`;
  const prof = (v.profileId || 'custom').trim().toLowerCase();
  const label = (v.customName || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  return `manual:${prof}:${label || 'ev'}`;
}

function inferChemistry(profileId: string | undefined, requested?: BatteryChemistry): BatteryChemistry {
  if (requested && requested !== 'unknown') return requested;
  if (profileId === 'tesla-sx') return 'nca';
  if (profileId === 'byd') return 'lfp';
  if (profileId === 'hyundai-kia' || profileId === 'vw-ev' || profileId === 'nissan-leaf' || profileId === 'renault-ev') {
    return 'nmc';
  }
  return requested ?? 'unknown';
}

function weightedMedian(items: Array<{ value: number; weight: number }>): number {
  if (items.length === 0) return 0;
  const sorted = [...items].sort((a, b) => a.value - b.value);
  const totalWeight = sorted.reduce((acc, item) => acc + item.weight, 0);
  if (totalWeight <= 0) return sorted[Math.floor(sorted.length / 2)]!.value;
  let running = 0;
  for (const item of sorted) {
    running += item.weight;
    if (running >= totalWeight / 2) return item.value;
  }
  return sorted[sorted.length - 1]!.value;
}

function computeSessionEfficiency(
  session: ManualChargingSession,
  chemistry: BatteryChemistry,
): { netEnergyKwh: number; efficiencyPct: number; coldPenaltyApplied: boolean } {
  if (session.energySource === 'car_net') {
    // Net battery energy already excludes wallbox/charger conversion overhead;
    // keep a small internal ohmic / Coulombic correction only.
    const eta = session.chargerType === 'dc_fast' ? 0.982 : 0.99;
    const netEnergyKwh = Math.max(0.05, session.energyKwh * eta);
    return { netEnergyKwh, efficiencyPct: eta * 100, coldPenaltyApplied: false };
  }

  let eta: number;
  if (session.chargerType === 'ac_portable') {
    eta = 0.855;
    if (session.powerKw && session.powerKw >= 3.0) eta = 0.875;
  } else if (session.chargerType === 'ac_wallbox') {
    if (session.powerKw && session.powerKw < 4.5) eta = 0.87;
    else if (session.powerKw && session.powerKw <= 8.0) eta = 0.898;
    else eta = 0.916;
  } else {
    // DC fast: onboard AC/DC bypassed; cable, thermal cooling & DC switching losses remain.
    eta = session.powerKw && session.powerKw >= 150 ? 0.925 : 0.94;
  }

  let coldPenaltyApplied = false;
  if (typeof session.ambientTempC === 'number' && Number.isFinite(session.ambientTempC)) {
    const temp = session.ambientTempC;
    if (temp < 12) {
      const coldScale = chemistry === 'lfp' ? 1.18 : 1.0;
      const penalty = Math.min(0.11, (12 - Math.max(-20, temp)) * 0.0034 * coldScale);
      eta -= penalty;
      if (temp < 6) coldPenaltyApplied = true;
    } else if (temp > 32) {
      const penalty = Math.min(0.05, (Math.min(50, temp) - 32) * 0.0025);
      eta -= penalty;
    }
  }

  // Cell balancing bleed energy when topping up above 95% SOC on AC.
  if (session.chargerType !== 'dc_fast' && session.endSocPct >= 95) {
    eta *= 0.985;
  }

  let auxDrawKwh = 0;
  if (session.climateOrPreconditioningOn) {
    if (typeof session.durationMin === 'number' && session.durationMin > 0) {
      auxDrawKwh = Math.min(session.energyKwh * 0.2, 2.0 * (session.durationMin / 60));
    } else {
      eta -= 0.04;
    }
  }

  eta = clamp(eta, 0.65, 0.97);
  const netEnergyKwh = Math.max(0.05, session.energyKwh * eta - auxDrawKwh);
  const effectiveEtaPct = clamp((netEnergyKwh / Math.max(0.05, session.energyKwh)) * 100, 50, 99.5);
  return { netEnergyKwh, efficiencyPct: effectiveEtaPct, coldPenaltyApplied };
}

function baseVerdict(sohPct: number): Verdict {
  if (sohPct >= 90) return 'excellent';
  if (sohPct >= 80) return 'good';
  if (sohPct >= 70) return 'fair';
  return 'poor';
}

export function estimateManualBatterySoh(input: ManualEstimateInput): ManualEstimateResult {
  const originalUsableKwh = Number(input.vehicle.originalUsableKwh);
  const chemistry = inferChemistry(input.vehicle.profileId, input.vehicle.chemistry);
  const profile = input.vehicle.profileId && input.vehicle.profileId !== 'custom' ? getProfileInfo(input.vehicle.profileId) : undefined;
  const vehicleLabel =
    input.vehicle.customName?.trim() ||
    (profile ? (profile.make === 'Any' ? profile.name : `${profile.make} — ${profile.name}`) : 'Custom EV');

  const warnings = new Set<ManualWarningCode>();
  const tips = new Set<ConfidenceTipCode>();

  let totalGross = 0;
  let totalNet = 0;
  let acSessions = 0;
  let dcSessions = 0;
  let attachedMediaCount = 0;
  let totalMediaBytes = 0;
  let tempSum = 0;
  let tempCount = 0;
  let hasTempMissing = false;
  let hasAnySmallDelta = false;
  let hasColdSession = false;

  const preliminary = input.sessions.map((session, idx): SessionAnalysis => {
    const deltaSocPct = round1(session.endSocPct - session.startSocPct);
    const { netEnergyKwh, efficiencyPct, coldPenaltyApplied } = computeSessionEfficiency(session, chemistry);
    const lossKwh = Math.max(0, session.energyKwh - netEnergyKwh);
    const mediaList = session.media ?? [];
    attachedMediaCount += mediaList.length;
    for (const m of mediaList) {
      totalMediaBytes += m.sizeBytes;
    }

    if (session.chargerType === 'dc_fast') dcSessions += 1;
    else acSessions += 1;

    if (typeof session.ambientTempC === 'number' && Number.isFinite(session.ambientTempC)) {
      tempSum += session.ambientTempC;
      tempCount += 1;
    } else {
      hasTempMissing = true;
    }
    if (coldPenaltyApplied) hasColdSession = true;

    totalGross += session.energyKwh;
    totalNet += netEnergyKwh;

    if (deltaSocPct < 5) {
      hasAnySmallDelta = true;
      return {
        id: session.id,
        label: session.label?.trim() || `#${idx + 1}`,
        date: session.date?.trim() || null,
        chargerType: session.chargerType,
        energySource: session.energySource,
        deltaSocPct,
        grossEnergyKwh: round1(session.energyKwh),
        netEnergyKwh: round1(netEnergyKwh),
        lossKwh: round1(lossKwh),
        efficiencyPct: round1(efficiencyPct),
        impliedCapacityKwh: null,
        impliedSohPct: null,
        quantizationErrorPct: 99,
        reliabilityWeight: 0,
        normalizedSharePct: 0,
        valid: false,
        invalidReason: 'min_soc_delta',
        isOutlier: false,
        mediaCount: mediaList.length,
      };
    }

    if (deltaSocPct < 15) {
      hasAnySmallDelta = true;
    }

    const impliedCapacityKwh = netEnergyKwh / (deltaSocPct / 100);
    const rawSohPct = (impliedCapacityKwh / originalUsableKwh) * 100;
    const plausible = rawSohPct >= 30 && rawSohPct <= 125;

    const socErrPct = (1.35 / Math.max(5, deltaSocPct)) * clamp(rawSohPct, 40, 115);
    const effErrPct = (session.energySource === 'charger_meter' ? 0.032 : 0.012) * clamp(rawSohPct, 40, 115);
    const quantizationErrorPct = Math.sqrt(socErrPct * socErrPct + effErrPct * effErrPct);

    const spanFactor = Math.pow(clamp((deltaSocPct - 4) / 56, 0.06, 1.0), 1.35);
    const sourceFactor = session.energySource === 'car_net' ? 1.0 : 0.84;
    const chargerFactor = session.chargerType === 'ac_wallbox' ? 1.0 : session.chargerType === 'dc_fast' ? 0.88 : 0.78;
    const tempFactor =
      typeof session.ambientTempC === 'number'
        ? session.ambientTempC >= 10 && session.ambientTempC <= 32
          ? 1.0
          : 0.78
        : 0.92;
    const climateFactor = session.climateOrPreconditioningOn && session.energySource === 'charger_meter' ? 0.84 : 1.0;

    const reliabilityWeight = plausible ? spanFactor * sourceFactor * chargerFactor * tempFactor * climateFactor : 0;

    return {
      id: session.id,
      label: session.label?.trim() || `#${idx + 1}`,
      date: session.date?.trim() || null,
      chargerType: session.chargerType,
      energySource: session.energySource,
      deltaSocPct,
      grossEnergyKwh: round1(session.energyKwh),
      netEnergyKwh: round1(netEnergyKwh),
      lossKwh: round1(lossKwh),
      efficiencyPct: round1(efficiencyPct),
      impliedCapacityKwh: round1(impliedCapacityKwh),
      impliedSohPct: round1(rawSohPct),
      quantizationErrorPct: round1(quantizationErrorPct),
      reliabilityWeight,
      normalizedSharePct: 0,
      valid: plausible,
      invalidReason: plausible ? undefined : 'implausible_capacity',
      isOutlier: false,
      mediaCount: mediaList.length,
    };
  });

  const validSessions = preliminary.filter((s) => s.valid && s.impliedSohPct !== null && s.reliabilityWeight > 0);

  // Robust outlier detection when >= 3 valid sessions exist.
  if (validSessions.length >= 3) {
    const med = weightedMedian(validSessions.map((s) => ({ value: s.impliedSohPct!, weight: s.reliabilityWeight })));
    const absDevs = validSessions.map((s) => ({ value: Math.abs(s.impliedSohPct! - med), weight: s.reliabilityWeight }));
    const mad = weightedMedian(absDevs);
    const threshold = Math.max(9.0, 2.5 * Math.max(2.2, mad));
    for (const s of validSessions) {
      if (Math.abs(s.impliedSohPct! - med) > threshold) {
        s.isOutlier = true;
        s.reliabilityWeight *= 0.15;
      }
    }
  }

  const totalSessionWeight = validSessions.reduce((acc, s) => acc + s.reliabilityWeight, 0);
  for (const s of validSessions) {
    s.normalizedSharePct = totalSessionWeight > 0 ? round1((s.reliabilityWeight / totalSessionWeight) * 100) : 0;
  }

  const rawSignals: Array<{ id: SignalContribution['id']; sohPct: number; sigmaPct: number }> = [];

  if (validSessions.length > 0 && totalSessionWeight > 0) {
    const chargingSoh =
      validSessions.reduce((acc, s) => acc + s.impliedSohPct! * s.reliabilityWeight, 0) / totalSessionWeight;
    // Propagate individual errors + cross-session dispersion.
    const varWithin =
      validSessions.reduce((acc, s) => acc + Math.pow(s.reliabilityWeight * s.quantizationErrorPct, 2), 0) /
      (totalSessionWeight * totalSessionWeight);
    const dispersion =
      validSessions.length > 1
        ? validSessions.reduce((acc, s) => acc + s.reliabilityWeight * Math.pow(s.impliedSohPct! - chargingSoh, 2), 0) /
          totalSessionWeight
        : 0;
    // Floor sigma reflects systematic meter/efficiency uncertainty when only 1 session exists.
    const singlePenalty = validSessions.length === 1 ? 1.8 : 0.7;
    const chargingSigma = clamp(Math.sqrt(varWithin + dispersion * 0.5 + singlePenalty * singlePenalty), 1.1, 14.0);
    rawSignals.push({ id: 'charging', sohPct: chargingSoh, sigmaPct: chargingSigma });
  }

  const cor = input.corroboration;
  if (typeof cor?.bmsDisplayedUsableKwh === 'number' && cor.bmsDisplayedUsableKwh > 1) {
    const bmsSoh = (cor.bmsDisplayedUsableKwh / originalUsableKwh) * 100;
    if (bmsSoh >= 30 && bmsSoh <= 115) {
      rawSignals.push({ id: 'bms_menu', sohPct: bmsSoh, sigmaPct: 1.9 });
    }
  }

  if (
    typeof cor?.tripDistanceKm === 'number' &&
    cor.tripDistanceKm >= 15 &&
    typeof cor?.tripConsumptionKwhPer100km === 'number' &&
    cor.tripConsumptionKwhPer100km >= 5 &&
    typeof cor?.tripSocUsedPct === 'number' &&
    cor.tripSocUsedPct >= 10
  ) {
    const tripEnergyKwh = (cor.tripDistanceKm * cor.tripConsumptionKwhPer100km) / 100;
    const tripCapKwh = tripEnergyKwh / (cor.tripSocUsedPct / 100);
    const tripSoh = (tripCapKwh / originalUsableKwh) * 100;
    if (tripSoh >= 30 && tripSoh <= 120) {
      const tripSigma = clamp(3.5 + 35 / cor.tripSocUsedPct, 3.8, 10.5);
      rawSignals.push({ id: 'trip', sohPct: tripSoh, sigmaPct: tripSigma });
    }
  }

  if (
    typeof cor?.fullChargeRangeKm === 'number' &&
    cor.fullChargeRangeKm >= 25 &&
    typeof input.vehicle.originalRatedRangeKm === 'number' &&
    input.vehicle.originalRatedRangeKm >= 50
  ) {
    const rangeSoh = (cor.fullChargeRangeKm / input.vehicle.originalRatedRangeKm) * 100;
    if (rangeSoh >= 30 && rangeSoh <= 120) {
      rawSignals.push({ id: 'range', sohPct: rangeSoh, sigmaPct: 7.5 });
    }
  }

  let estimatedSohPct: number | null = null;
  let rawEstimatedSohPct: number | null = null;
  let confidenceLowPct: number | null = null;
  let confidenceHighPct: number | null = null;
  let marginPct: number | null = null;
  let confidenceLevel: ConfidenceLevel = 'low';
  let confidenceScore = 0;
  let verdict: Verdict = 'unknown';

  const signalsBreakdown: SignalContribution[] = [];

  if (rawSignals.length > 0) {
    const invVars = rawSignals.map((sig) => 1 / (sig.sigmaPct * sig.sigmaPct));
    const totalInvVar = invVars.reduce((acc, v) => acc + v, 0);
    const combinedRaw = rawSignals.reduce((acc, sig, i) => acc + sig.sohPct * invVars[i]!, 0) / totalInvVar;

    for (let i = 0; i < rawSignals.length; i++) {
      signalsBreakdown.push({
        id: rawSignals[i]!.id,
        sohPct: round1(rawSignals[i]!.sohPct),
        sigmaPct: round1(rawSignals[i]!.sigmaPct),
        weightPct: round1((invVars[i]! / totalInvVar) * 100),
      });
    }

    const sigVals = rawSignals.map((s) => s.sohPct);
    const signalSpread = sigVals.length > 1 ? Math.max(...sigVals) - Math.min(...sigVals) : 0;
    if (signalSpread > 12) {
      warnings.add('signal_divergence');
    }

    const baseSigma = Math.sqrt(1 / totalInvVar);
    const divergenceInflator = signalSpread > 8 ? (signalSpread - 8) * 0.25 : 0;
    const effectiveSigma = baseSigma + divergenceInflator;
    const margin = clamp(1.645 * effectiveSigma, 1.5, 16.0); // 90% engineering confidence half-width

    rawEstimatedSohPct = round1(combinedRaw);
    estimatedSohPct = round1(clamp(combinedRaw, 30, 100));
    marginPct = round1(margin);
    confidenceLowPct = round1(clamp(estimatedSohPct - margin, 25, 100));
    confidenceHighPct = round1(clamp(estimatedSohPct + margin, 30, 100));
    verdict = baseVerdict(estimatedSohPct);

    // Confidence score (0..100): decreases with margin width, increases with multi-session span.
    const maxDelta = validSessions.reduce((m, s) => Math.max(m, s.deltaSocPct), 0);
    const spanBonus = maxDelta >= 50 ? 12 : maxDelta >= 30 ? 6 : 0;
    const multiBonus = validSessions.length >= 3 ? 12 : validSessions.length === 2 ? 6 : 0;
    confidenceScore = Math.round(clamp(100 - margin * 7.2 + spanBonus + multiBonus - (signalSpread > 12 ? 12 : 0), 15, 96));

    if (margin <= 3.4 && confidenceScore >= 72) confidenceLevel = 'high';
    else if (margin <= 6.8 && confidenceScore >= 44) confidenceLevel = 'moderate';
    else confidenceLevel = 'low';

    if (rawEstimatedSohPct > 103.5) {
      warnings.add('implausible_high_capacity_check_trim');
    }
  } else {
    warnings.add('no_valid_signals');
  }

  if (hasAnySmallDelta) warnings.add('small_soc_delta_noise');
  if (hasColdSession) warnings.add('cold_weather_loss_variance');
  if (validSessions.length === 1) warnings.add('single_session_only');
  if (validSessions.length > 0 && acSessions === 0 && dcSessions > 0) {
    warnings.add('all_sessions_dc_fast');
  }

  // Actionable confidence improvement tips
  const maxValidDelta = validSessions.reduce((m, s) => Math.max(m, s.deltaSocPct), 0);
  if (validSessions.length === 0 || maxValidDelta < 35) tips.add('add_wide_soc_session');
  if (validSessions.length < 2) tips.add('add_second_session');
  if (acSessions === 0 && validSessions.length > 0) tips.add('use_ac_wallbox_session');
  if (hasTempMissing && input.sessions.length > 0) tips.add('specify_ambient_temp');
  if (!cor?.tripDistanceKm && !cor?.fullChargeRangeKm && !cor?.bmsDisplayedUsableKwh) {
    tips.add('add_trip_or_range_corroboration');
  }

  const estimatedUsableKwh = estimatedSohPct !== null ? round1((estimatedSohPct / 100) * originalUsableKwh) : null;
  const capacityLossKwh = estimatedUsableKwh !== null ? round1(Math.max(0, originalUsableKwh - estimatedUsableKwh)) : null;
  const capacityLossPct = estimatedSohPct !== null ? round1(Math.max(0, 100 - estimatedSohPct)) : null;
  const warrantyThresholdPct = 70;
  const warrantyHeadroomPct = estimatedSohPct !== null ? round1(estimatedSohPct - warrantyThresholdPct) : null;

  const refConsumption =
    typeof cor?.tripConsumptionKwhPer100km === 'number' && cor.tripConsumptionKwhPer100km > 5
      ? cor.tripConsumptionKwhPer100km
      : 17.2;
  const estimatedRealRangeKm =
    estimatedSohPct !== null
      ? Math.round(
          typeof input.vehicle.originalRatedRangeKm === 'number' && input.vehicle.originalRatedRangeKm > 40
            ? (estimatedSohPct / 100) * input.vehicle.originalRatedRangeKm
            : ((estimatedUsableKwh ?? 0) / refConsumption) * 100,
        )
      : null;

  // Optional age & odometer industry benchmark
  let benchmark: AgeMileageBenchmark | null = null;
  const ageYears = typeof input.vehicle.vehicleAgeYears === 'number' ? Math.max(0, input.vehicle.vehicleAgeYears) : null;
  const odoKm = typeof input.vehicle.odometerKm === 'number' ? Math.max(0, input.vehicle.odometerKm) : null;
  if (ageYears !== null || odoKm !== null) {
    const isLfp = chemistry === 'lfp';
    const y = ageYears ?? 0;
    const km = odoKm ?? 0;
    // Initial SEI stabilization fade in year 1 (~1.8% NMC / 1.2% LFP), then linear + cycle fade.
    const calendarFade = y <= 0 ? 0 : y <= 1 ? (isLfp ? 1.2 : 1.9) * y : (isLfp ? 1.2 : 1.9) + (y - 1) * (isLfp ? 0.8 : 1.2);
    const cycleFade = (km / 10_000) * (isLfp ? 0.72 : 1.05);
    const expectedMidPct = round1(clamp(100 - calendarFade - cycleFade, 55, 100));
    const expectedMinPct = round1(clamp(expectedMidPct - 4.0, 50, 100));
    const expectedMaxPct = round1(clamp(expectedMidPct + 3.5, 55, 100));

    let deltaFromExpectedPct: number | null = null;
    let standing: AgeMileageBenchmark['standing'] = 'unknown';
    if (estimatedSohPct !== null) {
      deltaFromExpectedPct = round1(estimatedSohPct - expectedMidPct);
      if (estimatedSohPct > expectedMaxPct) standing = 'above_average';
      else if (estimatedSohPct < expectedMinPct) standing = 'below_average';
      else standing = 'typical';
    }

    const estimatedLifetimeCycles =
      odoKm !== null ? Math.round(((odoKm * refConsumption) / 100) / originalUsableKwh) : null;

    const annualFadeRatePct =
      estimatedSohPct !== null && ageYears !== null && ageYears >= 0.5 && estimatedSohPct < 99.5
        ? round1((100 - estimatedSohPct) / ageYears)
        : null;
    const estimatedYearsToWarrantyFloor =
      estimatedSohPct !== null && annualFadeRatePct !== null && annualFadeRatePct > 0.15 && estimatedSohPct > warrantyThresholdPct
        ? round1((estimatedSohPct - warrantyThresholdPct) / annualFadeRatePct)
        : null;

    benchmark = {
      expectedMidPct,
      expectedMinPct,
      expectedMaxPct,
      deltaFromExpectedPct,
      standing,
      estimatedLifetimeCycles,
      annualFadeRatePct,
      estimatedYearsToWarrantyFloor,
    };
  }

  return {
    estimatedSohPct,
    rawEstimatedSohPct,
    confidenceLowPct,
    confidenceHighPct,
    marginPct,
    confidenceLevel,
    confidenceScore,
    verdict,
    originalUsableKwh: round1(originalUsableKwh),
    estimatedUsableKwh,
    capacityLossKwh,
    capacityLossPct,
    warrantyThresholdPct,
    warrantyHeadroomPct,
    estimatedRealRangeKm,
    vehicleLabel,
    chemistry,
    chargingSummary: {
      sessionCount: input.sessions.length,
      validSessionCount: validSessions.length,
      outlierCount: validSessions.filter((s) => s.isOutlier).length,
      totalGrossEnergyKwh: round1(totalGross),
      totalNetEnergyKwh: round1(totalNet),
      totalEstimatedLossKwh: round1(Math.max(0, totalGross - totalNet)),
      avgEfficiencyPct: totalGross > 0 ? round1((totalNet / totalGross) * 100) : null,
      acSessions,
      dcSessions,
      dcSharePct: acSessions + dcSessions > 0 ? round1((dcSessions / (acSessions + dcSessions)) * 100) : null,
      avgTempC: tempCount > 0 ? round1(tempSum / tempCount) : null,
      attachedMediaCount,
      totalMediaBytes,
    },
    sessionResults: preliminary,
    signalsBreakdown,
    benchmark,
    warnings: [...warnings],
    confidenceTips: [...tips],
  };
}
