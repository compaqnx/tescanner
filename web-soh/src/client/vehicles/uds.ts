/**
 * Small helpers shared by the drivers built from OBDb signal sets
 * (https://github.com/OBDb, CC BY-SA 4.0).
 *
 * OBDb bit offsets ("bix") count from the first data byte after the DID echo,
 * so OBDb bix 0 is offset 3 of a 62 xx xx reply here (offset 0 = the SID).
 */
import { ObdError, type EcuAddress } from '../obd/elm327';
import type { ScanContext } from './types';

export const isFatal = (error: unknown) =>
  error instanceof ObdError && (error.code === 'aborted' || error.code === 'disconnected');

export const hex4 = (n: number) => n.toString(16).toUpperCase().padStart(4, '0');

/** Value if finite and within [min, max], else undefined (a decoding or fill value). */
export const inRange = (value: number | undefined, min: number, max: number) =>
  value !== undefined && Number.isFinite(value) && value >= min && value <= max ? value : undefined;

/**
 * UDS 22 read of one identifier. Returns the positive reply (62 DID ...) or
 * undefined when the ECU does not answer, refuses, or answers another DID.
 * Aborts and disconnects still throw so the session can stop.
 */
export async function readDid(ctx: ScanContext, ecu: EcuAddress, did: number, timeoutMs = 3000): Promise<Uint8Array | undefined> {
  const request = `22${hex4(did)}`;
  try {
    const reply = await ctx.elm.request(ecu, request, timeoutMs);
    if (reply[0] !== 0x62 || ((reply[1] << 8) | reply[2]) !== did) {
      ctx.log(`${request}: reply for another identifier ignored`);
      return undefined;
    }
    return reply;
  } catch (error) {
    if (isFatal(error)) throw error;
    ctx.log(`${request}: ${(error as Error).message}`);
    return undefined;
  }
}

/** Drops trailing "not read" (0) slots so the cell list ends at the last cell. */
export function trimZeros(values: number[]): number[] {
  const trimmed = [...values];
  while (trimmed.length && trimmed[trimmed.length - 1] === 0) trimmed.pop();
  return trimmed;
}

/** Uses the operator's capacity when given, else the profile's default (if any). */
export function setReference(ctx: ScanContext, profileKwh: number | undefined): void {
  const { vehicle } = ctx.report;
  if (ctx.options.userCapacityKwh) {
    vehicle.nominalCapacityKwh = ctx.options.userCapacityKwh;
    vehicle.nominalCapacitySource = 'user';
  } else if (profileKwh) {
    vehicle.nominalCapacityKwh = profileKwh;
    vehicle.nominalCapacitySource = 'profile';
  }
}
