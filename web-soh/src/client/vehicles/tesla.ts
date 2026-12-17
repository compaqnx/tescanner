/**
 * Tesla (passive): the BMS broadcasts everything needed on the vehicle /
 * powertrain CAN bus, so nothing is requested — the adapter listens to selected
 * ids through a diagnostic harness. Decoding reuses the mobile app's DBC files
 * and decoder (Model3CAN.dbc for 3/Y, the project-authored S/X battery DBC).
 */
import { decodeCanFrame } from '../can/decodeCanFrame';
import type { DbcDatabase } from '../can/dbcTypes';
import { parseDbc } from '../can/parseDbc';
import type { ScanReport } from '../../shared/report';
import type { ProfileId } from '../../shared/profiles';
import type { ScanContext, VehicleDriver } from './types';

type TeslaModel = 'tesla-3y' | 'tesla-sx';

/**
 * Model 3/Y 0x352 (BMS_energyStatus) comes in two layouts:
 * - legacy (early firmware): 11-bit fields at 0.1 kWh, no multiplexer, as
 *   Model3CAN.dbc describes;
 * - multiplexed (newer firmware, onyx-m2 DBC 2021.24): a 2-bit index in bits
 *   0-1. Index 0 carries nominal full / nominal remaining as 16-bit values at
 *   0.02 kWh from bit 16; index 1 the energy buffer (16 bits at 0.01 kWh).
 * Reading a multiplexed frame with the legacy layout gives nonsense (a real
 * Model 3 read as 153.6 kWh remaining and no SOH), so each frame is decoded
 * both ways and resolveEnergyStatus() keeps the layout that agrees with the
 * BMS SoC from 0x292.
 */
export const ENERGY_STATUS_ID = 0x352;
const ENERGY_SIGNALS = ['E352_muxFull', 'E352_muxRemaining', 'E352_muxBuffer'];

function bitsLe(data: Uint8Array, start: number, length: number): number {
  let value = 0;
  for (let i = 0; i < length; i += 1) {
    const bit = start + i;
    value += (((data[bit >> 3] ?? 0) >> (bit & 7)) & 1) * 2 ** i;
  }
  return value;
}

/** Decodes one 0x352 frame both ways into `values`. Exported for tests. */
export function readEnergyStatus(data: Uint8Array, values: Map<string, number>): void {
  if (data.length < 8) return;
  const legacyFull = bitsLe(data, 0, 11);
  const legacyRemaining = bitsLe(data, 11, 11);
  const legacyBuffer = bitsLe(data, 55, 8);
  if (legacyFull !== 2047) values.set('E352_legacyFull', legacyFull / 10);
  if (legacyRemaining !== 2047) values.set('E352_legacyRemaining', legacyRemaining / 10);
  if (legacyBuffer !== 255) values.set('E352_legacyBuffer', legacyBuffer / 10);
  const index = bitsLe(data, 0, 2);
  if (index === 0) {
    values.set('E352_muxFull', bitsLe(data, 16, 16) * 0.02);
    values.set('E352_muxRemaining', bitsLe(data, 32, 16) * 0.02);
  } else if (index === 1) {
    values.set('E352_muxBuffer', bitsLe(data, 16, 16) * 0.01);
  }
}

export interface EnergyStatus {
  layout: 'legacy' | 'multiplexed';
  fullKwh: number;
  remainingKwh: number;
  bufferKwh?: number;
}

/** remaining / full must match the BMS SoC (0x292) within this many points. */
const SOC_TOLERANCE_PCT = 6;

/**
 * Picks the 0x352 layout whose values are a plausible pack (35-105 kWh, the
 * remaining energy fitting in it) and, when the BMS SoC is known, agree with
 * it. Two plausible layouts and no SoC to choose between them: nothing,
 * rather than a guess.
 */
