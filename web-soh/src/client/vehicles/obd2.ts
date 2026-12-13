/**
 * Standard OBD-II (SAE J1979) reads that work on any compliant car:
 * VIN, odometer, 12 V module voltage, "hybrid/EV battery remaining life" and
 * diagnostic trouble codes. Also the generic driver built on them.
 */
import type { Dtc } from '../../shared/report';
import { ObdError } from '../obd/elm327';
import { assignDefined, Bytes } from './bytes';
import type { ScanContext, VehicleDriver } from './types';

const VIN_RE = /^[A-HJ-NPR-Z0-9]{17}$/;

export function decodeVin(payload: Uint8Array, headerLength: number): string | undefined {
  const text = String.fromCharCode(...payload.slice(headerLength)).replace(/[^A-Z0-9]/gi, '').toUpperCase();
  const vin = text.slice(-17);
  return VIN_RE.test(vin) ? vin : undefined;
}

const DTC_LETTERS = ['P', 'C', 'B', 'U'];

export function decodeDtcs(payload: Uint8Array, status: Dtc['status']): Dtc[] {
  // CAN: 43 <count> <hi lo> <hi lo> ...
  const result: Dtc[] = [];
  for (let i = 2; i + 1 < payload.length; i += 2) {
    const hi = payload[i];
    const lo = payload[i + 1];
    if (hi === 0 && lo === 0) continue;
    const code =
      DTC_LETTERS[hi >> 6] +
      ((hi >> 4) & 0x03).toString(16) +
      (hi & 0x0f).toString(16) +
      lo.toString(16).padStart(2, '0');
    result.push({ code: code.toUpperCase(), status });
  }
  return result;
}

const isFatal = (error: unknown) =>
  error instanceof ObdError && (error.code === 'aborted' || error.code === 'disconnected');

/** Runs one OBD read; logs and swallows "not supported" style failures. */
async function attempt<T>(ctx: ScanContext, label: string, read: () => Promise<T>): Promise<T | undefined> {
  try {
    return await read();
  } catch (error) {
    if (isFatal(error)) throw error;
    ctx.log(`${label}: ${(error as Error).message}`);
    return undefined;
  }
}

/**
 * Finds a VIN inside an identification reply whose layout varies between
 * control units (KWP 1A 80, 21 81, …): any run of 17 VIN characters, the
 * first one matching `preferred` (a maker's WMI) if given.
 */
export function findVin(payload: Uint8Array, preferred?: RegExp): string | undefined {
  const text = String.fromCharCode(...payload);
  const found: string[] = [];
  for (let i = 0; i + 17 <= text.length; i += 1) {
    const window = text.slice(i, i + 17);
    if (VIN_RE.test(window)) found.push(window);
  }
  return (preferred && found.find((vin) => preferred.test(vin))) || found[0];
}

/**
 * VIN through OBD mode 09, then UDS 22 F190 to all control units. Electric
 * cars are exempt from emissions OBD, so many (Kona, ID.3, EQ models) do not
 * answer mode 09 at all while their control units do answer 22 F190.
 */
export async function readVin(ctx: ScanContext): Promise<string | undefined> {
  const payload = await attempt(ctx, 'VIN', () => ctx.elm.obdRequest('0902', 4000));
  // 49 02 01 <17 ASCII>
  let vin = payload ? decodeVin(payload, 3) : undefined;
  if (!vin) {
    // 62 F1 90 <17 ASCII>
    const uds = await attempt(ctx, 'VIN (22F190)', () => ctx.elm.obdRequest('22F190', 4000));
    vin = uds && uds[0] === 0x62 ? decodeVin(uds, 3) : undefined;
  }
  if (vin) ctx.report.vehicle.vin = vin;
  return vin;
}

/** Supported PIDs 01-C0 from the 0100/0120/... bitmaps. */
async function supportedPids(ctx: ScanContext): Promise<Set<number>> {
  const supported = new Set<number>();
  for (let base = 0; base < 0xc0; base += 0x20) {
    if (base > 0 && !supported.has(base)) break;
    const payload = await attempt(ctx, `PIDs ${base.toString(16)}`, () =>
      ctx.elm.obdRequest(`01${base.toString(16).padStart(2, '0').toUpperCase()}`),
    );
    if (!payload || payload.length < 6) break;
    for (let bit = 0; bit < 32; bit += 1) {
      if (payload[2 + (bit >> 3)] & (0x80 >> (bit & 7))) supported.add(base + bit + 1);
    }
  }
  return supported;
}

export interface StandardObdResult {
  electric?: boolean;
  /** PID 5B "hybrid/EV battery pack remaining life", %. Meaning varies by maker. */
  remainingLifePct?: number;
}

/** Reads the standard data set. Keeps going when a PID is unsupported. */
export async function readStandardObd(ctx: ScanContext): Promise<StandardObdResult> {
  const pids = await supportedPids(ctx);
  ctx.log(`Supported mode 01 PIDs: ${pids.size}`);
  const read = async (pid: number) =>
    pids.has(pid)
      ? attempt(ctx, `PID ${pid.toString(16)}`, async () => new Bytes(await ctx.elm.obdRequest(`01${pid.toString(16).padStart(2, '0').toUpperCase()}`)))
      : undefined;

  let electric: boolean | undefined;
  const fuel = (await read(0x51))?.u8(2);
  if (fuel !== undefined) electric = fuel === 0x08 || (fuel >= 0x0f && fuel <= 0x17);

  const odo = (await read(0xa6))?.u32(2);
  const moduleVoltage = (await read(0x42))?.u16(2);
  assignDefined(ctx.report.vehicle, { odometerKm: odo === undefined ? undefined : odo / 10 });
  assignDefined(ctx.report.battery, { auxBatteryV: moduleVoltage === undefined ? undefined : moduleVoltage / 1000 });

  const raw5b = (await read(0x5b))?.u8(2);
  // Raw 0 and 255 are fill values, not readings.
  const remainingLifePct = raw5b === undefined || raw5b === 0 || raw5b === 0xff ? undefined : (raw5b * 100) / 255;
  if (remainingLifePct !== undefined) {
    ctx.note(
      `OBD-II PID 5B (hybrid/EV battery remaining life): ${remainingLifePct.toFixed(1)} %. Its meaning varies by maker (several EVs report the charge level here), so it is not used as SOH.`,
    );
  }
  ctx.update();
  return { electric, remainingLifePct };
}

export async function readDtcs(ctx: ScanContext): Promise<void> {
  const modes: Array<[string, Dtc['status']]> = [
    ['03', 'confirmed'],
    ['07', 'pending'],
    ['0A', 'permanent'],
  ];
  const seen = new Set<string>();
  for (const [mode, status] of modes) {
    const payload = await attempt(ctx, `Mode ${mode}`, () => ctx.elm.obdRequest(mode, 4000));
    if (!payload) continue;
    for (const dtc of decodeDtcs(payload, status)) {
      const key = `${dtc.code}:${dtc.status}`;
      if (!seen.has(key)) {
        seen.add(key);
        ctx.report.dtcs.push(dtc);
      }
    }
  }
  ctx.update();
}

/** Generic driver: standard OBD-II only. */
export const genericDriver: VehicleDriver = {
  id: 'generic',
  steps: ['obd', 'dtc'],
  async run(ctx) {
    ctx.step('obd');
    // PID 5B ("remaining life") is only a note: many EVs put the charge level
    // there, which would turn a half-charged car into a "poor" battery.
    await readStandardObd(ctx);
    ctx.step('dtc');
    await readDtcs(ctx);
  },
};
