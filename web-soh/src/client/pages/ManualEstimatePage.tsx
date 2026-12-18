import { useMemo, useState } from 'react';
import type { Verdict } from '../../shared/health';
import { formatNumber, type MessageKey } from '../../shared/i18n';
import {
  CHARGER_TYPES,
  CHEMISTRIES,
  ENERGY_SOURCES,
  estimateManualBatterySoh,
  MANUAL_ESTIMATE_MAX_SESSIONS,
  type BatteryChemistry,
  type ChargerType,
  type EnergySource,
  type ManualChargingSession,
  type ManualEstimateInput,
  type ManualEstimateResult,
  type SessionMediaItem,
} from '../../shared/manualSoh';
import { getProfileInfo, PROFILES } from '../../shared/profiles';
import { submitManualEstimate } from '../api';
import { usePreferences } from '../app/preferences';
import { Gauge } from '../components/Gauge';
import { SessionMediaUpload } from '../components/SessionMediaUpload';
import { Banner, Card, Icon, StatusText } from '../components/ui';

const VERDICT_COLOR: Record<Verdict, string> = {
  excellent: 'var(--good)',
  good: 'var(--good)',
  fair: 'var(--watch)',
  poor: 'var(--bad)',
  check: 'var(--bad)',
  unknown: 'var(--text-3)',
};

const NEW_SESSION = (idx: number): ManualChargingSession => ({
  id: `sess-${Date.now().toString(36)}-${idx}-${Math.random().toString(36).slice(2, 6)}`,
  label: '',
  date: '',
  chargerType: 'ac_wallbox',
  energySource: 'charger_meter',
  startSocPct: 20,
  endSocPct: 80,
  energyKwh: 38.5,
  ambientTempC: 18,
  powerKw: 11,
  durationMin: null,
  climateOrPreconditioningOn: false,
  media: [],
});

const SAMPLE_INPUT: ManualEstimateInput = {
  vehicle: {
    profileId: 'hyundai-kia',
    customName: 'Hyundai Kona Electric 64 kWh',
    originalUsableKwh: 64,
    chemistry: 'nmc',
    vehicleAgeYears: 4.5,
    odometerKm: 78500,
    originalRatedRangeKm: 484,
  },
  sessions: [
    {
      id: 'sample-1',
      label: 'Home AC Wallbox 11 kW',
      date: '2026-12-08',
      chargerType: 'ac_wallbox',
      energySource: 'charger_meter',
      startSocPct: 18,
      endSocPct: 82,
      energyKwh: 41.2,
      ambientTempC: 16,
      powerKw: 11,
      durationMin: 225,
      climateOrPreconditioningOn: false,
      media: [],
    },
    {
      id: 'sample-2',
      label: 'Car Screen Net Report (Weekend)',
      date: '2026-12-12',
      chargerType: 'ac_wallbox',
      energySource: 'car_net',
      startSocPct: 24,
      endSocPct: 79,
      energyKwh: 32.1,
      ambientTempC: 14,
      powerKw: 7.4,
      durationMin: 260,
      climateOrPreconditioningOn: false,
      media: [],
    },
    {
      id: 'sample-3',
      label: 'Highway DC Fast Top-up',
      date: '2026-12-15',
      chargerType: 'dc_fast',
      energySource: 'charger_meter',
      startSocPct: 15,
      endSocPct: 68,
      energyKwh: 33.4,
      ambientTempC: 8,
      powerKw: 72,
      durationMin: 34,
      climateOrPreconditioningOn: false,
      media: [],
    },
  ],
  corroboration: {
    bmsDisplayedUsableKwh: null,
    fullChargeRangeKm: 432,
    tripDistanceKm: 245,
    tripConsumptionKwhPer100km: 15.8,
    tripSocUsedPct: 66,
  },
};

function numOrNull(raw: string): number | null {
  if (raw.trim() === '') return null;
  const n = Number(raw);
  return Number.isFinite(n) ? n : null;
}