export function resolveEnergyStatus(values: Map<string, number>): EnergyStatus | undefined {
  const soc = values.get('SOCave292');
  const socKnown = soc !== undefined && soc > 0 && soc <= 100;
  const check = (full?: number, remaining?: number) =>
    full !== undefined &&
    remaining !== undefined &&
    full >= 35 &&
    full <= 105 &&
    remaining <= full + 0.5 &&
    (!socKnown || Math.abs((remaining / full) * 100 - soc!) <= SOC_TOLERANCE_PCT);
  const muxFull = values.get('E352_muxFull');
  const muxRemaining = values.get('E352_muxRemaining');
  const legacyFull = values.get('E352_legacyFull');
  const legacyRemaining = values.get('E352_legacyRemaining');
  const mux = check(muxFull, muxRemaining);
  const legacy = check(legacyFull, legacyRemaining);
  const round2 = (n: number) => Math.round(n * 100) / 100;
  if (mux && !legacy) {
    const buffer = values.get('E352_muxBuffer');
    return {
      layout: 'multiplexed',
      fullKwh: round2(muxFull!),
      remainingKwh: round2(muxRemaining!),
      bufferKwh: buffer !== undefined && buffer > 0 && buffer <= 10 ? round2(buffer) : undefined,
    };
  }
  if (legacy && !mux) {
    const buffer = values.get('E352_legacyBuffer');
    return {
      layout: 'legacy',
      fullKwh: legacyFull!,
      remainingKwh: legacyRemaining!,
      bufferKwh: buffer !== undefined && buffer <= 10 ? buffer : undefined,
    };
  }
  return undefined;
}

/**
 * Isolation resistance is measured only while the high-voltage bus is up: a
 * parked car reports HV_DOWN (BMS_hvState 0) with the field at 0, which means
 * "not measured", not a short to the body. Raw 1023 (10230 kΩ) is SNA.
 */
export function teslaIsolationKohm(values: Map<string, number>): number | undefined {
  const isolation = values.get('BMS_isolationResistance');
  const hvState = values.get('BMS_hvState');
  if (isolation === undefined || isolation <= 0 || isolation >= 10230) return undefined;
  if (hvState === 0 || hvState === 2) return undefined;
  return isolation;
}

interface TeslaSpec {
  load: () => Promise<string>;
  /** Signals the summary needs (ids to listen to are derived from the DBC). */
  summary: string[];
  /** Multiplexed brick/temperature messages: need longer listening. */
  cellSignalPrefix: string;
  cellMessageIds: number[];
}

const SPECS: Record<TeslaModel, TeslaSpec> = {
  'tesla-3y': {
    load: () => import('./dbc/Model3CAN.dbc?raw').then((m) => m.default),
    summary: [
      // 0x352 is decoded by readEnergyStatus (two layouts exist), not the DBC.
      ...ENERGY_SIGNALS,
      'BattBeginningOfLifeEnergy292',
      'SOCUI292',
      'UI_SOC',
      'SOCave292',
      'BattVoltage132',
      'SmoothBattCurrent132',
      'BattBrickVoltageMax332',
      'BattBrickVoltageMin332',
      'BattBrickVoltageMaxNum332',
      'BattBrickVoltageMinNum332',
      'BattBrickTempMax332',
      'BattBrickTempMin332',
      'BMS_isolationResistance',
      'TotalChargeKWh3D2',
      'TotalDischargeKWh3D2',
      'BMS_acChargerKwhTotal',
      'BMS_dcChargerKwhTotal',
    ],
    cellSignalPrefix: 'Brick',
    cellMessageIds: [0x401],
  },
  'tesla-sx': {
    load: () => import('./dbc/TeslaSx_powertrain_battery.dbc?raw').then((m) => m.default),
    summary: [
      'SX_nominalFullPackEnergy',
      'SX_nominalEnergyRemaining',
      'SX_energyBuffer',
      'SX_socBms',
      'SX_packVoltage',
      'SX_packCurrent',
      'SX_brickVoltageMax',
      'SX_brickVoltageMin',
      'SX_moduleTempMax',
      'SX_moduleTempMin',
      'SX_totalCharge',
      'SX_totalDischarge',
      'SX_acChargeTotal',
      'SX_dcChargeTotal',
      'SX_batteryOdometer',
    ],
    cellSignalPrefix: 'Brick',
    cellMessageIds: [0x6f2],
  },
};

const dbCache = new Map<TeslaModel, Promise<DbcDatabase>>();
function loadDb(model: TeslaModel): Promise<DbcDatabase> {
  let promise = dbCache.get(model);
  if (!promise) {
    promise = SPECS[model].load().then(parseDbc);
    dbCache.set(model, promise);
  }
  return promise;
}

/**
 * Bricks in series of a legacy S/X pack. Each module has 6 bricks and 2
 * temperature sensors, so the sensor count is the most robust clue (a single
 * brick slot can report "not available"); otherwise the brick count is
 * rounded to whole modules.
 */
