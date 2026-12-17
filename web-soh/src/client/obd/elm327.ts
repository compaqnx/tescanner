/**
 * ELM327 / STN11xx protocol driver over any Transport.
 *
 * - One command at a time (the adapter is half-duplex): calls are queued.
 * - A command completes at the '>' prompt; its lines are returned.
 * - request() addresses one ECU (ATSH / ATCRA / flow-control header), sends a
 *   diagnostic request and returns the reassembled ISO-TP response.
 * - monitor() listens passively to broadcast CAN ids by cycling a receive
 *   filter (ATCRA) + ATMA, the technique the mobile app uses on Tesla buses.
 */
import { parseCanFrameFromLine } from '../can/frameParser';
import type { CanFrame } from '../can/types';
import { parseIsoTp, toHex } from './isotp';
import type { Transport } from './transport/types';

export class ObdError extends Error {
  constructor(
    message: string,
    readonly code: 'timeout' | 'no-data' | 'negative' | 'unsupported' | 'bus' | 'aborted' | 'disconnected',
    readonly nrc?: number,
  ) {
    super(message);
    this.name = 'ObdError';
  }
}

export interface EcuAddress {
  /** Request CAN id (what ATSH sets). */
  tx: number;
  /** Response CAN id (what ATCRA filters on). */
  rx: number;
  idBits?: 11 | 29;
}

export interface AdapterInfo {
  version?: string;
  description?: string;
  stn?: string;
  voltage?: string;
}

export interface CanDebugTraceEntry {
  at?: number;
  kind: 'tx' | 'rx' | 'frame' | 'log' | 'error';
  cmd?: string;
  lines?: string[];
  text?: string;
  durationMs?: number;
}

const ERROR_LINES: Record<string, ObdError['code']> = {
  'NO DATA': 'no-data',
  'CAN ERROR': 'bus',
  'BUS ERROR': 'bus',
  'BUS INIT: ...ERROR': 'bus',
  'UNABLE TO CONNECT': 'bus',
  'DATA ERROR': 'bus',
  '?': 'unsupported',
};

const NRC_NAMES: Record<number, string> = {
  0x10: 'general reject',
  0x11: 'service not supported',
  0x12: 'sub-function not supported',
  0x13: 'incorrect message length',
  0x22: 'conditions not correct',
  0x31: 'request out of range',
  0x33: 'security access denied',
  0x78: 'response pending',
  0x7f: 'service not supported in active session',
};

interface Pending {
  lines: string[];
  resolve: (lines: string[]) => void;
  reject: (error: Error) => void;
  timer: ReturnType<typeof setTimeout>;
  /** Monitor interrupt: a timeout just means the adapter was already idle. */
  lenient: boolean;
  cmd?: string;
  startedAt?: number;
}

