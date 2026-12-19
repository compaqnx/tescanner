import { useState } from 'react';
import { getProfileInfo, PROFILES, type ProfileId } from '../../shared/profiles';
import type { Product, ShopCurrency, ShopPublicConfig } from '../../shared/shop';
import { reportEvent } from '../api';
import { usePreferences } from '../app/preferences';
import { HardwareGuide } from '../components/HardwareGuide';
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
  profile: ProfileId | 'auto';
  onProfile(profile: ProfileId | 'auto'): void;
  capacity: number | null;
  onCapacity(capacity: number | null): void;
  autoDetectEnabled?: boolean;
  manualEstimateEnabled?: boolean;
  onOpenManualEstimate?(): void;
  onConnected(transport: Transport, profileOverride?: ProfileId | 'auto'): void;
  onBack(): void;
  onOpenFaq?(): void;
  shopEnabled?: boolean;
  onOpenShop?(): void;
  products?: Product[];
  currency?: ShopCurrency;
  shopConfig?: ShopPublicConfig | null;
}

export function ConnectPanel({
  compat,
  profile,
  onProfile,
  capacity,
  onCapacity,
  autoDetectEnabled = true,
  manualEstimateEnabled = true,
  onOpenManualEstimate,
  onConnected,
  onBack,
  onOpenFaq,
  shopEnabled = true,
  onOpenShop,
  products,
  currency,
  shopConfig,
}: Props) {
  const { t } = usePreferences();
  const [baud, setBaud] = useState<number>(38400);
  const [demoCar, setDemoCar] = useState<SimulatedCarId>('kona');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const log = () => undefined;

  const connect = async (open: () => Promise<Transport>, profileOverride?: ProfileId | 'auto') => {
    setBusy(true);
    setError(null);
    try {
      onConnected(await open(), profileOverride);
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
  const selectedProfileInfo = profile === 'auto' ? undefined : getProfileInfo(profile);
  const capacityChoices = selectedProfileInfo?.capacitiesKwh ?? [];

  const renderVehicleSelect = (id: string) => (
    <div className="space-y-1">
      <label className="block text-xs font-medium text-[var(--text-2)]" htmlFor={id}>
        {t('prepare.vehicle')}
      </label>
      <select
        id={id}
        aria-label={t('prepare.vehicle')}
        className="input-control !min-h-[38px] !py-1.5 text-sm"
        value={profile}
        onChange={(e) => onProfile(e.target.value as ProfileId | 'auto')}
        disabled={busy}
      >
        {autoDetectEnabled && <option value="auto">{t('prepare.vehicle.auto')}</option>}
        {PROFILES.map((p) => (
          <option key={p.id} value={p.id}>
            {p.make === 'Any' ? p.name : `${p.make} — ${p.name}`}
          </option>
        ))}
      </select>
    </div>
  );

  const renderCapacitySelect = (id: string) => (
    <div className="space-y-1">
      <label className="block text-xs font-medium text-[var(--text-2)]" htmlFor={id}>
        {t('prepare.capacity')}
      </label>
      <select
        id={id}
        aria-label={t('prepare.capacity')}
        className="input-control !min-h-[38px] !py-1.5 text-sm"
        value={capacity ?? ''}
        onChange={(e) => onCapacity(e.target.value ? Number(e.target.value) : null)}
        disabled={busy || capacityChoices.length === 0}
      >
        <option value="">
          {capacityChoices.length === 0 && profile === 'auto'
            ? t('prepare.capacity.pickVehicle')
            : t('prepare.capacity.auto')}
        </option>
        {capacityChoices.map((kwh) => (
          <option key={kwh} value={kwh}>
            {kwh} kWh
          </option>
        ))}
      </select>
    </div>
  );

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
        {/* Option 1: Bluetooth LE (Recommended) */}
        <div
          className={`surface-card relative overflow-hidden flex flex-col justify-between p-5 sm:p-6 gap-5 transition-colors ${
            !bleReady
              ? 'opacity-75 border-[color-mix(in_srgb,var(--accent)_40%,var(--border))]'
              : 'border-[var(--accent)] hover:border-[var(--accent)]'
          }`}
        >
          <div
            aria-label={t('connect.ble.recommended')}
            className="pointer-events-none absolute top-[20px] -right-[36px] z-10 w-[148px] rotate-45 bg-[var(--accent)] py-1 text-center text-[10px] font-bold uppercase tracking-[0.08em] text-[var(--accent-fg)] shadow-sm"
          >
            {t('connect.ble.recommended')}
          </div>

          <div className="space-y-3 pr-12">
            <div className="flex items-center gap-2.5 flex-wrap">
              <span className="inline-flex h-11 w-11 items-center justify-center rounded-[6px] bg-[var(--accent-soft)] text-[var(--accent)] shrink-0">
                <Icon name="bluetooth" size={22} />
              </span>
              {!bleReady && <StatusText tone="unknown">{t('connect.notSupported')}</StatusText>}
            </div>
            <div>
              <h3 className="text-base font-bold text-[var(--text)]">{t('connect.ble')}</h3>
              <p className="text-sm text-[var(--text-2)] mt-1 leading-relaxed">{t('connect.ble.desc')}</p>
            </div>
          </div>

          <div className="space-y-2.5">
            {renderVehicleSelect('connect-ble-vehicle')}
            {renderCapacitySelect('connect-ble-capacity')}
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
            {renderVehicleSelect('connect-serial-vehicle')}
            {renderCapacitySelect('connect-serial-capacity')}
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
            <div className="space-y-1">
              <label className="block text-xs font-medium text-[var(--text-2)]" htmlFor="connect-demo-vehicle">
                {t('connect.demo.car')}
              </label>
              <select
                id="connect-demo-vehicle"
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
            </div>
            <button
              type="button"
              className="btn-base btn-primary w-full"
              disabled={busy}
              onClick={() => {
                const car = SIMULATED_CARS[demoCar];
                void connect(async () => new SimulatedElm327(car.create()), car.profile);
              }}
            >
              <Icon name="play" size={16} />
              {t('connect.demo.action')}
            </button>
          </div>
        </div>
      </div>

      <div className="hidden lg:block space-y-6">
        {manualEstimateEnabled && onOpenManualEstimate && (
          <div className="surface-card bg-[var(--surface-2)] p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="flex items-start gap-3 min-w-0">
              <span className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-[6px] bg-[var(--accent-soft)] text-[var(--accent)]">
                <Icon name="calculator" size={18} />
              </span>
              <div className="space-y-0.5 min-w-0">
                <h3 className="text-sm font-bold text-[var(--text)]">{t('connect.noObdCardTitle')}</h3>
                <p className="text-xs sm:text-sm text-[var(--text-2)] leading-relaxed">{t('connect.noObdCardBody')}</p>
              </div>
            </div>
            <button
              type="button"
              onClick={onOpenManualEstimate}
              className="btn-base btn-secondary shrink-0 w-full sm:w-auto !min-h-[40px] text-xs"
            >
              <Icon name="calculator" size={14} />
              <span>{t('connect.noObdCardAction')}</span>
              <Icon name="arrowRight" size={13} />
            </button>
          </div>
        )}

        <HardwareGuide
          mode="full"
          shopEnabled={shopEnabled}
          onOpenShop={onOpenShop}
          products={products}
          currency={currency}
          shopConfig={shopConfig}
        />
      </div>

      <div>
        <button type="button" className="btn-base btn-secondary" onClick={onBack} disabled={busy}>
          {t('common.back')}
        </button>
      </div>
    </div>
  );
}
