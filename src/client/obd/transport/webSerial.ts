import { Transport, TransportError } from './types';

/**
 * Web Serial transport (Chrome/Edge desktop). Covers USB ELM327 cables and
 * Bluetooth Classic (SPP) adapters, which the OS exposes as a COM / tty port
 * once paired. Web Bluetooth cannot reach Bluetooth Classic, so this is the
 * route for the many cheap non-BLE dongles.
 */
export function isWebSerialAvailable(): boolean {
  return typeof navigator !== 'undefined' && 'serial' in navigator;
}

export class WebSerialTransport implements Transport {
  readonly kind = 'serial' as const;
  readonly name: string;
  private receiver: ((chunk: string) => void) | null = null;
  private disconnectHandler: (() => void) | null = null;
  private reader: ReadableStreamDefaultReader<Uint8Array> | null = null;
  private closing = false;
  private readonly decoder = new TextDecoder('latin1');

  private constructor(private readonly port: SerialPort) {
    const info = port.getInfo();
    this.name = info.usbVendorId
      ? `USB serial ${info.usbVendorId.toString(16).padStart(4, '0')}:${(info.usbProductId ?? 0).toString(16).padStart(4, '0')}`
      : 'Serial port';
  }

  /** Shows the port picker (user gesture required) and opens the port. */
  static async request(baudRate: number, log: (message: string) => void): Promise<WebSerialTransport> {
    if (!isWebSerialAvailable()) {
      throw new TransportError('Web Serial is not available in this browser.', 'unsupported');
    }
    let port: SerialPort;
    try {
      port = await navigator.serial.requestPort();
    } catch (error) {
      if (error instanceof DOMException && error.name === 'NotFoundError') {
        throw new TransportError('No port was selected.', 'cancelled');
      }
      throw error;
    }
    await port.open({ baudRate, dataBits: 8, stopBits: 1, parity: 'none', bufferSize: 4096 });
    log(`Serial port open at ${baudRate} baud.`);
    const transport = new WebSerialTransport(port);
    transport.readLoop();
    return transport;
  }

  private async readLoop(): Promise<void> {
    while (this.port.readable && !this.closing) {
      this.reader = this.port.readable.getReader();
      try {
        for (;;) {
          const { value, done } = await this.reader.read();
          if (done) break;
          if (value) this.receiver?.(this.decoder.decode(value));
        }
      } catch {
        // Device unplugged or a framing error; fall through to the outer loop.
      } finally {
        this.reader.releaseLock();
        this.reader = null;
      }
      if (!this.closing) {
        this.disconnectHandler?.();
        return;
      }
    }
  }

  setReceiver(receiver: ((chunk: string) => void) | null): void {
    this.receiver = receiver;
  }

  setDisconnectHandler(handler: (() => void) | null): void {
    this.disconnectHandler = handler;
  }

  async write(text: string): Promise<void> {
    const writable = this.port.writable;
    if (!writable) throw new TransportError('Serial port is not writable.', 'io');
    const writer = writable.getWriter();
    try {
      await writer.write(new TextEncoder().encode(text));
    } finally {
      writer.releaseLock();
    }
  }

  async disconnect(): Promise<void> {
    this.closing = true;
    try {
      await this.reader?.cancel();
    } catch {
      // ignore
    }
    try {
      await this.port.close();
    } catch {
      // ignore
    }
  }
}
