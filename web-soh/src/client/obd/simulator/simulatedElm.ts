/**
 * An in-browser ELM327 emulator used for demo mode and automated tests.
 *
 * It implements the same Transport interface as the real links and answers
 * the AT commands, OBD-II and UDS/KWP requests the app sends, formatting
 * replies the way a real ELM327 does (headers, spaces, ISO-TP frames, '>'),
 * and emits broadcast frames under ATMA. Replies are delivered in 20-byte
 * chunks with a small delay, like a BLE adapter.
 */
import type { Transport } from '../transport/types';

export interface SimEcu {
  tx: number;
  rx: number;
  /** Returns the response payload (positive or 7F negative), or null for no answer. */
  respond(request: Uint8Array): Uint8Array | null;
}

export interface SimCar {
  id: string;
  label: string;
  ecus: SimEcu[];
  /** Broadcast frames by CAN id (for ATMA). */
  broadcast?: Record<number, () => Uint8Array>;
}

const hex = (n: number, width = 2) => n.toString(16).toUpperCase().padStart(width, '0');

export class SimulatedElm327 implements Transport {
  readonly kind = 'simulator' as const;
  readonly name: string;
  private receiver: ((chunk: string) => void) | null = null;
  private input = '';
  private header = 0x7df;
  /** 29-bit priority byte (ATCP), prefixed to a 6-digit ATSH header. ELM default 0x18. */
  private priority = 0x18;
  private receiveFilter: number | null = null;
  private headers = false;
  private spaces = true;
  private echo = true;
  private monitorTimer: ReturnType<typeof setInterval> | null = null;
  private outQueue: Promise<void> = Promise.resolve();
  private closed = false;

  constructor(
    private readonly car: SimCar,
    private readonly latencyMs = 12,
  ) {
    this.name = `Simulator · ${car.label}`;
  }

  setReceiver(receiver: ((chunk: string) => void) | null): void {
    this.receiver = receiver;
  }

  setDisconnectHandler(): void {
    // The simulator never drops the link on its own.
  }

  async disconnect(): Promise<void> {
    this.closed = true;
    this.stopMonitor();
  }

  async write(text: string): Promise<void> {
    if (this.closed) throw new Error('Simulator closed');
    if (this.monitorTimer) {
      // Any character interrupts ATMA.
      this.stopMonitor();
      this.emit('STOPPED\r\r>');
      return;
    }
    this.input += text;
    let index: number;
    while ((index = this.input.indexOf('\r')) >= 0) {
      const line = this.input.slice(0, index);
      this.input = this.input.slice(index + 1);
      this.handle(line.replace(/\s+/g, '').toUpperCase(), line.trim());
    }
  }

  // ------------------------------------------------------------------ output

  private backlog = 0;

  private emit(text: string): void {
    this.backlog += 1;
    this.outQueue = this.outQueue.then(async () => {
      this.backlog -= 1;
      for (let i = 0; i < text.length; i += 20) {
        if (this.closed) return;
        await new Promise((resolve) => setTimeout(resolve, this.latencyMs));
        this.receiver?.(text.slice(i, i + 20));
      }
    });
  }

  private reply(lines: string[], original: string): void {
    const echo = this.echo ? `${original}\r` : '';
    this.emit(`${echo}${lines.join('\r')}\r\r>`);
  }

  private frameLine(id: number, data: number[]): string {
    const idText = id > 0x7ff ? hex(id, 8) : hex(id, 3);
    const bytes = data.map((b) => hex(b));
    if (this.spaces) return `${this.headers ? `${idText} ` : ''}${bytes.join(' ')}`;
    return `${this.headers ? idText : ''}${bytes.join('')}`;
  }

  /** ISO-TP segmentation of a payload into ELM327 output lines. */
  private isoTp(id: number, payload: Uint8Array): string[] {
    const bytes = Array.from(payload);
    if (bytes.length <= 7) return [this.frameLine(id, [bytes.length, ...bytes, ...Array(7 - bytes.length).fill(0xaa)])];
    const lines = [this.frameLine(id, [0x10 | (bytes.length >> 8), bytes.length & 0xff, ...bytes.slice(0, 6)])];
    let seq = 1;
    for (let offset = 6; offset < bytes.length; offset += 7) {
      const chunk = bytes.slice(offset, offset + 7);
      lines.push(this.frameLine(id, [0x20 | (seq & 0x0f), ...chunk, ...Array(7 - chunk.length).fill(0xaa)]));
      seq += 1;
    }
    return lines;
  }

  // --------------------------------------------------------------- commands

  private handle(command: string, original: string): void {
    if (command === '') {
      this.reply([], original);
      return;
    }
    if (command.startsWith('AT')) {
      this.handleAt(command.slice(2), original);
      return;
    }
    if (command.startsWith('ST')) {
      this.reply(['?'], original);
      return;
    }
    if (!/^[0-9A-F]+$/.test(command) || command.length % 2 !== 0) {
      this.reply(['?'], original);
      return;
    }
    const request = Uint8Array.from(command.match(/.{2}/g)!, (pair) => Number.parseInt(pair, 16));
    const functional = this.header === 0x7df;
    // 29-bit functional (0x18DB33F1): every 29-bit ECU hears it, and like a
    // real one stays silent instead of answering "not supported".
    const functional29 = this.header === 0x18db33f1;
    const ecus = this.car.ecus.filter((ecu) =>
      functional ? ecu.tx >= 0x7e0 && ecu.tx <= 0x7e7 : functional29 ? ecu.tx > 0x7ff : ecu.tx === this.header,
    );
    const lines: string[] = [];
    for (const ecu of ecus) {
      if (this.receiveFilter !== null && ecu.rx !== this.receiveFilter) continue;
      const response = ecu.respond(request);
      if (functional29 && response?.[0] === 0x7f) continue;
      if (response) lines.push(...this.isoTp(ecu.rx, response));
    }
    this.reply(lines.length ? lines : ['NO DATA'], original);
  }

