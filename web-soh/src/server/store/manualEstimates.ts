/**
 * User-owned Manual Battery SOH Measurements store.
 * Keeps full multi-session inputs (including verified base64 proof media) and computed SOH analytics.
 */
import { randomUUID } from 'node:crypto';
import type { Verdict } from '../../shared/health.js';
import {
  buildManualVehicleKey,
  ManualEstimateInputSchema,
  type BatteryChemistry,
  type ConfidenceLevel,
  type ManualEstimateInput,
  type ManualEstimateResult,
} from '../../shared/manualSoh.js';
import { getProfileInfo } from '../../shared/profiles.js';
import type { Db } from './db.js';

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

const SUMMARY_COLS = `
  id, user_id, vin, vehicle_key, profile_id, vehicle_label, make, model, year,
  original_usable_kwh, odometer_km, estimated_soh_pct, confidence_low_pct, confidence_high_pct,
  margin_pct, confidence_level, confidence_score, verdict, session_count, media_count,
  measured_at, created_at, updated_at
`;

function summaryFromRow(row: Record<string, unknown>): ManualEstimateSummary {
  return {
    id: String(row.id),
    userId: Number(row.user_id),
    vin: (row.vin as string | null) ?? null,
    vehicleKey: String(row.vehicle_key),
    profileId: (row.profile_id as string | null) ?? null,
    vehicleLabel: String(row.vehicle_label),
    make: (row.make as string | null) ?? null,
    model: (row.model as string | null) ?? null,
    year: row.year === null || row.year === undefined ? null : Number(row.year),
    originalUsableKwh: Number(row.original_usable_kwh),
    odometerKm: row.odometer_km === null || row.odometer_km === undefined ? null : Number(row.odometer_km),
    estimatedSohPct: row.estimated_soh_pct === null || row.estimated_soh_pct === undefined ? null : Number(row.estimated_soh_pct),
    confidenceLowPct: row.confidence_low_pct === null || row.confidence_low_pct === undefined ? null : Number(row.confidence_low_pct),
    confidenceHighPct: row.confidence_high_pct === null || row.confidence_high_pct === undefined ? null : Number(row.confidence_high_pct),
    marginPct: row.margin_pct === null || row.margin_pct === undefined ? null : Number(row.margin_pct),
    confidenceLevel: row.confidence_level as ConfidenceLevel,
    confidenceScore: Number(row.confidence_score),
    verdict: row.verdict as Verdict,
    sessionCount: Number(row.session_count),
    mediaCount: Number(row.media_count),
    measuredAt: Number(row.measured_at),
    createdAt: Number(row.created_at),
    updatedAt: Number(row.updated_at),
  };
}

function resolveMeasurementTime(input: ManualEstimateInput, now: number): number {
  let latest = 0;
  for (const s of input.sessions) {
    if (!s.date) continue;
    const ms = Date.parse(s.date);
    if (!Number.isFinite(ms)) continue;
    if (ms >= Date.UTC(2015, 0, 1) && ms <= now + 86_400_000 && ms > latest) {
      latest = ms;
    }
  }
  return latest > 0 ? latest : now;
}

function deriveMakeModelYear(input: ManualEstimateInput, vehicleLabel: string): { make: string | null; model: string | null; year: number | null } {
  const prof = input.vehicle.profileId && input.vehicle.profileId !== 'custom' ? getProfileInfo(input.vehicle.profileId) : undefined;
  const make = prof && prof.make !== 'Any' ? prof.make : null;
  const model = input.vehicle.customName?.trim() || (prof ? prof.name : vehicleLabel);
  const year = typeof input.vehicle.year === 'number' ? input.vehicle.year : null;
  return { make, model: model.slice(0, 100), year };
}

export class ManualEstimateStore {
  constructor(private readonly db: Db) {}