export function sxSeriesCount(bricksRead: number, tempSensors: number): number | null {
  if (tempSensors >= 20 && tempSensors % 2 === 0) return (tempSensors / 2) * 6;
  const rounded = Math.round(bricksRead / 6) * 6;
  return bricksRead > 0 && Math.abs(rounded - bricksRead) <= 2 ? rounded : null;
}

/**
 * Original (nameplate) capacity of a legacy S/X pack, when the layout and the
 * current capacity leave only one option: 84 bricks = 14-module 75 kWh pack;
 * 96 bricks is 85/90/100 kWh, and only a current capacity above 90 kWh rules
 * out the smaller two. Otherwise null: the operator picks the size.
 */
export function sxReferenceCapacity(series: number | null, nominalFullKwh?: number): number | null {
  if (series === 84) return 75;
  if (series === 96 && nominalFullKwh !== undefined && nominalFullKwh > 90.5) return 100;
  return null;
}

/** Pack current below this (charging is negative) means the car is charging. */
const CHARGING_CURRENT_A = -2;

/** Maps the latest decoded values onto the report. Exported for tests. */
export function applyTeslaSignals(
  model: TeslaModel,
  values: Map<string, number>,
  report: ScanReport,
  userCapacityKwh?: number,
): void {
  const v = (name: string) => values.get(name);
  const set = <T extends object>(target: T, key: keyof T, value: number | undefined) => {
    if (value !== undefined && Number.isFinite(value)) (target as Record<keyof T, unknown>)[key] = value;
  };
  const { battery, counters, vehicle } = report;

  // Cells: Brick0..BrickN; S/X marks unpopulated slots with 0x3FFF (≈ 4.997 V).
  const cells: number[] = [];
  for (let i = 0; i < 128; i += 1) {
    const value = v(`Brick${i}`);
    if (value === undefined) continue;
    cells[i] = value;
  }
  const populated = cells.map((value) => (value !== undefined && value > 1 && value < 4.99 ? value : 0));
  while (populated.length && populated[populated.length - 1] === 0) populated.pop();
  if (populated.length) report.cellVoltages = populated;

  if (model === 'tesla-3y') {
    const energy = resolveEnergyStatus(values);
    delete battery.nominalFullKwh;
    delete battery.energyRemainingKwh;
    delete battery.energyBufferKwh;
    if (energy) {
      battery.nominalFullKwh = energy.fullKwh;
      battery.energyRemainingKwh = energy.remainingKwh;
      set(battery, 'energyBufferKwh', energy.bufferKwh);
    }
    // What the screen shows is computed by the UI computer (0x33A UI_SOC);
    // the BMS's own SOCUI292 can read a few points higher (a real Model 3 at
    // 6 °C: screen 40 %, SOCUI292 43.6 %), so it is only the fallback.
    const uiSoc = v('UI_SOC');
    set(battery, 'socDisplayPct', uiSoc !== undefined && uiSoc > 0 && uiSoc <= 100 ? uiSoc : v('SOCUI292'));
    set(battery, 'socBmsPct', v('SOCave292'));
    set(battery, 'packVoltageV', v('BattVoltage132'));
    set(battery, 'packCurrentA', v('SmoothBattCurrent132'));
    set(battery, 'cellVoltageMaxV', v('BattBrickVoltageMax332'));
    set(battery, 'cellVoltageMinV', v('BattBrickVoltageMin332'));
    set(battery, 'cellVoltageMaxNo', v('BattBrickVoltageMaxNum332'));
    set(battery, 'cellVoltageMinNo', v('BattBrickVoltageMinNum332'));
    set(battery, 'tempMaxC', v('BattBrickTempMax332'));
    set(battery, 'tempMinC', v('BattBrickTempMin332'));
    const isolation = teslaIsolationKohm(values);
    if (isolation === undefined) delete battery.isolationKohm;
    else battery.isolationKohm = isolation;
    set(counters, 'chargedKwh', v('TotalChargeKWh3D2'));
    set(counters, 'dischargedKwh', v('TotalDischargeKWh3D2'));
    set(counters, 'acChargedKwh', v('BMS_acChargerKwhTotal'));
    set(counters, 'dcChargedKwh', v('BMS_dcChargerKwhTotal'));
    // Beginning-of-life energy is a fixed value per pack class (owners report
    // the same label on different packs): used only when plausible, and the
    // operator's choice wins.
    const bol = v('BattBeginningOfLifeEnergy292');
    const full = energy?.fullKwh;
    const bolPlausible = bol !== undefined && bol >= 45 && bol <= 102 && (full === undefined || (full / bol >= 0.6 && full / bol <= 1.06));
    if (bolPlausible && !userCapacityKwh) {
      vehicle.nominalCapacityKwh = bol;
      vehicle.nominalCapacitySource = 'car';
    }
    vehicle.make = 'Tesla';
    vehicle.model = 'Model 3 / Y';
  } else {
    set(battery, 'nominalFullKwh', v('SX_nominalFullPackEnergy'));
    set(battery, 'energyRemainingKwh', v('SX_nominalEnergyRemaining'));
    set(battery, 'energyBufferKwh', v('SX_energyBuffer'));
    set(battery, 'socBmsPct', v('SX_socBms'));
    set(battery, 'socDisplayPct', v('SX_socUi'));
    set(battery, 'packVoltageV', v('SX_packVoltage'));
    set(battery, 'packCurrentA', v('SX_packCurrent'));
    set(battery, 'cellVoltageMaxV', v('SX_brickVoltageMax'));
    set(battery, 'cellVoltageMinV', v('SX_brickVoltageMin'));
    set(battery, 'tempMaxC', v('SX_moduleTempMax'));
    set(battery, 'tempMinC', v('SX_moduleTempMin'));
    set(counters, 'chargedKwh', v('SX_totalCharge'));
    set(counters, 'dischargedKwh', v('SX_totalDischarge'));
    set(counters, 'acChargedKwh', v('SX_acChargeTotal'));
    set(counters, 'dcChargedKwh', v('SX_dcChargeTotal'));
    set(counters, 'batteryOdometerKm', v('SX_batteryOdometer'));
    const temps: number[] = [];
    for (let i = 1; i <= 32; i += 1) {
      const t = v(`SX_moduleTemp${i}`);
      if (t !== undefined && t > -40 && t < 90) temps.push(Math.round(t * 10) / 10);
    }
    if (temps.length) report.moduleTempsC = temps;
    vehicle.make = 'Tesla';
    vehicle.model ??= 'Model S / X';
    const bricksRead = populated.filter((cell) => cell > 0).length;
    const series = sxSeriesCount(bricksRead, temps.length);
    if (series && bricksRead > 0 && bricksRead < series) battery.cellCountExpected = series;
    else delete battery.cellCountExpected;
    const packClass = sxReferenceCapacity(series, battery.nominalFullKwh);
    if (!userCapacityKwh && packClass) {
      vehicle.nominalCapacityKwh = packClass;
      vehicle.nominalCapacitySource = 'profile';
    }
  }

  if (battery.packCurrentA !== undefined) {
    battery.charging = battery.packCurrentA < CHARGING_CURRENT_A ? 'charging' : 'idle';
  }

  // Nominal full pack must be a plausible pack size and hold at least what remains.
  if (battery.nominalFullKwh !== undefined) {
    const full = battery.nominalFullKwh;
    const remaining = battery.energyRemainingKwh;
    if (full < 35 || full > 105 || (remaining !== undefined && remaining > full + 0.5)) delete battery.nominalFullKwh;
  }

  if (userCapacityKwh) {
    vehicle.nominalCapacityKwh = userCapacityKwh;
    vehicle.nominalCapacitySource = 'user';
  }
  vehicle.chemistry = model === 'tesla-sx' ? 'NCA (Li-ion)' : vehicle.chemistry;
}

