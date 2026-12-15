/**
 * Bounds-checked readers for diagnostic payloads. Out-of-range reads return
 * undefined, so a short response leaves a field empty instead of decoding
 * zero padding into a plausible-looking wrong value.
 */
export class Bytes {
  constructor(readonly data: Uint8Array) {}

  get length(): number {
    return this.data.length;
  }

  private has(offset: number, size: number): boolean {
    return offset >= 0 && offset + size <= this.data.length;
  }

  u8(offset: number): number | undefined {
    return this.has(offset, 1) ? this.data[offset] : undefined;
  }

  s8(offset: number): number | undefined {
    const v = this.u8(offset);
    return v === undefined ? undefined : v > 127 ? v - 256 : v;
  }

  u16(offset: number): number | undefined {
    return this.has(offset, 2) ? (this.data[offset] << 8) | this.data[offset + 1] : undefined;
  }

  s16(offset: number): number | undefined {
    const v = this.u16(offset);
    return v === undefined ? undefined : v > 0x7fff ? v - 0x10000 : v;
  }

  u24(offset: number): number | undefined {
    return this.has(offset, 3)
      ? this.data[offset] * 0x10000 + (this.data[offset + 1] << 8) + this.data[offset + 2]
      : undefined;
  }

  u32(offset: number): number | undefined {
    return this.has(offset, 4)
      ? this.data[offset] * 0x1000000 + this.data[offset + 1] * 0x10000 + (this.data[offset + 2] << 8) + this.data[offset + 3]
      : undefined;
  }

  ascii(offset: number, length: number): string {
    return String.fromCharCode(...this.data.slice(offset, offset + length));
  }
}

/** Scales a value if defined: scale(v, 0.1) → v * 0.1 or undefined. */
export const scale = (value: number | undefined, factor: number, offset = 0): number | undefined =>
  value === undefined ? undefined : value * factor + offset;

/** Copies only the defined entries of `source` into `target`. */
export function assignDefined<T extends object>(target: T, source: Partial<T>): void {
  for (const [key, value] of Object.entries(source)) {
    if (value !== undefined && !(typeof value === 'number' && !Number.isFinite(value))) {
      (target as Record<string, unknown>)[key] = value;
    }
  }
}
