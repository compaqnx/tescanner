import { useState } from 'react';
import { reportEvent } from '../api';
import { usePreferences } from '../app/preferences';
import { Banner, Icon, StatusText } from '../components/ui';
import { SIMULATED_CARS, type SimulatedCarId } from '../obd/simulator/cars';
import { SimulatedElm327 } from '../obd/simulator/simulatedElm';
import { TransportError, type Transport } from '../obd/transport/types';
import { WebBluetoothTransport } from '../obd/transport/webBluetooth';
import { WebSerialTransport } from '../obd/transport/webSerial';
import type { Compat } from './PreparePanel';

const BAUD_RATES = [38400, 9600, 57600, 115200, 230400, 500000] as const;

interface Props {
  compat: Compat;
  onConnected(transport: Transport): void;
  onBack(): void;
  onOpenFaq?(): void;
}

export function ConnectPanel({ compat, onConnected, onBack, onOpenFaq }: Props) {
  const { t } = usePreferences();
  const [baud, setBaud] = useState<number>(38400);
  const [demoCar, setDemoCar] = useState<SimulatedCarId>('kona');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const log = () => undefined;

  const connect = async (open: () => Promise<Transport>) => {
    setBusy(true);
    setError(null);
    try {
      onConnected(await open());
    } catch (e) {
      if (!(e instanceof TransportError && e.code === 'cancelled')) {
        const message = e instanceof Error ? e.message : String(e);
        setError(message);
        reportEvent({ type: 'connect.failed', message });
      }
    } finally {
      setBusy(false);
    }
  };

  const bleReady = compat.bluetooth && compat.secure;
  const serialReady = compat.serial && compat.secure;

  return (
    <div className="space-y-6">
      <div className="space-y-1">
        <h2 className="text-xl font-bold text-[var(--text)]">{t('connect.title')}</h2>
      </div>

      {busy && (
        <Banner kind="info" icon="bluetooth">
          {t('connect.connecting')} {t('connect.picker')}
        </Banner>
      )}
      {error && (
        <Banner kind="bad" icon="alert">
          <div className="space-y-1.5">
            <p>{error}</p>
            {onOpenFaq && (
              <button
                type="button"
                onClick={onOpenFaq}
                className="font-semibold text-[var(--accent)] underline underline-offset-4 hover:opacity-85"
              >
                {t('faq.errorHint')}
              </button>
            )}
          </div>
        </Banner>
      )}

      {!bleReady && !serialReady && onOpenFaq && (
        <Banner kind="warn" icon="help">
          <button
            type="button"
            onClick={onOpenFaq}
            className="font-semibold text-[var(--accent)] underline underline-offset-4 hover:opacity-85"
          >
            {t('faq.errorHint')}
          </button>
        </Banner>
      )}

      <div className="grid grid-cols-1 md:grid-cols-3 gap-5 items-stretch">
        {/* Option 1: Bluetooth LE */}
        <div
          className={`surface-card flex flex-col justify-between p-5 sm:p-6 gap-5 transition-colors ${
            !bleReady ? 'opacity-65' : 'hover:border-[var(--accent)]'
          }`}
        >
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex h-11 w-11 items-center justify-center rounded-[6px] bg-[var(--accent-soft)] text-[var(--accent)]">
                <Icon name="bluetooth" size={22} />
              </span>
              {!bleReady && <StatusText tone="unknown">{t('connect.notSupported')}</StatusText>}
            </div>
            <div>
              <h3 className="text-base font-bold text-[var(--text)]">{t('connect.ble')}</h3>
              <p className="text-sm text-[var(--text-2)] mt-1 leading-relaxed">{t('connect.ble.desc')}</p>
            </div>
          </div>

          <button
            type="button"
            className="btn-base btn-primary w-full"
            disabled={busy || !bleReady}
            onClick={() => connect(() => WebBluetoothTransport.request(log))}
          >
            <Icon name="bluetooth" size={16} />
            {t('connect.ble.action')}
          </button>
        </div>

        {/* Option 2: USB / Bluetooth Classic Serial */}
        <div
          className={`surface-card flex flex-col justify-between p-5 sm:p-6 gap-5 transition-colors ${
            !serialReady ? 'opacity-65' : 'hover:border-[var(--accent)]'
          }`}
        >
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex h-11 w-11 items-center justify-center rounded-[6px] bg-[var(--accent-soft)] text-[var(--accent)]">
                <Icon name="usb" size={22} />
              </span>
              {!serialReady && <StatusText tone="unknown">{t('connect.notSupported')}</StatusText>}
            </div>
            <div>
              <h3 className="text-base font-bold text-[var(--text)]">{t('connect.serial')}</h3>
              <p className="text-sm text-[var(--text-2)] mt-1 leading-relaxed">{t('connect.serial.desc')}</p>
            </div>
          </div>

          <div className="space-y-2.5">
            <div className="flex items-center gap-2.5">
              <label className="text-xs font-medium text-[var(--text-2)] whitespace-nowrap" htmlFor="baud">
                {t('connect.baud')}
              </label>
              <select
                id="baud"
                className="input-control mono !min-h-[38px] !py-1.5 text-sm"
                value={baud}
                onChange={(e) => setBaud(Number(e.target.value))}
                disabled={!compat.serial}
              >
                {BAUD_RATES.map((rate) => (
                  <option key={rate} value={rate}>
                    {rate}
                  </option>
                ))}
              </select>
            </div>
            <button
              type="button"
              className="btn-base btn-secondary w-full"
              disabled={busy || !serialReady}
              onClick={() => connect(() => WebSerialTransport.request(baud, log))}
            >
              <Icon name="usb" size={16} />
              {t('connect.serial.action')}
            </button>
          </div>
        </div>

        {/* Option 3: Demo Simulator */}
        <div className="surface-card flex flex-col justify-between p-5 sm:p-6 gap-5 hover:border-[var(--accent)] transition-colors">
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex h-11 w-11 items-center justify-center rounded-[6px] bg-[var(--good-soft)] text-[var(--good)]">
                <Icon name="play" size={22} />
              </span>
              <StatusText tone="info">DEMO</StatusText>
            </div>
            <div>
              <h3 className="text-base font-bold text-[var(--text)]">{t('connect.demo')}</h3>
              <p className="text-sm text-[var(--text-2)] mt-1 leading-relaxed">{t('connect.demo.desc')}</p>
            </div>
          </div>

          <div className="space-y-2.5">
            <select
              aria-label={t('connect.demo.car')}
              className="input-control !min-h-[38px] !py-1.5 text-sm"
              value={demoCar}
              onChange={(e) => setDemoCar(e.target.value as SimulatedCarId)}
            >
              {Object.entries(SIMULATED_CARS).map(([id, car]) => (
                <option key={id} value={id}>
                  {car.label}
                </option>
              ))}
            </select>
            <button
              type="button"
              className="btn-base btn-primary w-full"
              disabled={busy}
              onClick={() => connect(async () => new SimulatedElm327(SIMULATED_CARS[demoCar].create()))}
            >
              <Icon name="play" size={16} />
              {t('connect.demo.action')}
            </button>
          </div>
        </div>
      </div>

      <div>
        <button type="button" className="btn-base btn-secondary" onClick={onBack} disabled={busy}>
          {t('common.back')}
        </button>
      </div>
    </div>
  );
}