  private handleAt(at: string, original: string): void {
    const ok = () => this.reply(['OK'], original);
    if (at === 'Z') {
      this.headers = false;
      this.spaces = true;
      this.echo = true;
      this.header = 0x7df;
      this.receiveFilter = null;
      this.reply(['', 'ELM327 v1.5'], original);
    } else if (at === 'I') this.reply(['ELM327 v1.5'], original);
    else if (at === '@1') this.reply(['Sohastic EV virtual adapter'], original);
    else if (at === 'RV') this.reply(['12.6V'], original);
    else if (at === 'DP') this.reply(['ISO 15765-4 (CAN 11/500)'], original);
    else if (at === 'DPN') this.reply(['6'], original);
    else if (at === 'E0' || at === 'E1') {
      this.echo = at === 'E1';
      ok();
    } else if (at === 'H0' || at === 'H1') {
      this.headers = at === 'H1';
      ok();
    } else if (at === 'S0' || at === 'S1') {
      this.spaces = at === 'S1';
      ok();
    } else if (at.startsWith('SH')) {
      const value = Number.parseInt(at.slice(2), 16);
      // 3 digits: 11-bit id; 6 digits: the low 24 bits of a 29-bit id, under ATCP.
      this.header = at.length > 5 ? ((this.priority << 24) | value) >>> 0 : value & 0x7ff;
      ok();
    } else if (at.startsWith('CP')) {
      this.priority = Number.parseInt(at.slice(2), 16) & 0x1f;
      ok();
    } else if (at.startsWith('CRA')) {
      this.receiveFilter = Number.parseInt(at.slice(3), 16);
      ok();
    } else if (at === 'AR') {
      this.receiveFilter = null;
      ok();
    } else if (at === 'MA') {
      this.startMonitor(original);
    } else {
      ok();
    }
  }

  private startMonitor(original: string): void {
    if (this.echo) this.emit(`${original}\r`);
    const broadcast = this.car.broadcast ?? {};
    const ids = Object.keys(broadcast)
      .map(Number)
      .filter((id) => this.receiveFilter === null || id === this.receiveFilter);
    this.monitorTimer = setInterval(() => {
      if (this.backlog > 2) return; // like a real adapter, drop frames when the link is saturated
      for (const id of ids) this.emit(`${this.frameLine(id, Array.from(broadcast[id]()))}\r`);
    }, 40);
  }

  private stopMonitor(): void {
    if (this.monitorTimer) clearInterval(this.monitorTimer);
    this.monitorTimer = null;
  }
}

/** Builds a payload buffer and writes big-endian fields at fixed offsets. */
export class PayloadBuilder {
  readonly bytes: number[];
  constructor(length: number, prefix: number[]) {
    this.bytes = Array(length).fill(0);
    prefix.forEach((b, i) => (this.bytes[i] = b));
  }
  u8(offset: number, value: number): this {
    this.bytes[offset] = Math.round(value) & 0xff;
    return this;
  }
  u16(offset: number, value: number): this {
    const v = Math.round(value) & 0xffff;
    this.bytes[offset] = v >> 8;
    this.bytes[offset + 1] = v & 0xff;
    return this;
  }
  u24(offset: number, value: number): this {
    const v = Math.round(value);
    this.bytes[offset] = (v >> 16) & 0xff;
    this.bytes[offset + 1] = (v >> 8) & 0xff;
    this.bytes[offset + 2] = v & 0xff;
    return this;
  }
  u32(offset: number, value: number): this {
    const v = Math.round(value) >>> 0;
    this.u16(offset, v >>> 16);
    this.u16(offset + 2, v & 0xffff);
    return this;
  }
  build(): Uint8Array {
    return Uint8Array.from(this.bytes);
  }
}

/** Standard OBD-II responder (mode 01/03/07/09/0A) for the simulated cars. */
export function obdResponder(options: {
  vin: string;
  pids: Record<number, number[]>;
  dtcs?: { confirmed?: number[][]; pending?: number[][] };
}): (request: Uint8Array) => Uint8Array | null {
  const supported = Object.keys(options.pids).map(Number);
  const bitmap = (base: number) => {
    const out = [0, 0, 0, 0];
    for (const pid of supported) {
      if (pid > base && pid <= base + 0x20) out[(pid - base - 1) >> 3] |= 0x80 >> ((pid - base - 1) & 7);
    }
    if (supported.some((pid) => pid > base + 0x20)) out[3] |= 0x01;
    return out;
  };
  const dtcPayload = (mode: number, codes: number[][] = []) =>
    Uint8Array.from([mode + 0x40, codes.length, ...codes.flat()]);

  return (request) => {
    const [mode, pid] = request;
    if (mode === 0x01) {
      if (pid % 0x20 === 0) return Uint8Array.from([0x41, pid, ...bitmap(pid)]);
      const data = options.pids[pid];
      return data ? Uint8Array.from([0x41, pid, ...data]) : null;
    }
    if (mode === 0x09 && pid === 0x02) {
      return Uint8Array.from([0x49, 0x02, 0x01, ...Array.from(options.vin, (c) => c.charCodeAt(0))]);
    }
    if (mode === 0x03) return dtcPayload(0x03, options.dtcs?.confirmed);
    if (mode === 0x07) return dtcPayload(0x07, options.dtcs?.pending);
    if (mode === 0x0a) return dtcPayload(0x0a, []);
    return null;
  };
}

export const negative = (sid: number, nrc = 0x31) => Uint8Array.from([0x7f, sid, nrc]);
export { hex };
