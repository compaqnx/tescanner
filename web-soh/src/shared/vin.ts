/**
 * VIN helpers (ISO 3779): format, check digit and the few things a VIN tells
 * reliably without a manufacturer database (model year, Tesla model).
 */

const TRANSLIT: Record<string, number> = {
  A: 1, B: 2, C: 3, D: 4, E: 5, F: 6, G: 7, H: 8, J: 1, K: 2, L: 3, M: 4, N: 5,
  P: 7, R: 9, S: 2, T: 3, U: 4, V: 5, W: 6, X: 7, Y: 8, Z: 9,
};
const WEIGHTS = [8, 7, 6, 5, 4, 3, 2, 10, 0, 9, 8, 7, 6, 5, 4, 3, 2];
const YEAR_CODES = 'ABCDEFGHJKLMNPRSTVWXY123456789';

/** Upper-case, spaces and dashes removed. */
export function normalizeVin(input: string): string {
  return input.toUpperCase().replace(/[\s-]/g, '');
}

/** 17 characters, digits and letters except I, O and Q. */
export function isVinFormat(vin: string): boolean {
  return /^[A-HJ-NPR-Z0-9]{17}$/.test(vin);
}

/** Position 9 check digit (mandatory in North America, incl. every Tesla). */
export function vinCheckDigitOk(vin: string): boolean {
  let sum = 0;
  for (let i = 0; i < 17; i += 1) {
    const c = vin[i]!;
    const value = /\d/.test(c) ? Number(c) : TRANSLIT[c];
    if (value === undefined) return false;
    sum += value * WEIGHTS[i]!;
  }
  const remainder = sum % 11;
  return vin[8] === (remainder === 10 ? 'X' : String(remainder));
}

/** Whether the check digit must be valid: North American WMIs (1–5) use it. */
export function vinRequiresCheckDigit(vin: string): boolean {
  return /^[1-5]/.test(vin);
}

/**
 * Model year from position 10. The 30-year code cycle repeats, so the most
 * recent year not after next year is chosen (2010+ for letters, as EVs are).
 */
export function vinModelYear(vin: string, now = new Date()): number | undefined {
  const index = YEAR_CODES.indexOf(vin[9] ?? '');
  if (index < 0) return undefined;
  const latest = now.getFullYear() + 1;
  let year = 1980 + index;
  while (year + 30 <= latest) year += 30;
  return year;
}

/** Tesla model from position 4 (5YJ / 7SA / LRW / XP7 manufacturers). */
export function teslaModelFromVin(vin: string): string | undefined {
  if (!/^(5YJ|7SA|LRW|XP7|SFZ|7G2)/.test(vin)) return undefined;
  return { S: 'Model S', X: 'Model X', '3': 'Model 3', Y: 'Model Y' }[vin[3]!];
}

export type VinProblem = 'format' | 'checkDigit';

/** Validates a VIN typed by an operator. */
export function checkVin(input: string): { vin: string; problem: VinProblem | null } {
  const vin = normalizeVin(input);
  if (!isVinFormat(vin)) return { vin, problem: 'format' };
  if (vinRequiresCheckDigit(vin) && !vinCheckDigitOk(vin)) return { vin, problem: 'checkDigit' };
  return { vin, problem: null };
}
