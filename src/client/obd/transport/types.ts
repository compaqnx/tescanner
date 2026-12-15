import type { TransportKind } from '../../../shared/report';

/**
 * A byte pipe to an ELM327-compatible adapter. Everything above this layer
 * (ELM327 protocol, ISO-TP, vehicle profiles) is transport-agnostic, so a new
 * link type (e.g. WebUSB, WebSocket bridge) only needs this interface.
 */
export interface Transport {
  readonly kind: TransportKind;
  /** Human-readable adapter name (BLE device name, "Serial port", ...). */
  readonly name: string;
  write(text: string): Promise<void>;
  /** Receives raw text chunks as they arrive. One listener at a time. */
  setReceiver(receiver: ((chunk: string) => void) | null): void;
  /** Called once if the link drops without disconnect() being called. */
  setDisconnectHandler(handler: (() => void) | null): void;
  disconnect(): Promise<void>;
}

export class TransportError extends Error {
  constructor(
    message: string,
    readonly code: 'unsupported' | 'cancelled' | 'no-characteristics' | 'io',
  ) {
    super(message);
    this.name = 'TransportError';
  }
}