export function ManualEstimatePage({
  enabled,
  onStartObd,
  onStartDemo,
  shopEnabled,
  onOpenShop,
}: {
  enabled: boolean;
  onStartObd(): void;
  onStartDemo(): void;
  shopEnabled?: boolean;
  onOpenShop?(): void;
}) {
  const { t, locale } = usePreferences();

  const [profileId, setProfileId] = useState<string>('hyundai-kia');
  const [customName, setCustomName] = useState<string>('');
  const [originalUsableKwh, setOriginalUsableKwh] = useState<number>(64);
  const [chemistry, setChemistry] = useState<BatteryChemistry>('nmc');
  const [vehicleAgeYears, setVehicleAgeYears] = useState<number | null>(null);
  const [odometerKm, setOdometerKm] = useState<number | null>(null);
  const [originalRatedRangeKm, setOriginalRatedRangeKm] = useState<number | null>(null);

  const [sessions, setSessions] = useState<ManualChargingSession[]>(() => [NEW_SESSION(1)]);

  const [bmsDisplayedUsableKwh, setBmsDisplayedUsableKwh] = useState<number | null>(null);
  const [fullChargeRangeKm, setFullChargeRangeKm] = useState<number | null>(null);
  const [tripDistanceKm, setTripDistanceKm] = useState<number | null>(null);
  const [tripConsumptionKwhPer100km, setTripConsumptionKwhPer100km] = useState<number | null>(null);
  const [tripSocUsedPct, setTripSocUsedPct] = useState<number | null>(null);

  const [corOpen, setCorOpen] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const [serverResult, setServerResult] = useState<ManualEstimateResult | null>(null);
  const [serverError, setServerError] = useState<string | null>(null);
  const [copiedNotice, setCopiedNotice] = useState(false);

  const selectableProfiles = useMemo(() => PROFILES.filter((p) => p.id !== 'generic'), []);
  const selectedProfile = profileId === 'custom' ? undefined : getProfileInfo(profileId);
  const trimCapacities = selectedProfile?.capacitiesKwh ?? [];

  const currentInput = useMemo<ManualEstimateInput>(
    () => ({
      vehicle: {
        profileId,
        customName: customName.trim() || undefined,
        originalUsableKwh: Number.isFinite(originalUsableKwh) && originalUsableKwh >= 5 ? originalUsableKwh : 60,
        chemistry,
        vehicleAgeYears,
        odometerKm,
        originalRatedRangeKm,
      },
      sessions: sessions.map((s) => ({
        ...s,
        startSocPct: Math.min(99, Math.max(0, Number(s.startSocPct) || 0)),
        endSocPct: Math.min(100, Math.max(1, Number(s.endSocPct) || 1)),
        energyKwh: Math.min(250, Math.max(0.2, Number(s.energyKwh) || 0.2)),
      })),
      corroboration: {
        bmsDisplayedUsableKwh,
        fullChargeRangeKm,
        tripDistanceKm,
        tripConsumptionKwhPer100km,
        tripSocUsedPct,
      },
    }),
    [
      profileId,
      customName,
      originalUsableKwh,
      chemistry,
      vehicleAgeYears,
      odometerKm,
      originalRatedRangeKm,
      sessions,
      bmsDisplayedUsableKwh,
      fullChargeRangeKm,
      tripDistanceKm,
      tripConsumptionKwhPer100km,
      tripSocUsedPct,
    ],
  );

  // Instant reactive estimate in browser; replaced by authoritative server result when verified.
  const localResult = useMemo(() => estimateManualBatterySoh(currentInput), [currentInput]);
  const result = serverResult ?? localResult;

  if (!enabled) {
    return (
      <div className="max-w-2xl mx-auto py-8">
        <Card title={t('manual.disabledTitle')} icon="calculator">
          <div className="space-y-4">
            <p className="text-sm text-[var(--text-2)] leading-relaxed">{t('manual.disabledBody')}</p>
            <div className="flex flex-wrap items-center gap-3">
              <button type="button" className="btn-base btn-ink" onClick={onStartObd}>
                <span>{t('hero.startScan')}</span>
                <Icon name="arrowRight" size={15} />
              </button>
              <button type="button" className="btn-base btn-secondary" onClick={onStartDemo}>
                <span>{t('hero.tryDemo')}</span>
                <Icon name="arrowRight" size={15} />
              </button>
            </div>
          </div>
        </Card>
      </div>
    );
  }

  const handleProfileChange = (nextId: string) => {
    setServerResult(null);
    setProfileId(nextId);
    if (nextId === 'custom') {
      setChemistry('unknown');
      return;
    }
    const info = getProfileInfo(nextId);
    if (info && info.capacitiesKwh.length > 0) {
      const midIndex = Math.min(info.capacitiesKwh.length - 1, Math.floor(info.capacitiesKwh.length / 2));
      setOriginalUsableKwh(info.capacitiesKwh[midIndex]!);
    }
    if (nextId === 'tesla-sx') setChemistry('nca');
    else if (nextId === 'byd') setChemistry('lfp');
    else setChemistry('nmc');
  };

  const updateSession = <K extends keyof ManualChargingSession>(id: string, key: K, value: ManualChargingSession[K]) => {
    setServerResult(null);
    setSessions((prev) => prev.map((s) => (s.id === id ? { ...s, [key]: value } : s)));
  };

  const addSession = () => {
    if (sessions.length >= MANUAL_ESTIMATE_MAX_SESSIONS) return;
    setServerResult(null);
    setSessions((prev) => [...prev, NEW_SESSION(prev.length + 1)]);
  };

  const removeSession = (id: string) => {
    setServerResult(null);
    setSessions((prev) => prev.filter((s) => s.id !== id));
  };

  const loadSample = () => {
    setServerResult(null);
    setServerError(null);
    setProfileId(SAMPLE_INPUT.vehicle.profileId ?? 'hyundai-kia');
    setCustomName(SAMPLE_INPUT.vehicle.customName ?? '');
    setOriginalUsableKwh(SAMPLE_INPUT.vehicle.originalUsableKwh);
    setChemistry(SAMPLE_INPUT.vehicle.chemistry ?? 'nmc');
    setVehicleAgeYears(SAMPLE_INPUT.vehicle.vehicleAgeYears ?? null);
    setOdometerKm(SAMPLE_INPUT.vehicle.odometerKm ?? null);
    setOriginalRatedRangeKm(SAMPLE_INPUT.vehicle.originalRatedRangeKm ?? null);
    setSessions(SAMPLE_INPUT.sessions.map((s) => ({ ...s, media: [] })));
    setBmsDisplayedUsableKwh(SAMPLE_INPUT.corroboration?.bmsDisplayedUsableKwh ?? null);
    setFullChargeRangeKm(SAMPLE_INPUT.corroboration?.fullChargeRangeKm ?? null);
    setTripDistanceKm(SAMPLE_INPUT.corroboration?.tripDistanceKm ?? null);
    setTripConsumptionKwhPer100km(SAMPLE_INPUT.corroboration?.tripConsumptionKwhPer100km ?? null);
    setTripSocUsedPct(SAMPLE_INPUT.corroboration?.tripSocUsedPct ?? null);
    setCorOpen(true);
  };

  const resetAll = () => {
    setServerResult(null);
    setServerError(null);
    setProfileId('hyundai-kia');
    setCustomName('');
    setOriginalUsableKwh(64);
    setChemistry('nmc');
    setVehicleAgeYears(null);
    setOdometerKm(null);
    setOriginalRatedRangeKm(null);
    setSessions([NEW_SESSION(1)]);
    setBmsDisplayedUsableKwh(null);
    setFullChargeRangeKm(null);
    setTripDistanceKm(null);
    setTripConsumptionKwhPer100km(null);
    setTripSocUsedPct(null);
    setCorOpen(false);
  };

  const verifyOnServer = async () => {
    setVerifying(true);
    setServerError(null);
    try {
      const res = await submitManualEstimate(currentInput);
      setServerResult(res.result);
    } catch (e) {
      setServerError(e instanceof Error ? e.message : String(e));
    } finally {
      setVerifying(false);
    }
  };

  const copySummary = async () => {
    const lines = [
      `${result.vehicleLabel}`,
      `Estimated SOH: ${result.estimatedSohPct !== null ? `${result.estimatedSohPct}%` : 'N/A'} (${t(`verdict.${result.verdict}` as MessageKey)})`,
      result.confidenceLowPct !== null && result.confidenceHighPct !== null
        ? `Confidence range: ${result.confidenceLowPct}% - ${result.confidenceHighPct}% (±${result.marginPct}%) [${result.confidenceLevel.toUpperCase()} ${result.confidenceScore}/100]`
        : '',
      result.estimatedUsableKwh !== null
        ? `Usable capacity: ${result.estimatedUsableKwh} kWh / ${result.originalUsableKwh} kWh (-${result.capacityLossKwh} kWh)`
        : '',
      result.estimatedRealRangeKm !== null ? `Estimated 100% range: ${result.estimatedRealRangeKm} km` : '',
      `Charging sessions analyzed: ${result.chargingSummary.validSessionCount}/${result.chargingSummary.sessionCount}`,
    ].filter(Boolean);
    try {
      await navigator.clipboard.writeText(lines.join('\n'));
      setCopiedNotice(true);
      setTimeout(() => setCopiedNotice(false), 3000);
    } catch {
      // ignore clipboard restrictions
    }
  };

  const sohText = result.estimatedSohPct === null ? '—' : `${formatNumber(locale, result.estimatedSohPct, 1)}%`;

  return (
    <div className="space-y-6">
      {/* Header strip */}
      <section className="pb-6 border-b border-[var(--border)] flex flex-col lg:flex-row lg:items-end justify-between gap-5">
        <div className="max-w-3xl space-y-2.5">
          <div className="inline-flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-[var(--accent)]">
            <Icon name="calculator" size={15} />
            <span>{t('nav.estimate')}</span>
          </div>
          <h1 className="text-3xl sm:text-4xl font-bold text-[var(--text)] leading-[1.08] tracking-[-0.03em]">
            {t('manual.title')}
          </h1>
          <p className="text-sm sm:text-base text-[var(--text-2)] leading-relaxed max-w-2xl">
            {t('manual.subtitle')}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <button type="button" onClick={loadSample} className="btn-base btn-secondary !min-h-[40px] !text-xs">
            <Icon name="bolt" size={14} />
            <span>{t('manual.loadSample')}</span>
          </button>
          <button type="button" onClick={resetAll} className="btn-base btn-secondary !min-h-[40px] !text-xs">
            <Icon name="refresh" size={14} />
            <span>{t('manual.reset')}</span>
          </button>
          <button type="button" onClick={onStartObd} className="btn-base btn-ink !min-h-[40px] !text-xs">
            <Icon name="bluetooth" size={14} />
            <span>{t('manual.switchToObd')}</span>
          </button>
        </div>
      </section>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left/Main column: Inputs */}
        <div className="lg:col-span-7 space-y-6">
          {/* 1. Vehicle Baseline */}
          <Card title={t('manual.vehicleCard')} icon="car">
            <div className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <label htmlFor="manual-profile" className="block text-xs font-medium text-[var(--text-2)]">
                    {t('manual.vehicleProfile')}
                  </label>
                  <select
                    id="manual-profile"
                    className="input-control"
                    value={profileId}
                    onChange={(e) => handleProfileChange(e.target.value)}
                  >
                    {selectableProfiles.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.make} — {p.name}
                      </option>
                    ))}
                    <option value="custom">{t('manual.vehicleCustom')}</option>
                  </select>
                </div>

                <div className="space-y-1.5">
                  <label htmlFor="manual-custom-name" className="block text-xs font-medium text-[var(--text-2)]">
                    {t('manual.customName')}
                  </label>
                  <input
                    id="manual-custom-name"
                    type="text"
                    maxLength={100}
                    className="input-control"
                    value={customName}
                    placeholder={t('manual.customNamePlaceholder')}
                    onChange={(e) => {
                      setServerResult(null);
                      setCustomName(e.target.value);
                    }}
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                {trimCapacities.length > 0 && (
                  <div className="space-y-1.5">
                    <label htmlFor="manual-trim" className="block text-xs font-medium text-[var(--text-2)]">
                      {t('manual.trimCapacity')}
                    </label>
                    <select
                      id="manual-trim"
                      className="input-control mono"
                      value={trimCapacities.includes(originalUsableKwh) ? String(originalUsableKwh) : ''}
                      onChange={(e) => {
                        if (!e.target.value) return;
                        setServerResult(null);
                        setOriginalUsableKwh(Number(e.target.value));
                      }}
                    >
                      <option value="">{t('manual.trimCustom')}</option>
                      {trimCapacities.map((kwh) => (
                        <option key={kwh} value={kwh}>
                          {kwh} kWh
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                <div className="space-y-1.5">
                  <label htmlFor="manual-orig-kwh" className="block text-xs font-medium text-[var(--text-2)]">
                    {t('manual.originalKwh')}
                  </label>
                  <input
                    id="manual-orig-kwh"
                    type="number"
                    min={5}
                    max={250}
                    step={0.1}
                    className="input-control mono tabular-nums"
                    value={originalUsableKwh}
                    onChange={(e) => {
                      setServerResult(null);
                      setOriginalUsableKwh(Number(e.target.value) || 0);
                    }}
                  />
                </div>

                <div className="space-y-1.5">
                  <label htmlFor="manual-chem" className="block text-xs font-medium text-[var(--text-2)]">
                    {t('manual.chemistry')}
                  </label>
                  <select
                    id="manual-chem"
                    className="input-control"
                    value={chemistry}
                    onChange={(e) => {
                      setServerResult(null);
                      setChemistry(e.target.value as BatteryChemistry);
                    }}
                  >
                    {CHEMISTRIES.map((c) => (
                      <option key={c} value={c}>
                        {t(`manual.chemistry.${c}` as MessageKey)}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
              <p className="text-xs text-[var(--text-3)]">{t('manual.originalKwhHint')}</p>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 pt-3 border-t border-[var(--border)]">
                <div className="space-y-1.5">
                  <label htmlFor="manual-age" className="block text-xs font-medium text-[var(--text-2)]">
                    {t('manual.ageYears')}
                  </label>
                  <input
                    id="manual-age"
                    type="number"
                    min={0}
                    max={35}
                    step={0.5}
                    placeholder="e.g. 3.5"
                    className="input-control mono tabular-nums"
                    value={vehicleAgeYears ?? ''}
                    onChange={(e) => {
                      setServerResult(null);
                      setVehicleAgeYears(numOrNull(e.target.value));
                    }}
                  />
                </div>

                <div className="space-y-1.5">
                  <label htmlFor="manual-odo" className="block text-xs font-medium text-[var(--text-2)]">
                    {t('manual.odometerKm')}
                  </label>
                  <input
                    id="manual-odo"
                    type="number"
                    min={0}
                    max={2000000}
                    step={100}
                    placeholder="e.g. 65000"
                    className="input-control mono tabular-nums"
                    value={odometerKm ?? ''}
                    onChange={(e) => {
                      setServerResult(null);
                      setOdometerKm(numOrNull(e.target.value));
                    }}
                  />
                </div>

                <div className="space-y-1.5">
                  <label htmlFor="manual-rated-range" className="block text-xs font-medium text-[var(--text-2)]">
                    {t('manual.ratedRangeKm')}
                  </label>
                  <input
                    id="manual-rated-range"
                    type="number"
                    min={40}
                    max={1500}
                    step={1}
                    placeholder="e.g. 484"
                    className="input-control mono tabular-nums"
                    value={originalRatedRangeKm ?? ''}
                    onChange={(e) => {
                      setServerResult(null);
                      setOriginalRatedRangeKm(numOrNull(e.target.value));
                    }}
                  />
                </div>
              </div>
            </div>
          </Card>

          {/* 2. Charging Sessions */}
          <Card
            title={t('manual.sessionsCard')}
            subtitle={t('manual.sessionsSubtitle')}
            icon="bolt"
            actions={
              <button
                type="button"
                onClick={addSession}
                disabled={sessions.length >= MANUAL_ESTIMATE_MAX_SESSIONS}
                className="btn-base btn-primary !min-h-[38px] !px-3 text-xs"
              >
                <Icon name="plus" size={14} />
                <span>{t('manual.addSession')}</span>
              </button>
            }
          >
            <div className="space-y-4">
              {sessions.map((session, index) => {
                const analysis = localResult.sessionResults[index];
                const delta = session.endSocPct - session.startSocPct;
                return (
                  <div
                    key={session.id}
                    className="rounded-[8px] border border-[var(--border)] bg-[var(--surface-2)] p-4 space-y-4"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-[var(--border)]">
                      <div className="flex flex-wrap items-center gap-2 min-w-0 flex-1">
                        <span className="mono text-xs font-bold text-[var(--accent)]">
                          {t('manual.sessionLabel', { n: index + 1 })}
                        </span>
                        <input
                          type="text"
                          maxLength={80}
                          placeholder={t('manual.sessionNamePlaceholder')}
                          value={session.label ?? ''}
                          onChange={(e) => updateSession(session.id, 'label', e.target.value)}
                          className="input-control !min-h-[34px] !py-1 text-xs flex-1 min-w-[160px]"
                        />
                      </div>

                      {sessions.length > 1 && (
                        <button
                          type="button"
                          onClick={() => removeSession(session.id)}
                          aria-label={t('manual.removeSession')}
                          title={t('manual.removeSession')}
                          className="inline-flex h-8 items-center gap-1 rounded-[5px] border border-[var(--border)] bg-[var(--surface)] px-2.5 text-xs font-medium text-[var(--text-2)] hover:text-[var(--bad)] hover:border-[var(--bad)] transition-colors"
                        >
                          <Icon name="trash" size={13} />
                          <span className="hidden sm:inline">{t('manual.removeSession')}</span>
                        </button>
                      )}
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                      <div className="space-y-1">
                        <label htmlFor={`charger-${session.id}`} className="block text-xs font-medium text-[var(--text-2)]">
                          {t('manual.chargerType')}
                        </label>
                        <select
                          id={`charger-${session.id}`}
                          className="input-control !min-h-[38px] !py-1.5 text-xs"
                          value={session.chargerType}
                          onChange={(e) => updateSession(session.id, 'chargerType', e.target.value as ChargerType)}
                        >
                          {CHARGER_TYPES.map((ct) => (
                            <option key={ct} value={ct}>
                              {t(`manual.charger.${ct}` as MessageKey)}
                            </option>
                          ))}
                        </select>
                      </div>

                      <div className="space-y-1">
                        <label htmlFor={`source-${session.id}`} className="block text-xs font-medium text-[var(--text-2)]">
                          {t('manual.energySource')}
                        </label>
                        <select
                          id={`source-${session.id}`}
                          className="input-control !min-h-[38px] !py-1.5 text-xs"
                          value={session.energySource}
                          onChange={(e) => updateSession(session.id, 'energySource', e.target.value as EnergySource)}
                        >
                          {ENERGY_SOURCES.map((es) => (
                            <option key={es} value={es}>
                              {t(`manual.source.${es}` as MessageKey)}
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>

                    <div className="grid grid-cols-3 gap-3">
                      <div className="space-y-1">
                        <label htmlFor={`start-${session.id}`} className="block text-xs font-medium text-[var(--text-2)]">
                          {t('manual.startSoc')}
                        </label>
                        <input
                          id={`start-${session.id}`}
                          type="number"
                          min={0}
                          max={99}
                          step={1}
                          className="input-control mono tabular-nums !min-h-[38px]"
                          value={session.startSocPct}
                          onChange={(e) => updateSession(session.id, 'startSocPct', Number(e.target.value) || 0)}
                        />
                      </div>

                      <div className="space-y-1">
                        <label htmlFor={`end-${session.id}`} className="block text-xs font-medium text-[var(--text-2)]">
                          {t('manual.endSoc')}
                        </label>
                        <input
                          id={`end-${session.id}`}
                          type="number"
                          min={1}
                          max={100}
                          step={1}
                          className="input-control mono tabular-nums !min-h-[38px]"
                          value={session.endSocPct}
                          onChange={(e) => updateSession(session.id, 'endSocPct', Number(e.target.value) || 0)}
                        />
                      </div>

                      <div className="space-y-1">
                        <label htmlFor={`kwh-${session.id}`} className="block text-xs font-medium text-[var(--text-2)]">
                          {t('manual.energyKwh')}
                        </label>
                        <input
                          id={`kwh-${session.id}`}
                          type="number"
                          min={0.2}
                          max={250}
                          step={0.1}
                          className="input-control mono tabular-nums !min-h-[38px]"
                          value={session.energyKwh}
                          onChange={(e) => updateSession(session.id, 'energyKwh', Number(e.target.value) || 0)}
                        />
                      </div>
                    </div>

                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                      <div className="space-y-1">
                        <label htmlFor={`temp-${session.id}`} className="block text-[11px] font-medium text-[var(--text-3)]">
                          {t('manual.ambientTemp')}
                        </label>
                        <input
                          id={`temp-${session.id}`}
                          type="number"
                          min={-40}
                          max={60}
                          step={1}
                          placeholder="18"
                          className="input-control mono tabular-nums !min-h-[36px] text-xs"
                          value={session.ambientTempC ?? ''}
                          onChange={(e) => updateSession(session.id, 'ambientTempC', numOrNull(e.target.value))}
                        />
                      </div>

                      <div className="space-y-1">
                        <label htmlFor={`power-${session.id}`} className="block text-[11px] font-medium text-[var(--text-3)]">
                          {t('manual.powerKw')}
                        </label>
                        <input
                          id={`power-${session.id}`}
                          type="number"
                          min={0.5}
                          max={500}
                          step={0.1}
                          placeholder="11"
                          className="input-control mono tabular-nums !min-h-[36px] text-xs"
                          value={session.powerKw ?? ''}
                          onChange={(e) => updateSession(session.id, 'powerKw', numOrNull(e.target.value))}
                        />
                      </div>

                      <div className="space-y-1">
                        <label htmlFor={`dur-${session.id}`} className="block text-[11px] font-medium text-[var(--text-3)]">
                          {t('manual.durationMin')}
                        </label>
                        <input
                          id={`dur-${session.id}`}
                          type="number"
                          min={1}
                          max={4320}
                          step={1}
                          placeholder="180"
                          className="input-control mono tabular-nums !min-h-[36px] text-xs"
                          value={session.durationMin ?? ''}
                          onChange={(e) => updateSession(session.id, 'durationMin', numOrNull(e.target.value))}
                        />
                      </div>

                      <div className="space-y-1">
                        <label htmlFor={`date-${session.id}`} className="block text-[11px] font-medium text-[var(--text-3)]">
                          {t('manual.date')}
                        </label>
                        <input
                          id={`date-${session.id}`}
                          type="date"
                          className="input-control mono !min-h-[36px] text-xs"
                          value={session.date ?? ''}
                          onChange={(e) => updateSession(session.id, 'date', e.target.value)}
                        />
                      </div>
                    </div>

                    <label className="flex items-start gap-2.5 text-xs text-[var(--text-2)] cursor-pointer">
                      <input
                        type="checkbox"
                        className="mt-0.5 h-4 w-4 accent-[var(--accent)]"
                        checked={Boolean(session.climateOrPreconditioningOn)}
                        onChange={(e) => updateSession(session.id, 'climateOrPreconditioningOn', e.target.checked)}
                      />
                      <span>{t('manual.climateOn')}</span>
                    </label>

                    <div className="flex flex-wrap items-center justify-between gap-2 rounded-[6px] border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-xs mono tabular-nums">
                      <span className={delta >= 5 ? 'text-[var(--good)] font-semibold' : 'text-[var(--bad)] font-semibold'}>
                        {delta > 0 ? t('manual.deltaSocPreview', { delta: formatNumber(locale, delta, 1) }) : 'ΔSOC ≤ 0%'}
                      </span>
                      {analysis && (
                        <span className="text-[var(--text-2)]">
                          {t('manual.effPreview', {
                            eff: formatNumber(locale, analysis.efficiencyPct, 1),
                            net: formatNumber(locale, analysis.netEnergyKwh, 1),
                          })}
                        </span>
                      )}
                    </div>

                    <SessionMediaUpload
                      sessionId={session.id}
                      media={session.media ?? []}
                      onChange={(nextMedia: SessionMediaItem[]) => updateSession(session.id, 'media', nextMedia)}
                    />
                  </div>
                );
              })}
            </div>
          </Card>

          {/* 3. Optional Corroboration Cross-Checks */}
          <Card
            title={t('manual.corroborationCard')}
            subtitle={t('manual.corroborationHint')}
            icon="chart"
            collapsed={!corOpen}
            actions={
              <button
                type="button"
                aria-expanded={corOpen}
                onClick={() => setCorOpen((v) => !v)}
                className="inline-flex h-8 items-center gap-1 rounded-[6px] border border-[var(--border)] bg-[var(--surface-2)] px-2.5 text-xs font-semibold text-[var(--text)]"
              >
                <span>{t(corOpen ? 'common.hide' : 'common.show')}</span>
                <Icon name="chevronDown" size={14} className={`transition-transform duration-150 ${corOpen ? 'rotate-180' : ''}`} />
              </button>
            }
          >
            <div className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <label htmlFor="cor-bms" className="block text-xs font-medium text-[var(--text-2)]">
                    {t('manual.bmsKwh')}
                  </label>
                  <input
                    id="cor-bms"
                    type="number"
                    min={1}
                    max={250}
                    step={0.1}
                    placeholder="e.g. 56.5"
                    className="input-control mono tabular-nums"
                    value={bmsDisplayedUsableKwh ?? ''}
                    onChange={(e) => {
                      setServerResult(null);
                      setBmsDisplayedUsableKwh(numOrNull(e.target.value));
                    }}
                  />
                </div>

                <div className="space-y-1.5">
                  <label htmlFor="cor-range" className="block text-xs font-medium text-[var(--text-2)]">
                    {t('manual.fullChargeRangeKm')}
                  </label>
                  <input
                    id="cor-range"
                    type="number"
                    min={20}
                    max={1500}
                    step={1}
                    placeholder="e.g. 430"
                    className="input-control mono tabular-nums"
                    value={fullChargeRangeKm ?? ''}
                    onChange={(e) => {
                      setServerResult(null);
                      setFullChargeRangeKm(numOrNull(e.target.value));
                    }}
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 pt-3 border-t border-[var(--border)]">
                <div className="space-y-1.5">
                  <label htmlFor="cor-dist" className="block text-xs font-medium text-[var(--text-2)]">
                    {t('manual.tripDistanceKm')}
                  </label>
                  <input
                    id="cor-dist"
                    type="number"
                    min={1}
                    max={10000}
                    step={1}
                    placeholder="e.g. 220"
                    className="input-control mono tabular-nums"
                    value={tripDistanceKm ?? ''}
                    onChange={(e) => {
                      setServerResult(null);
                      setTripDistanceKm(numOrNull(e.target.value));
                    }}
                  />
                </div>

                <div className="space-y-1.5">
                  <label htmlFor="cor-cons" className="block text-xs font-medium text-[var(--text-2)]">
                    {t('manual.tripConsumption')}
                  </label>
                  <input
                    id="cor-cons"
                    type="number"
                    min={5}
                    max={60}
                    step={0.1}
                    placeholder="e.g. 16.2"
                    className="input-control mono tabular-nums"
                    value={tripConsumptionKwhPer100km ?? ''}
                    onChange={(e) => {
                      setServerResult(null);
                      setTripConsumptionKwhPer100km(numOrNull(e.target.value));
                    }}
                  />
                </div>

                <div className="space-y-1.5">
                  <label htmlFor="cor-trip-soc" className="block text-xs font-medium text-[var(--text-2)]">
                    {t('manual.tripSocUsed')}
                  </label>
                  <input
                    id="cor-trip-soc"
                    type="number"
                    min={1}
                    max={100}
                    step={1}
                    placeholder="e.g. 64"
                    className="input-control mono tabular-nums"
                    value={tripSocUsedPct ?? ''}
                    onChange={(e) => {
                      setServerResult(null);
                      setTripSocUsedPct(numOrNull(e.target.value));
                    }}
                  />
                </div>
              </div>
            </div>
          </Card>

          {/* Server Verify Action */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <button
              type="button"
              onClick={verifyOnServer}
              disabled={verifying}
              className="btn-base btn-primary !min-h-[44px] w-full sm:w-auto"
            >
              <Icon name="shield" size={16} />
              <span>{verifying ? t('manual.verifying') : t('manual.verifyBtn')}</span>
            </button>

            <div className="flex flex-wrap items-center gap-2">
              <button type="button" onClick={copySummary} className="btn-base btn-secondary !min-h-[40px] !text-xs">
                <Icon name="copy" size={14} />
                <span>{copiedNotice ? t('manual.copiedSummary') : t('manual.copySummary')}</span>
              </button>
              <button type="button" onClick={() => window.print()} className="btn-base btn-secondary !min-h-[40px] !text-xs">
                <Icon name="download" size={14} />
                <span>{t('manual.printSummary')}</span>
              </button>
            </div>
          </div>

          {serverResult && (
            <Banner kind="info" icon="check">
              {t('manual.verifiedOk')}
            </Banner>
          )}
          {serverError && (
            <Banner kind="bad" icon="alert">
              {serverError}
            </Banner>
          )}
        </div>

        {/* Right/Summary Column: Results & Analytics */}
        <div className="lg:col-span-5 space-y-5 lg:sticky lg:top-24">
          <Card title={t('manual.result.title')} icon="battery">
            <div className="space-y-5">
              <div className="flex flex-col sm:flex-row items-center gap-5">
                <Gauge value={result.estimatedSohPct} label="SOH" color={VERDICT_COLOR[result.verdict]} text={sohText} />

                <div className="min-w-0 flex-1 space-y-2 text-center sm:text-left">
                  <div className="text-xs font-medium text-[var(--text-3)] truncate">{result.vehicleLabel}</div>
                  <div className="text-2xl font-extrabold" style={{ color: VERDICT_COLOR[result.verdict] }}>
                    {t(`verdict.${result.verdict}` as MessageKey)}
                  </div>
                  {result.estimatedSohPct !== null ? (
                    <>
                      <div className="text-xs font-medium text-[var(--text-2)] mono tabular-nums">
                        {t('manual.result.confidenceRange', {
                          low: formatNumber(locale, result.confidenceLowPct!, 1),
                          high: formatNumber(locale, result.confidenceHighPct!, 1),
                          margin: formatNumber(locale, result.marginPct!, 1),
                        })}
                      </div>
                      <div>
                        <StatusText
                          tone={
                            result.confidenceLevel === 'high'
                              ? 'good'
                              : result.confidenceLevel === 'moderate'
                                ? 'info'
                                : 'watch'
                          }
                        >
                          {t('manual.result.confidenceBadge', {
                            level: t(`manual.result.conf.${result.confidenceLevel}` as MessageKey),
                            score: result.confidenceScore,
                          })}
                        </StatusText>
                      </div>
                    </>
                  ) : (
                    <p className="text-xs text-[var(--text-2)] leading-relaxed">{t('manual.result.awaiting')}</p>
                  )}
                </div>
              </div>

              {result.estimatedSohPct !== null && (
                <div className="grid grid-cols-2 gap-2.5 pt-2 border-t border-[var(--border)]">
                  <div className="rounded-[6px] border border-[var(--border)] bg-[var(--surface-2)] p-3 space-y-1">
                    <div className="text-[11px] font-medium text-[var(--text-3)]">{t('manual.result.usableNow')}</div>
                    <div className="text-base font-bold text-[var(--text)] mono tabular-nums">
                      {formatNumber(locale, result.estimatedUsableKwh!, 1)} kWh
                    </div>
                    <div className="text-[11px] text-[var(--text-3)] mono tabular-nums">
                      / {formatNumber(locale, result.originalUsableKwh, 1)} kWh
                    </div>
                  </div>

                  <div className="rounded-[6px] border border-[var(--border)] bg-[var(--surface-2)] p-3 space-y-1">
                    <div className="text-[11px] font-medium text-[var(--text-3)]">{t('manual.result.capacityFade')}</div>
                    <div className="text-base font-bold text-[var(--text)] mono tabular-nums">
                      -{formatNumber(locale, result.capacityLossKwh!, 1)} kWh
                    </div>
                    <div className="text-[11px] text-[var(--text-3)] mono tabular-nums">
                      -{formatNumber(locale, result.capacityLossPct!, 1)}%
                    </div>
                  </div>

                  <div className="rounded-[6px] border border-[var(--border)] bg-[var(--surface-2)] p-3 space-y-1">
                    <div className="text-[11px] font-medium text-[var(--text-3)]">{t('manual.result.warrantyBuffer')}</div>
                    <div
                      className={`text-base font-bold mono tabular-nums ${
                        (result.warrantyHeadroomPct ?? 0) >= 0 ? 'text-[var(--good)]' : 'text-[var(--bad)]'
                      }`}
                    >
                      {(result.warrantyHeadroomPct ?? 0) >= 0
                        ? `+${formatNumber(locale, result.warrantyHeadroomPct!, 1)}%`
                        : t('manual.result.warrantyBelow')}
                    </div>
                  </div>

                  <div className="rounded-[6px] border border-[var(--border)] bg-[var(--surface-2)] p-3 space-y-1">
                    <div className="text-[11px] font-medium text-[var(--text-3)]">{t('manual.result.estRange')}</div>
                    <div className="text-base font-bold text-[var(--text)] mono tabular-nums">
                      ~{result.estimatedRealRangeKm} km
                    </div>
                  </div>
                </div>
              )}

              {result.chargingSummary.sessionCount > 0 && (
                <div className="rounded-[6px] border border-[var(--border)] bg-[var(--surface-2)] px-3.5 py-2.5 text-xs space-y-1">
                  <div className="font-semibold text-[var(--text)]">{t('manual.result.chargingMix')}</div>
                  <div className="text-[var(--text-2)] mono tabular-nums">
                    {t('manual.result.totalDelivered', {
                      gross: formatNumber(locale, result.chargingSummary.totalGrossEnergyKwh, 1),
                      net: formatNumber(locale, result.chargingSummary.totalNetEnergyKwh, 1),
                    })}
                  </div>
                  {result.chargingSummary.avgEfficiencyPct !== null && (
                    <div className="text-[var(--text-3)] mono tabular-nums">
                      {t('manual.result.avgEff', {
                        eff: formatNumber(locale, result.chargingSummary.avgEfficiencyPct, 1),
                        dc: formatNumber(locale, result.chargingSummary.dcSharePct ?? 0, 0),
                      })}
                    </div>
                  )}
                </div>
              )}

              {result.warnings.length > 0 && (
                <div className="space-y-2">
                  {result.warnings.map((code) => (
                    <Banner key={code} kind="warn" icon="alert" className="!py-2.5 !px-3 text-xs">
                      {t(`manual.warn.${code}` as MessageKey)}
                    </Banner>
                  ))}
                </div>
              )}
            </div>
          </Card>

          {/* Signals Breakdown */}
          {result.signalsBreakdown.length > 0 && (
            <Card title={t('manual.result.signalsTitle')} icon="list">
              <div className="divide-y divide-[var(--border)]">
                {result.signalsBreakdown.map((sig) => (
                  <div key={sig.id} className="py-2.5 first:pt-0 last:pb-0 flex items-center justify-between gap-3 text-xs">
                    <div className="min-w-0">
                      <div className="font-semibold text-[var(--text)]">{t(`manual.result.signal.${sig.id}` as MessageKey)}</div>
                      <div className="text-[11px] text-[var(--text-3)] mono tabular-nums">
                        {t('manual.result.signalWeight', {
                          w: formatNumber(locale, sig.weightPct, 0),
                          sigma: formatNumber(locale, sig.sigmaPct, 1),
                        })}
                      </div>
                    </div>
                    <div className="mono tabular-nums text-sm font-bold text-[var(--text)] shrink-0">
                      {formatNumber(locale, sig.sohPct, 1)}%
                    </div>
                  </div>
                ))}
              </div>
            </Card>
          )}

          {/* Age & Mileage Fleet Benchmark */}
          {result.benchmark && (
            <Card title={t('manual.result.benchmarkTitle')} icon="chart">
              <div className="space-y-3 text-xs">
                <div className="text-[var(--text-2)] mono tabular-nums">
                  {t('manual.result.benchmarkExpected', {
                    min: formatNumber(locale, result.benchmark.expectedMinPct, 1),
                    max: formatNumber(locale, result.benchmark.expectedMaxPct, 1),
                    mid: formatNumber(locale, result.benchmark.expectedMidPct, 1),
                  })}
                </div>
                <div>
                  <StatusText
                    tone={
                      result.benchmark.standing === 'above_average'
                        ? 'good'
                        : result.benchmark.standing === 'typical'
                          ? 'info'
                          : result.benchmark.standing === 'below_average'
                            ? 'watch'
                            : 'unknown'
                    }
                  >
                    {t(`manual.result.benchmarkStanding.${result.benchmark.standing}` as MessageKey, {
                      delta:
                        result.benchmark.deltaFromExpectedPct !== null
                          ? `${result.benchmark.deltaFromExpectedPct >= 0 ? '+' : ''}${formatNumber(locale, result.benchmark.deltaFromExpectedPct, 1)}`
                          : '0',
                    })}
                  </StatusText>
                </div>

                <div className="grid grid-cols-3 gap-2 pt-2 border-t border-[var(--border)]">
                  {result.benchmark.estimatedLifetimeCycles !== null && (
                    <div>
                      <div className="text-[11px] text-[var(--text-3)]">{t('manual.result.lifetimeCycles')}</div>
                      <div className="font-bold text-[var(--text)] mono tabular-nums">
                        ~{result.benchmark.estimatedLifetimeCycles}
                      </div>
                    </div>
                  )}
                  {result.benchmark.annualFadeRatePct !== null && (
                    <div>
                      <div className="text-[11px] text-[var(--text-3)]">{t('manual.result.annualFade')}</div>
                      <div className="font-bold text-[var(--text)] mono tabular-nums">
                        {formatNumber(locale, result.benchmark.annualFadeRatePct, 1)}%/yr
                      </div>
                    </div>
                  )}
                  {result.benchmark.estimatedYearsToWarrantyFloor !== null && (
                    <div>
                      <div className="text-[11px] text-[var(--text-3)]">{t('manual.result.yearsToFloor')}</div>
                      <div className="font-bold text-[var(--text)] mono tabular-nums">
                        ~{formatNumber(locale, result.benchmark.estimatedYearsToWarrantyFloor, 1)} yr
                      </div>
                    </div>
                  )}
                </div>
              </div>
            </Card>
          )}

          {/* Per-Session Breakdown Table */}
          {result.sessionResults.length > 0 && (
            <Card title={t('manual.result.sessionsTable')} icon="bolt">
              <div className="overflow-x-auto -mx-2 px-2">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-[var(--border)] text-[11px] text-[var(--text-3)]">
                      <th className="py-2 pr-2 font-medium">{t('manual.result.colSession')}</th>
                      <th className="py-2 px-2 font-medium">{t('manual.result.colDelta')}</th>
                      <th className="py-2 px-2 font-medium">{t('manual.result.colEnergy')}</th>
                      <th className="py-2 px-2 font-medium">{t('manual.result.colImplied')}</th>
                      <th className="py-2 pl-2 font-medium text-right">{t('manual.result.colWeight')}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--border)] mono tabular-nums">
                    {result.sessionResults.map((row) => (
                      <tr key={row.id} className={!row.valid ? 'opacity-60' : row.isOutlier ? 'bg-[var(--watch-soft)]' : ''}>
                        <td className="py-2.5 pr-2 font-sans">
                          <div className="font-semibold text-[var(--text)] truncate max-w-[120px]">{row.label}</div>
                          {row.isOutlier && (
                            <div className="text-[10px] font-medium text-[var(--watch)]">{t('manual.result.outlierTag')}</div>
                          )}
                          {row.invalidReason === 'min_soc_delta' && (
                            <div className="text-[10px] text-[var(--bad)]">{t('manual.result.invalidDelta')}</div>
                          )}
                          {row.invalidReason === 'implausible_capacity' && (
                            <div className="text-[10px] text-[var(--bad)]">{t('manual.result.invalidCap')}</div>
                          )}
                        </td>
                        <td className="py-2.5 px-2 text-[var(--text)]">+{row.deltaSocPct}%</td>
                        <td className="py-2.5 px-2 text-[var(--text-2)]">
                          {row.grossEnergyKwh} → {row.netEnergyKwh}
                        </td>
                        <td className="py-2.5 px-2 font-semibold text-[var(--text)]">
                          {row.impliedSohPct !== null ? `${row.impliedSohPct}% (${row.impliedCapacityKwh} kWh)` : '—'}
                        </td>
                        <td className="py-2.5 pl-2 text-right text-[var(--text-2)]">
                          {row.valid ? `${row.normalizedSharePct}%` : '0%'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Card>
          )}

          {/* Confidence Improvement Tips */}
          {result.confidenceTips.length > 0 && (
            <Card title={t('manual.result.tipsTitle')} icon="info">
              <ul className="space-y-2 text-xs text-[var(--text-2)] leading-relaxed">
                {result.confidenceTips.map((tip) => (
                  <li key={tip} className="flex items-start gap-2">
                    <span className="text-[var(--accent)] mt-0.5 shrink-0">
                      <Icon name="check" size={13} />
                    </span>
                    <span>{t(`manual.tip.${tip}` as MessageKey)}</span>
                  </li>
                ))}
              </ul>
            </Card>
          )}

          {/* OBD-II Upsell / Next Level Diagnostics */}
          <Card className="bg-[var(--surface-2)]">
            <div className="space-y-3">
              <div className="flex items-start gap-3">
                <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-[6px] bg-[var(--accent-soft)] text-[var(--accent)]">
                  <Icon name="bluetooth" size={18} />
                </span>
                <div className="space-y-1 min-w-0">
                  <h3 className="text-sm font-bold text-[var(--text)]">{t('manual.result.obdUpsellTitle')}</h3>
                  <p className="text-xs text-[var(--text-2)] leading-relaxed">{t('manual.result.obdUpsellBody')}</p>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2 pt-1">
                <button type="button" onClick={onStartObd} className="btn-base btn-primary !min-h-[38px] !px-3.5 text-xs">
                  <Icon name="bluetooth" size={14} />
                  <span>{t('hero.startScan')}</span>
                </button>
                {shopEnabled && onOpenShop && (
                  <button type="button" onClick={onOpenShop} className="btn-base btn-secondary !min-h-[38px] !px-3.5 text-xs">
                    <Icon name="bag" size={14} />
                    <span>{t('nav.shop')}</span>
                  </button>
                )}
              </div>
            </div>
          </Card>
        </div>
      </div>
    </div>
  );
}