  save(
    userId: number,
    entry: { id?: string | null; input: ManualEstimateInput; result: ManualEstimateResult },
    now = Date.now(),
  ): ManualEstimateSummary | null {
    const cleanVin = entry.input.vehicle.vin ? entry.input.vehicle.vin.trim().toUpperCase() || null : null;
    const normalizedInput: ManualEstimateInput = {
      ...entry.input,
      vehicle: {
        ...entry.input.vehicle,
        vin: cleanVin,
      },
    };
    const vehicleKey = buildManualVehicleKey({
      vin: cleanVin,
      profileId: normalizedInput.vehicle.profileId ?? null,
      customName: normalizedInput.vehicle.customName ?? entry.result.vehicleLabel,
    });
    const measuredAt = resolveMeasurementTime(normalizedInput, now);
    const { make, model, year } = deriveMakeModelYear(normalizedInput, entry.result.vehicleLabel);
    const inputJson = JSON.stringify(normalizedInput);
    const resultJson = JSON.stringify(entry.result);

    if (entry.id) {
      const existing = this.db
        .prepare('SELECT id, user_id, created_at FROM manual_estimates WHERE id = ?')
        .get(entry.id) as { id: string; user_id: number; created_at: number } | undefined;
      if (!existing || Number(existing.user_id) !== userId) {
        return null;
      }
      this.db
        .prepare(
          `UPDATE manual_estimates SET
            vin = ?, vehicle_key = ?, profile_id = ?, vehicle_label = ?, make = ?, model = ?, year = ?,
            original_usable_kwh = ?, odometer_km = ?, estimated_soh_pct = ?, confidence_low_pct = ?,
            confidence_high_pct = ?, margin_pct = ?, confidence_level = ?, confidence_score = ?,
            verdict = ?, session_count = ?, media_count = ?, measured_at = ?, updated_at = ?,
            input_json = ?, result_json = ?
           WHERE id = ? AND user_id = ?`,
        )
        .run(
          cleanVin,
          vehicleKey,
          normalizedInput.vehicle.profileId ?? null,
          entry.result.vehicleLabel,
          make,
          model,
          year,
          entry.result.originalUsableKwh,
          normalizedInput.vehicle.odometerKm ?? null,
          entry.result.estimatedSohPct,
          entry.result.confidenceLowPct,
          entry.result.confidenceHighPct,
          entry.result.marginPct,
          entry.result.confidenceLevel,
          entry.result.confidenceScore,
          entry.result.verdict,
          entry.result.chargingSummary.sessionCount,
          entry.result.chargingSummary.attachedMediaCount,
          measuredAt,
          now,
          inputJson,
          resultJson,
          entry.id,
          userId,
        );
      return this.getSummaryOwned(userId, entry.id);
    }

    const id = randomUUID();
    this.db
      .prepare(
        `INSERT INTO manual_estimates (
          id, user_id, vin, vehicle_key, profile_id, vehicle_label, make, model, year,
          original_usable_kwh, odometer_km, estimated_soh_pct, confidence_low_pct, confidence_high_pct,
          margin_pct, confidence_level, confidence_score, verdict, session_count, media_count,
          measured_at, created_at, updated_at, input_json, result_json
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        userId,
        cleanVin,
        vehicleKey,
        normalizedInput.vehicle.profileId ?? null,
        entry.result.vehicleLabel,
        make,
        model,
        year,
        entry.result.originalUsableKwh,
        normalizedInput.vehicle.odometerKm ?? null,
        entry.result.estimatedSohPct,
        entry.result.confidenceLowPct,
        entry.result.confidenceHighPct,
        entry.result.marginPct,
        entry.result.confidenceLevel,
        entry.result.confidenceScore,
        entry.result.verdict,
        entry.result.chargingSummary.sessionCount,
        entry.result.chargingSummary.attachedMediaCount,
        measuredAt,
        now,
        now,
        inputJson,
        resultJson,
      );
    return this.getSummaryOwned(userId, id);
  }

  getSummaryOwned(userId: number, id: string): ManualEstimateSummary | null {
    const row = this.db
      .prepare(`SELECT ${SUMMARY_COLS} FROM manual_estimates WHERE id = ? AND user_id = ?`)
      .get(id, userId) as Record<string, unknown> | undefined;
    return row ? summaryFromRow(row) : null;
  }

  getOwned(userId: number, id: string): ManualEstimateDetail | null {
    const row = this.db
      .prepare(`SELECT ${SUMMARY_COLS}, input_json, result_json FROM manual_estimates WHERE id = ? AND user_id = ?`)
      .get(id, userId) as (Record<string, unknown> & { input_json: string; result_json: string }) | undefined;
    if (!row) return null;
    const summary = summaryFromRow(row);
    const parsedInput = ManualEstimateInputSchema.safeParse(JSON.parse(row.input_json));
    if (!parsedInput.success) return null;
    const result = JSON.parse(row.result_json) as ManualEstimateResult;
    return {
      ...summary,
      input: parsedInput.data,
      result,
    };
  }

  listByUser(userId: number, limit = 100): ManualEstimateSummary[] {
    const safeLimit = Math.min(Math.max(limit, 1), 500);
    return this.db
      .prepare(`SELECT ${SUMMARY_COLS} FROM manual_estimates WHERE user_id = ? ORDER BY measured_at DESC, updated_at DESC LIMIT ${safeLimit}`)
      .all(userId)
      .map(summaryFromRow);
  }

  forCarHistory(userId: number, target: { vin?: string | null; vehicleKey?: string | null }): ManualEstimateSummary[] {
    if (target.vin) {
      return this.db
        .prepare(`SELECT ${SUMMARY_COLS} FROM manual_estimates WHERE user_id = ? AND vin = ? ORDER BY measured_at ASC, created_at ASC LIMIT 500`)
        .all(userId, target.vin)
        .map(summaryFromRow);
    }
    if (target.vehicleKey) {
      return this.db
        .prepare(`SELECT ${SUMMARY_COLS} FROM manual_estimates WHERE user_id = ? AND vehicle_key = ? ORDER BY measured_at ASC, created_at ASC LIMIT 500`)
        .all(userId, target.vehicleKey)
        .map(summaryFromRow);
    }
    return [];
  }

  vehiclesOf(userId: number): ManualVehicleGroup[] {
    const rows = this.db
      .prepare(`SELECT ${SUMMARY_COLS}, input_json FROM manual_estimates WHERE user_id = ? ORDER BY measured_at DESC, updated_at DESC`)
      .all(userId) as Array<Record<string, unknown> & { input_json: string }>;

    const map = new Map<string, ManualVehicleGroup>();
    for (const row of rows) {
      const s = summaryFromRow(row);
      const groupKey = s.vin ? `vin:${s.vin}` : s.vehicleKey;
      const existing = map.get(groupKey);
      if (existing) {
        existing.manualCount += 1;
        continue;
      }
      let chemistry: BatteryChemistry | null = null;
      try {
        const parsed = JSON.parse(row.input_json) as { vehicle?: { chemistry?: BatteryChemistry } };
        chemistry = parsed.vehicle?.chemistry ?? null;
      } catch {
        chemistry = null;
      }
      map.set(groupKey, {
        vehicleKey: groupKey,
        vin: s.vin,
        profileId: s.profileId,
        vehicleLabel: s.vehicleLabel,
        make: s.make,
        model: s.model,
        year: s.year,
        originalUsableKwh: s.originalUsableKwh,
        odometerKm: s.odometerKm,
        chemistry,
        manualCount: 1,
        lastManualAt: s.measuredAt,
        latestManualSoh: s.estimatedSohPct,
        latestManualMargin: s.marginPct,
        latestManualConfidence: s.confidenceLevel,
        latestManualVerdict: s.verdict,
        latestManualId: s.id,
      });
    }
    return [...map.values()];
  }

  deleteOwned(userId: number, id: string): boolean {
    return Number(this.db.prepare('DELETE FROM manual_estimates WHERE id = ? AND user_id = ?').run(id, userId).changes) > 0;
  }
}
