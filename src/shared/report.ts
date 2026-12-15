/**
 * The scan report: everything read from the car during one session.
 *
 * This is the single contract between the browser (which talks to the car) and
 * the report service (which renders the PDF). The server re-validates every
 * field with this schema, so bounds here are also the API's input limits.
 * Every measurement is optional: no car exposes all of them.
 */
import { z } from 'zod';

export const LOCALES = ['en', 'ro'] as const;
export type Locale = (typeof LOCALES)[number];

const num = (min: number, max: number) => z.number().min(min).max(max).optional();
const int = (min: number, max: number) => z.number().int().min(min).max(max).optional();
const text = (max: number) => z.string().trim().max(max).optional();

export const TransportKindSchema = z.enum(['ble', 'serial', 'simulator']);
export type TransportKind = z.infer<typeof TransportKindSchema>;

export const DtcSchema = z.strictObject({
  code: z.string().regex(/^[PCBU][0-9A-F]{4}$/),
  status: z.enum(['confirmed', 'pending', 'permanent']),
  ecu: text(16),
});
export type Dtc = z.infer<typeof DtcSchema>;

export const VehicleSchema = z.strictObject({
  vin: z
    .string()
    .regex(/^[A-HJ-NPR-Z0-9]{17}$/)
    .optional(),
  /** Where the VIN came from: read from the car, or typed in by the operator. */
  vinSource: z.enum(['car', 'user']).optional(),
  make: text(40),
  model: text(80),
  year: int(1990, 2100),
  odometerKm: num(0, 3_000_000),
  /** Energy of the pack when new, if known (from the car, the profile or the user). */
  nominalCapacityKwh: num(1, 300),
  nominalCapacitySource: z.enum(['car', 'profile', 'user']).optional(),
  chemistry: text(40),
});
export type VehicleInfo = z.infer<typeof VehicleSchema>;

export const BatterySchema = z.strictObject({
  /** State of health in %, as reported by the BMS or computed from capacity. */
  sohPct: num(0, 120),
  sohSource: z.enum(['bms', 'capacity', 'obd']).optional(),
  socBmsPct: num(0, 100),
  socDisplayPct: num(0, 100),
  packVoltageV: num(0, 1500),
  /** Positive = discharge, negative = charge. */
  packCurrentA: num(-3000, 3000),
  nominalFullKwh: num(0, 300),
  energyRemainingKwh: num(0, 300),
  energyBufferKwh: num(0, 50),
  capacityAh: num(0, 1000),
  /** Nissan "Hx": internal-resistance based health indicator. */
  hxPct: num(0, 200),
  cellVoltageMinV: num(0, 6),
  cellVoltageMaxV: num(0, 6),
  cellVoltageMinNo: int(1, 1000),
  cellVoltageMaxNo: int(1, 1000),
  tempMinC: num(-60, 120),
  tempMaxC: num(-60, 120),
  tempInletC: num(-60, 120),
  isolationKohm: num(0, 100_000),
  hvilFault: z.boolean().optional(),
  /** Whether the pack was being charged during the scan (from the pack current). */
  charging: z.enum(['idle', 'charging']).optional(),
  /** Cells (bricks) the pack should have, when fewer were read. */
  cellCountExpected: int(1, 400),
  auxBatteryV: num(0, 40),
  maxChargePowerKw: num(0, 1000),
  maxDischargePowerKw: num(0, 2000),
  deteriorationMaxPct: num(0, 100),
  deteriorationMaxCellNo: int(1, 1000),
  deteriorationMinPct: num(0, 100),
  deteriorationMinCellNo: int(1, 1000),
});
export type BatteryInfo = z.infer<typeof BatterySchema>;

export const CountersSchema = z.strictObject({
  acChargeCount: int(0, 1_000_000),
  dcChargeCount: int(0, 1_000_000),
  chargedKwh: num(0, 10_000_000),
  dischargedKwh: num(0, 10_000_000),
  acChargedKwh: num(0, 10_000_000),
  dcChargedKwh: num(0, 10_000_000),
  chargedAh: num(0, 100_000_000),
  dischargedAh: num(0, 100_000_000),
  operatingHours: num(0, 1_000_000),
  batteryOdometerKm: num(0, 3_000_000),
});
export type Counters = z.infer<typeof CountersSchema>;

export const ScanReportSchema = z.strictObject({
  schemaVersion: z.literal(1),
  meta: z.strictObject({
    /** Random id given when the scan starts: the server history keeps one row per scan. */
    scanId: z.uuid().optional(),
    createdAt: z.iso.datetime(),
    locale: z.enum(LOCALES),
    profileId: z.string().regex(/^[a-z0-9-]{1,40}$/),
    adapter: z.strictObject({
      transport: TransportKindSchema,
      name: text(80),
      firmware: text(80),
    }),
    protocol: text(60),
    durationMs: int(0, 24 * 3600 * 1000),
    /** Measurements that are plausible but not verified for this car family. */
    experimental: z.boolean().optional(),
  }),
  vehicle: VehicleSchema,
  battery: BatterySchema,
  /** Cell (or parallel-group / brick) voltages in volts, index 0 = cell #1. */
  cellVoltages: z.array(z.number().min(0).max(6)).max(400),
  /** Module / sensor temperatures in °C. */
  moduleTempsC: z.array(z.number().min(-60).max(150)).max(64),
  counters: CountersSchema,
  dtcs: z.array(DtcSchema).max(200),
  /** Free-form notes produced while reading (e.g. "PID 220105 not supported"). */
  notes: z.array(z.string().max(200)).max(50),
});
export type ScanReport = z.infer<typeof ScanReportSchema>;

export function emptyReport(locale: Locale, profileId: string, transport: TransportKind): ScanReport {
  return {
    schemaVersion: 1,
    meta: {
      scanId: globalThis.crypto?.randomUUID?.(),
      createdAt: new Date().toISOString(),
      locale,
      profileId,
      adapter: { transport },
    },
    vehicle: {},
    battery: {},
    cellVoltages: [],
    moduleTempsC: [],
    counters: {},
    dtcs: [],
    notes: [],
  };
}