const hex3 = (id: number) => id.toString(16).toUpperCase().padStart(3, '0');
const hex8 = (id: number) => id.toString(16).toUpperCase().padStart(8, '0');
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export class Elm327 {
  private buffer = '';
  private pending: Pending | null = null;
  private queue: Promise<unknown> = Promise.resolve();
  private monitorSink: ((line: string) => void) | null = null;
  private target: string | null = null;
  private formatting: boolean | null = null;
  private disconnected = false;
  protocol: string | null = null;

  constructor(
    private readonly transport: Transport,
    private readonly log: (message: string) => void,
    private readonly signal?: AbortSignal,
    private readonly onTrace?: (entry: CanDebugTraceEntry) => void,
  ) {
    transport.setReceiver((chunk) => this.receive(chunk));
    transport.setDisconnectHandler(() => {
      this.disconnected = true;
      if (this.pending?.cmd) {
        this.onTrace?.({ kind: 'error', cmd: this.pending.cmd, text: 'The adapter disconnected.' });
      }
      this.pending?.reject(new ObdError('The adapter disconnected.', 'disconnected'));
      this.pending = null;
    });
  }

  get adapterName(): string {
    return this.transport.name;
  }

  // ---------------------------------------------------------------- receiving

  private receive(chunk: string): void {
    this.buffer += chunk;
    for (;;) {
      const match = /[\r\n>]/.exec(this.buffer);
      if (!match) break;
      const line = this.buffer.slice(0, match.index).trim();
      const isPrompt = match[0] === '>';
      this.buffer = this.buffer.slice(match.index + 1);
      if (line) this.onLine(line);
      if (isPrompt) this.onPrompt();
    }
  }

  private onLine(line: string): void {
    if (this.pending) {
      this.pending.lines.push(line);
      if (this.pending.lenient) this.monitorSink?.(line);
    } else {
      this.monitorSink?.(line);
    }
  }

  private onPrompt(): void {
    const pending = this.pending;
    if (!pending) return;
    clearTimeout(pending.timer);
    this.pending = null;
    if (this.onTrace && pending.cmd) {
      this.onTrace({
        kind: 'rx',
        cmd: pending.cmd,
        lines: pending.lines.slice(0, 64).map((l) => l.slice(0, 250)),
        durationMs: pending.startedAt ? Math.max(0, Date.now() - pending.startedAt) : undefined,
      });
    }
    pending.resolve(pending.lines);
  }

  // ------------------------------------------------------------------ sending

  private checkAlive(): void {
    if (this.signal?.aborted) throw new ObdError('Stopped.', 'aborted');
    if (this.disconnected) throw new ObdError('The adapter disconnected.', 'disconnected');
  }

  private raw(text: string, timeoutMs: number, lenient = false): Promise<string[]> {
    const cmd = text.trim() || '(wake)';
    const startedAt = Date.now();
    if (this.onTrace && !lenient) {
      this.onTrace({ kind: 'tx', cmd: cmd.slice(0, 120) });
    }
    return new Promise<string[]>((resolve, reject) => {
      const timer = setTimeout(() => {
        if (this.pending?.timer !== timer) return;
        const { lines } = this.pending;
        this.pending = null;
        const durationMs = Math.max(0, Date.now() - startedAt);
        if (this.onTrace) {
          if (lines.length > 0) {
            this.onTrace({ kind: 'rx', cmd: cmd.slice(0, 120), lines: lines.slice(0, 64).map((l) => l.slice(0, 250)), durationMs });
          }
          if (!lenient) {
            this.onTrace({ kind: 'error', cmd: cmd.slice(0, 120), text: `Timeout waiting for "${cmd}"`, durationMs });
          }
        }
        if (lenient) resolve(lines);
        else reject(new ObdError(`Timeout waiting for "${text.trim()}"`, 'timeout'));
      }, timeoutMs);
      this.pending = {
        lines: [],
        resolve,
        reject,
        timer,
        lenient,
        cmd: lenient ? undefined : cmd.slice(0, 120),
        startedAt,
      };
      this.transport.write(text).catch((error: unknown) => {
        if (this.pending?.timer !== timer) return;
        clearTimeout(timer);
        this.pending = null;
        const msg = error instanceof Error ? error.message : String(error);
        if (this.onTrace && !lenient) {
          this.onTrace({ kind: 'error', cmd: cmd.slice(0, 120), text: msg.slice(0, 480), durationMs: Math.max(0, Date.now() - startedAt) });
        }
        reject(error instanceof Error ? error : new Error(msg));
      });
    });
  }

  /** Sends one command and resolves with its output lines (queued, serialised). */
  command(command: string, timeoutMs = 2500): Promise<string[]> {
    const job = this.queue.then(async () => {
      this.checkAlive();
      const lines = await this.raw(`${command}\r`, timeoutMs);
      // Some clones echo even with ATE0 off for the first command.
      return lines.filter((line) => line.replace(/\s/g, '').toUpperCase() !== command.replace(/\s/g, '').toUpperCase());
    });
    this.queue = job.catch(() => undefined);
    return job;
  }

  /** AT command that should answer OK; failures are logged, not thrown. */
  private async at(command: string, timeoutMs?: number): Promise<boolean> {
    try {
      const lines = await this.command(command, timeoutMs);
      return !lines.includes('?');
    } catch (error) {
      if (error instanceof ObdError && (error.code === 'aborted' || error.code === 'disconnected')) throw error;
      this.log(`${command}: ${(error as Error).message}`);
      return false;
    }
  }

  // ------------------------------------------------------------ initialisation

  async initialize(): Promise<AdapterInfo> {
    // Interrupt anything left running (e.g. ATMA from a previous page load).
    // A space, not CR: a bare CR on an idle ELM327 repeats the last command.
    await this.queue;
    await this.raw(' ', 800, true);
    const reset = await this.command('ATZ', 5000).catch(() => [] as string[]);
    await sleep(300);
    const version = reset.find((line) => /ELM|STN|v\d/i.test(line));
    for (const cmd of ['ATE0', 'ATL0', 'ATS1', 'ATH1', 'ATAT1', 'ATCAF1']) await this.at(cmd);
    this.formatting = true;

    const info: AdapterInfo = { version };
    info.description = (await this.command('AT@1').catch(() => [])).find((l) => l !== '?' && l !== 'OK');
    const sti = (await this.command('STI').catch(() => [])).find((l) => l !== '?');
    if (sti) info.stn = sti;
    info.voltage = (await this.command('ATRV').catch(() => [])).find((l) => /V$/i.test(l));
    if (!info.version) info.version = (await this.command('ATI').catch(() => []))[0];
    this.log(`Adapter: ${[info.version, info.stn, info.description].filter(Boolean).join(' · ') || 'unknown'}; 12 V: ${info.voltage ?? '?'}`);
    return info;
  }

  /** ATSP<n>: 0 = auto, 6 = CAN 11-bit 500k, 7 = CAN 29-bit 500k. */
  async setProtocol(protocol: string): Promise<void> {
    if (this.protocol === protocol) return;
    await this.at(`ATSP${protocol}`);
    this.protocol = protocol;
    this.target = null;
  }

  async describeProtocol(): Promise<string | undefined> {
    const lines = await this.command('ATDP').catch(() => [] as string[]);
    return lines.find((line) => line !== '?')?.replace(/^AUTO,\s*/i, '');
  }

  private async setFormatting(on: boolean): Promise<void> {
    if (this.formatting === on) return;
    await this.at(on ? 'ATCAF1' : 'ATCAF0');
    this.formatting = on;
  }

  /** Addresses one ECU: request header, receive filter and flow-control header. */
  async setTarget(ecu: EcuAddress | 'functional' | 'functional29'): Promise<void> {
    const key = typeof ecu === 'string' ? ecu : `${ecu.tx}:${ecu.rx}`;
    if (this.target === key) return;
    if (ecu === 'functional') {
      await this.at('ATSH7DF');
      await this.at('ATAR');
      await this.at('ATFCSM0');
    } else if (ecu === 'functional29') {
      // ISO 15765-4 29-bit functional address 0x18DB33F1 (needs ATSP7).
      await this.at('ATCP18');
      await this.at('ATSHDB33F1');
      await this.at('ATAR');
      await this.at('ATFCSM0');
    } else if ((ecu.idBits ?? 11) === 29) {
      const tx = hex8(ecu.tx);
      await this.at(`ATCP${tx.slice(0, 2)}`);
      await this.at(`ATSH${tx.slice(2)}`);
      await this.at(`ATCRA${hex8(ecu.rx)}`);
      await this.at(`ATFCSH${tx}`);
      await this.at('ATFCSD300000');
      await this.at('ATFCSM1');
    } else {
      await this.at(`ATSH${hex3(ecu.tx)}`);
      await this.at(`ATCRA${hex3(ecu.rx)}`);
      // Explicit flow control: the default (response id − 8) is wrong for many
      // EV ECUs (e.g. Nissan LBC 0x79B/0x7BB).
      await this.at(`ATFCSH${hex3(ecu.tx)}`);
      await this.at('ATFCSD300000');
      await this.at('ATFCSM1');
    }
    this.target = key;
  }

  // ------------------------------------------------------------------ requests

  /**
   * Sends a diagnostic request (hex, e.g. "220101") to one ECU and returns its
   * positive response payload (starting with the response SID, e.g. 0x62).
   */
  async request(ecu: EcuAddress, requestHex: string, timeoutMs = 4000): Promise<Uint8Array> {
    await this.setFormatting(true);
    await this.setTarget(ecu);
    const lines = await this.command(requestHex, timeoutMs);
    return this.pickResponse(lines, requestHex, ecu.idBits ?? 11, ecu.rx);
  }

  /**
   * OBD-II functional request (11-bit 0x7DF, or 29-bit 0x18DB33F1 under
   * protocol 7); returns the first ECU's answer.
   */
  async obdRequest(requestHex: string, timeoutMs = 3000, idBits: 11 | 29 = 11): Promise<Uint8Array> {
    await this.setFormatting(true);
    await this.setTarget(idBits === 29 ? 'functional29' : 'functional');
    const lines = await this.command(requestHex, timeoutMs);
    return this.pickResponse(lines, requestHex, idBits);
  }

  /**
   * ATST: how long the adapter waits for an ECU before answering NO DATA
   * (default ~200 ms). Slow or sleeping controllers need longer; undefined
   * restores the default.
   */
  async setResponseTimeout(ms?: number): Promise<void> {
    const value = ms === undefined ? 0x32 : Math.min(255, Math.max(1, Math.round(ms / 4.096)));
    await this.at(`ATST${value.toString(16).toUpperCase().padStart(2, '0')}`);
  }

  private pickResponse(lines: string[], requestHex: string, idBits: 11 | 29, rx?: number): Uint8Array {
    for (const line of lines) {
      const code = ERROR_LINES[line.toUpperCase()];
      if (code && lines.length === 1) throw new ObdError(`${requestHex}: ${line}`, code);
    }
    const sid = Number.parseInt(requestHex.slice(0, 2), 16);
    const messages = parseIsoTp(lines, idBits).filter((m) => rx === undefined || m.id === rx);
    let negative: Uint8Array | null = null;
    // Prefer the positive answer; skip "response pending" (7F xx 78) notices.
    for (const message of messages) {
      const p = message.payload;
      if (p[0] === sid + 0x40) {
        if (!message.complete) this.log(`${requestHex}: response incomplete (${p.length} bytes)`);
        return p;
      }
      if (p[0] === 0x7f && p[1] === sid && p[2] !== 0x78) negative = p;
    }
    if (negative) {
      const nrc = negative[2];
      throw new ObdError(`${requestHex}: negative response 0x${nrc.toString(16)} (${NRC_NAMES[nrc] ?? 'unknown'})`, 'negative', nrc);
    }
    throw new ObdError(`${requestHex}: no data${lines.length ? ` (${lines.slice(0, 2).join(' | ')})` : ''}`, 'no-data');
  }

  // ------------------------------------------------------------------- passive

  /**
   * Passive listening: for each CAN id, set a receive filter, run ATMA for
   * `dwellMs`, then interrupt. Repeats `rounds` times or until `until()`.
   */
  async monitor(
    ids: number[],
    onFrame: (frame: CanFrame) => void,
    options: { dwellMs?: number; rounds?: number; until?: () => boolean; onRound?: (round: number) => void } = {},
  ): Promise<void> {
    const dwellMs = options.dwellMs ?? 250;
    const rounds = options.rounds ?? 3;
    await this.setFormatting(false);
    this.target = null;
    this.monitorSink = (line) => {
      this.onTrace?.({ kind: 'frame', text: line.slice(0, 250) });
      const frame = parseCanFrameFromLine(line);
      if (frame) onFrame(frame);
    };
    try {
      for (let round = 0; round < rounds; round += 1) {
        for (const id of ids) {
          this.checkAlive();
          await this.at(`ATCRA${id > 0x7ff ? hex8(id) : hex3(id)}`);
          const job = this.queue.then(async () => {
            this.onTrace?.({ kind: 'tx', cmd: 'ATMA' });
            await this.transport.write('ATMA\r');
            await sleep(dwellMs);
            // Any character stops ATMA; wait for the prompt before the next command.
            await this.raw(' ', 700, true);
          });
          this.queue = job.catch(() => undefined);
          await job;
          if (options.until?.()) return;
        }
        options.onRound?.(round + 1);
      }
    } finally {
      this.monitorSink = null;
      await this.at('ATAR').catch(() => undefined);
    }
  }

  async close(): Promise<void> {
    this.transport.setReceiver(null);
    this.transport.setDisconnectHandler(null);
    await this.transport.disconnect();
  }
}

export { toHex };