function createTeslaDriver(model: TeslaModel): VehicleDriver {
  return {
    id: model as ProfileId,
    steps: ['battery', 'cells'],
    async run(ctx: ScanContext) {
      const spec = SPECS[model];
      await ctx.elm.setProtocol('6');
      ctx.report.meta.protocol = 'ISO 15765-4 CAN (11 bit, 500 kbaud), passive';

      ctx.step('battery');
      const db = await loadDb(model);
      const values = new Map<string, number>();
      const onFrame = (frame: Parameters<typeof decodeCanFrame>[0]) => {
        if (model === 'tesla-3y' && frame.id === ENERGY_STATUS_ID) {
          readEnergyStatus(frame.data, values);
          return;
        }
        for (const signal of decodeCanFrame(frame, db)) values.set(signal.signalName, signal.value);
      };
      const idsOf = (name: string) =>
        ENERGY_SIGNALS.includes(name) ? [ENERGY_STATUS_ID] : (db.signalsByName[name]?.map((entry) => entry.messageId) ?? []);
      const summaryIds = Array.from(new Set(spec.summary.flatMap(idsOf))).filter((id) => !spec.cellMessageIds.includes(id));
      ctx.log(`Listening to ${summaryIds.length} CAN ids: ${summaryIds.map((id) => id.toString(16)).join(' ')}`);

      // A legacy 0x352 has no multiplexer: once it resolves, the multiplexed
      // names are not waited for.
      const legacyEnergy = () => model === 'tesla-3y' && resolveEnergyStatus(values)?.layout === 'legacy';
      const missing = () =>
        spec.summary.filter((name) => !values.has(name) && !(ENERGY_SIGNALS.includes(name) && legacyEnergy()));
      await ctx.elm.monitor(summaryIds, onFrame, {
        dwellMs: 350,
        rounds: 4,
        until: () => missing().length === 0,
        onRound: () => {
          applyTeslaSignals(model, values, ctx.report, ctx.options.userCapacityKwh);
          ctx.update();
        },
      });
      applyTeslaSignals(model, values, ctx.report, ctx.options.userCapacityKwh);
      ctx.update();
      if (values.size === 0) {
        throw new Error('No battery frames received. Is the adapter connected through the Tesla harness, with the car awake?');
      }
      // Slow or multiplexed messages (e.g. the AC/DC charge totals share one id
      // and alternate; the battery odometer is sent rarely): listen to just
      // those ids for longer instead of skipping them.
      if (missing().length) {
        const slowIds = Array.from(new Set(missing().flatMap(idsOf))).filter((id) => !spec.cellMessageIds.includes(id));
        ctx.log(`Waiting for slow messages: ${missing().join(', ')}`);
        await ctx.elm.monitor(slowIds, onFrame, {
          dwellMs: 1500,
          rounds: 4,
          until: () => missing().length === 0,
        });
        applyTeslaSignals(model, values, ctx.report, ctx.options.userCapacityKwh);
        ctx.update();
      }
      if (missing().length) ctx.log(`Not seen: ${missing().join(', ')}`);
      if (model === 'tesla-3y') {
        const energy = resolveEnergyStatus(values);
        ctx.log(`SoC: screen (UI_SOC) ${values.get('UI_SOC') ?? '—'} %, BMS UI ${values.get('SOCUI292') ?? '—'} %, BMS average ${values.get('SOCave292') ?? '—'} %`);
        ctx.log(
          energy
            ? `0x352 layout: ${energy.layout}; nominal full ${energy.fullKwh} kWh, remaining ${energy.remainingKwh} kWh`
            : `0x352 gave no plausible full-pack energy: ${[...values].filter(([k]) => k.startsWith('E352_')).map(([k, x]) => `${k}=${x.toFixed(2)}`).join(' ') || 'no frame'}`,
        );
        if (!energy) {
          ctx.note('The BMS energy message (0x352) gave no usable full-pack energy, so SOH cannot be calculated. Wake the car (open the app or a door) and scan again.');
        }
        if (values.has('BMS_isolationResistance') && ctx.report.battery.isolationKohm === undefined) {
          ctx.note('Isolation resistance is measured only with the high-voltage system on; the car reported it as not measured (HV off), so it is not rated.');
        }
      }

      ctx.step('cells');
      let lastCount = -1;
      for (let round = 0; round < 4; round += 1) {
        await ctx.elm.monitor(spec.cellMessageIds, onFrame, { dwellMs: 1500, rounds: 1 });
        applyTeslaSignals(model, values, ctx.report, ctx.options.userCapacityKwh);
        ctx.update();
        const count = ctx.report.cellVoltages.filter((cell) => cell > 0).length;
        if (count > 0 && count === lastCount) break;
        lastCount = count;
      }
      const read = ctx.report.cellVoltages.filter((cell) => cell > 0).length;
      ctx.log(`${read} bricks read.`);
      const expected = ctx.report.battery.cellCountExpected;
      if (expected) {
        const absent: string[] = [];
        for (let i = 0; i < expected; i += 1) if (!(ctx.report.cellVoltages[i]! > 0)) absent.push(`#${i + 1}`);
        ctx.note(`Cells read: ${read} of ${expected}. No value for ${absent.join(', ')} (reported as not available by the BMS or not received).`);
      }
    },
  };
}

export const tesla3yDriver = createTeslaDriver('tesla-3y');
export const teslaSxDriver = createTeslaDriver('tesla-sx');
