import { Transport, TransportError } from './types';

/**
 * GATT services exposed by ELM327/STN-compatible BLE OBD adapters.
 * Web Bluetooth only lets a page touch services listed up front
 * (optionalServices), so every known serial-over-BLE layout is declared here.
 * Order = preference when an adapter exposes more than one.
 */
export const OBD_BLE_SERVICES: BluetoothServiceUUID[] = [
  '0000fff0-0000-1000-8000-00805f9b34fb', // vGate iCar Pro BLE, Veepeak, most ELM327 BLE clones (FFF1 notify / FFF2 write)
  '000018f0-0000-1000-8000-00805f9b34fb', // vGate / vLinker variants (2AF0 notify / 2AF1 write)
  'e7810a71-73ae-499d-8c15-faa9aef0c3f2', // Microchip transparent UART: vLinker FS/MC BLE, OBDLink CX and others
  '0000ffe0-0000-1000-8000-00805f9b34fb', // HM-10 style serial (FFE1 notify+write)
  '6e400001-b5a3-f393-e0a9-e50e24dcca9e', // Nordic UART service
  '0000ae30-0000-1000-8000-00805f9b34fb', // some generic BLE ELM327 clones
];

/** Default BLE ATT payload (MTU 23 − 3). Web Bluetooth cannot negotiate larger. */
const BLE_CHUNK = 20;

export function isWebBluetoothAvailable(): boolean {
  return typeof navigator !== 'undefined' && 'bluetooth' in navigator;
}

export class WebBluetoothTransport implements Transport {
  readonly kind = 'ble' as const;
  private receiver: ((chunk: string) => void) | null = null;
  private disconnectHandler: (() => void) | null = null;
  private writeChain: Promise<void> = Promise.resolve();
  private closing = false;
  private readonly decoder = new TextDecoder('latin1');

  private constructor(
    private readonly device: BluetoothDevice,
    private readonly notifyChar: BluetoothRemoteGATTCharacteristic,
    private readonly writeChar: BluetoothRemoteGATTCharacteristic,
  ) {
    this.onNotify = this.onNotify.bind(this);
    this.onDisconnected = this.onDisconnected.bind(this);
  }

  get name(): string {
    return this.device.name || 'BLE OBD adapter';
  }

  /**
   * Shows the browser's device picker and connects. Must be called from a user
   * gesture (click). All nearby devices are listed because adapters advertise
   * inconsistent names ("OBDII", "IOS-Vlink", "V-LINK", "Android-Vlink", ...).
   */
  static async request(log: (message: string) => void): Promise<WebBluetoothTransport> {
    if (!isWebBluetoothAvailable()) {
      throw new TransportError('Web Bluetooth is not available in this browser.', 'unsupported');
    }
    if (!(await navigator.bluetooth.getAvailability().catch(() => true))) {
      throw new TransportError('Bluetooth is turned off or not present on this device.', 'unsupported');
    }

    let device: BluetoothDevice;
    try {
      device = await navigator.bluetooth.requestDevice({
        acceptAllDevices: true,
        optionalServices: OBD_BLE_SERVICES,
      });
    } catch (error) {
      if (error instanceof DOMException && error.name === 'NotFoundError') {
        throw new TransportError('No adapter was selected.', 'cancelled');
      }
      throw error;
    }

    log(`Selected ${device.name ?? '(unnamed)'} — connecting GATT…`);
    if (!device.gatt) throw new TransportError('Device has no GATT server.', 'no-characteristics');
    const server = await device.gatt.connect();

    const services = await server.getPrimaryServices().catch(() => [] as BluetoothRemoteGATTService[]);
    services.sort(
      (a, b) => rank(a.uuid) - rank(b.uuid),
    );
    log(`Found ${services.length} OBD-capable service(s): ${services.map((s) => s.uuid.slice(4, 8)).join(', ') || 'none'}`);

    for (const service of services) {
      const characteristics = await service.getCharacteristics().catch(() => []);
      const notify = characteristics.find((c) => c.properties.notify) ?? characteristics.find((c) => c.properties.indicate);
      const write =
        characteristics.find((c) => c.properties.writeWithoutResponse) ??
        characteristics.find((c) => c.properties.write);
      if (notify && write) {
        log(`Using service ${service.uuid.slice(4, 8)}: notify ${notify.uuid.slice(4, 8)}, write ${write.uuid.slice(4, 8)}`);
        const transport = new WebBluetoothTransport(device, notify, write);
        await transport.start();
        return transport;
      }
    }

    server.disconnect();
    throw new TransportError(
      'This device does not expose a known OBD serial service. Is it an ELM327-compatible BLE adapter?',
      'no-characteristics',
    );
  }

  private async start(): Promise<void> {
    this.notifyChar.addEventListener('characteristicvaluechanged', this.onNotify);
    this.device.addEventListener('gattserverdisconnected', this.onDisconnected);
    await this.notifyChar.startNotifications();
  }

  private onNotify(event: Event): void {
    const value = (event.target as BluetoothRemoteGATTCharacteristic).value;
    if (value) this.receiver?.(this.decoder.decode(value));
  }

  private onDisconnected(): void {
    if (!this.closing) this.disconnectHandler?.();
  }

  setReceiver(receiver: ((chunk: string) => void) | null): void {
    this.receiver = receiver;
  }

  setDisconnectHandler(handler: (() => void) | null): void {
    this.disconnectHandler = handler;
  }

  write(text: string): Promise<void> {
    const bytes = new TextEncoder().encode(text);
    // Writes are serialised: GATT rejects overlapping operations.
    const job = this.writeChain.then(async () => {
      for (let offset = 0; offset < bytes.length; offset += BLE_CHUNK) {
        const chunk = bytes.slice(offset, offset + BLE_CHUNK);
        if (this.writeChar.properties.writeWithoutResponse) {
          await this.writeChar.writeValueWithoutResponse(chunk);
        } else {
          await this.writeChar.writeValueWithResponse(chunk);
        }
      }
    });
    this.writeChain = job.catch(() => undefined);
    return job.catch((error: unknown) => {
      throw new TransportError(`Bluetooth write failed: ${error instanceof Error ? error.message : String(error)}`, 'io');
    });
  }

  async disconnect(): Promise<void> {
    this.closing = true;
    this.notifyChar.removeEventListener('characteristicvaluechanged', this.onNotify);
    this.device.removeEventListener('gattserverdisconnected', this.onDisconnected);
    try {
      await this.notifyChar.stopNotifications();
    } catch {
      // Already disconnected.
    }
    this.device.gatt?.disconnect();
  }
}

function rank(uuid: string): number {
  const index = OBD_BLE_SERVICES.indexOf(uuid.toLowerCase());
  return index < 0 ? OBD_BLE_SERVICES.length : index;
}
