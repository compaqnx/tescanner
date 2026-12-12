import { useState } from 'react';
import { SIMULATED_CARS, type SimulatedCarId } from '../obd/simulator/cars';
import { SimulatedElm327 } from '../obd/simulator/simulatedElm';
import { TransportError, type Transport } from '../obd/transport/types';
import { WebBluetoothTransport } from '../obd/transport/webBluetooth';
import { WebSerialTransport } from '../obd/transport/webSerial';
import { reportEvent } from '../api';
import { usePreferences } from '../app/preferences';
import { Banner, Icon } from '../components/ui';
import type { Compat } from './PreparePanel';

const BAUD_RATES = [38400, 9600, 57600, 115200, 230400, 500000];

interface Props {
  compat: Compat;
  onConnected(transport: Transport): void;
  onBack(): void;
}

export function ConnectPanel({ compat, onConnected, onBack }: Props) {
  const { t } = usePreferences();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [baud, setBaud] = useState(38400);
  const [demoCar, setDemoCar] = useState<SimulatedCarId>('kona');
  const log = (message: string) => console.info('[connect]', message);

  // The picker must open inside the click handler (user gesture), so each
  // option calls its transport's request() directly.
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

  return (
    <div className="stack">
      {busy && (
        <Banner kind="info" icon="bluetooth">
          {t('connect.connecting')} {t('connect.picker')}
        </Banner>
      )}
      {error && (
        <Banner kind="bad" icon="alert">
          {error}
        </Banner>
      )}
      <div className="grid grid-3">
        <button
          type="button"
          className="option"
          disabled={busy || !compat.bluetooth || !compat.secure}
          onClick={() => connect(() => WebBluetoothTransport.request(log))}
        >
          <span className="option-icon">
            <Icon name="bluetooth" size={24} />
          </span>
          <strong>{t('connect.ble')}</strong>
          <span className="muted">{compat.bluetooth ? t('connect.ble.desc') : t('connect.notSupported')}</span>
          <span className="btn btn-primary" style={{ alignSelf: 'flex-start', marginTop: 'auto' }}>
            <Icon name="bluetooth" size={16} /> {t('connect.ble.action')}
          </span>
        </button>

        <div className="option" aria-disabled={!compat.serial}>
          <span className="option-icon">
            <Icon name="usb" size={24} />
          </span>
          <strong>{t('connect.serial')}</strong>
          <span className="muted">{compat.serial ? t('connect.serial.desc') : t('connect.notSupported')}</span>
          <div className="row">
            <label className="faint" htmlFor="baud">
              {t('connect.baud')}
            </label>
            <select id="baud" className="select" style={{ width: 'auto' }} value={baud} onChange={(e) => setBaud(Number(e.target.value))} disabled={!compat.serial}>
              {BAUD_RATES.map((rate) => (
                <option key={rate} value={rate}>
                  {rate}
                </option>
              ))}
            </select>
            <button
              type="button"
              className="btn"
              disabled={busy || !compat.serial || !compat.secure}
              onClick={() => connect(() => WebSerialTransport.request(baud, log))}
            >
              <Icon name="usb" size={14} /> {t('connect.serial.action')}
            </button>
          </div>
        </div>

        <div className="option">
          <span className="option-icon">
            <Icon name="play" size={24} />
          </span>
          <strong>{t('connect.demo')}</strong>
          <span className="muted">{t('connect.demo.desc')}</span>
          <div className="row">
            <select
              aria-label={t('connect.demo.car')}
              className="select"
              style={{ flex: 1, width: 'auto' }}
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
              className="btn btn-primary"
              disabled={busy}
              onClick={() => connect(async () => new SimulatedElm327(SIMULATED_CARS[demoCar].create()))}
            >
              <Icon name="play" size={14} /> {t('connect.demo.action')}
            </button>
          </div>
        </div>
      </div>
      <div className="actions" style={{ justifyContent: 'flex-start' }}>
        <button type="button" className="btn" onClick={onBack} disabled={busy}>
          {t('common.back')}
        </button>
      </div>
    </div>
  );
}
