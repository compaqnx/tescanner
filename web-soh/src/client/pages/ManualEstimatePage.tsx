import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Verdict } from '../../shared/health';
import { formatDateTime, formatNumber, type MessageKey } from '../../shared/i18n';
import {
  buildManualVehicleKey,
  CHARGER_TYPES,
  CHEMISTRIES,
  ENERGY_SOURCES,
  estimateManualBatterySoh,
  MANUAL_ESTIMATE_MAX_SESSIONS,
  normalizeManualChemistry,
  type BatteryChemistry,
  type ChargerType,
  type EnergySource,
  type ManualChargingSession,
  type ManualEstimateInput,
  type ManualEstimateResult,
  type SessionMediaItem,
} from '../../shared/manualSoh';
import { getProfileInfo, PROFILES } from '../../shared/profiles';
import { SignIn, type SignInMode } from '../account/SignIn';
import {
  getMyManualEstimate,
  myCars,
  saveMyManualEstimate,
  submitManualEstimate,
  updateMyManualEstimate,
  type AccountUser,
  type SessionInfo,
} from '../api';
import { usePreferences } from '../app/preferences';
import { Gauge } from '../components/Gauge';
import { SessionMediaUpload } from '../components/SessionMediaUpload';
import { Banner, Card, Icon, StatusText } from '../components/ui';

const DRAFT_STORAGE_KEY = 'soh:manualDraft';

type ManualWizardStep = 'vehicle' | 'sessions' | 'calibration' | 'result';
const MANUAL_STEPS: readonly ManualWizardStep[] = ['vehicle', 'sessions', 'calibration', 'result'] as const;
const STEP_LABEL_KEY: Record<ManualWizardStep, MessageKey> = {
  vehicle: 'manual.step.1',
  sessions: 'manual.step.2',
  calibration: 'manual.step.3',
  result: 'manual.step.4',
};

const VERDICT_COLOR: Record<Verdict, string> = {
  excellent: 'var(--good)',
  good: 'var(--good)',
  fair: 'var(--watch)',
  poor: 'var(--bad)',
  check: 'var(--bad)',
  unknown: 'var(--text-3)',
};

interface SavedVehicleSuggestion {
  key: string;
  vin: string | null;
  profileId: string | null;
  name: string;
  year: number | null;
  originalUsableKwh: number | null;
  chemistry: BatteryChemistry;
  odometerKm: number | null;
  obdSoh: number | null;
  manualSoh: number | null;
}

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
    vin: null,
    year: 2022,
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

function defaultCapacityForProfile(id: string): number {
  const info = getProfileInfo(id);
  if (info && info.capacitiesKwh.length > 0) {
    const midIndex = Math.min(info.capacitiesKwh.length - 1, Math.floor(info.capacitiesKwh.length / 2));
    return info.capacitiesKwh[midIndex]!;
  }
  return 60;
}

export function ManualEstimatePage({
  enabled,
  session,
  onUser,
  onOpenAccount,
  onStartObd,
  onStartDemo,
  shopEnabled,
  onOpenShop,
}: {
  enabled: boolean;
  session: SessionInfo;
  onUser(user: AccountUser | null): void;
  onOpenAccount(tab?: string): void;
  onStartObd(): void;
  onStartDemo(): void;
  shopEnabled?: boolean;
  onOpenShop?(): void;
}) {
  const { t, locale } = usePreferences();
  const user = session.user;
  const canMultiSession = Boolean(user);
  const canUploadMedia = Boolean(user);

  const initialQuery = useMemo(() => new URLSearchParams(window.location.search), []);
  const requestedEditId = initialQuery.get('id');
  const requestedVin = initialQuery.get('vin');
  const requestedCarKey = initialQuery.get('carKey');

  const [editingId, setEditingId] = useState<string | null>(requestedEditId);
  const [editingDateMs, setEditingDateMs] = useState<number | null>(null);
  const [loadingSaved, setLoadingSaved] = useState<boolean>(Boolean(requestedEditId && user));

  const [profileId, setProfileId] = useState<string>('hyundai-kia');
  const [customName, setCustomName] = useState<string>('');
  const [linkedVin, setLinkedVin] = useState<string | null>(null);
  const [vehicleYear, setVehicleYear] = useState<number | null>(null);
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

  const [wizardStep, setWizardStep] = useState<ManualWizardStep>(requestedEditId ? 'sessions' : 'vehicle');
  const [vehicleExtrasOpen, setVehicleExtrasOpen] = useState(false);
  const [sessionExtrasOpen, setSessionExtrasOpen] = useState<Record<string, boolean>>({});
  const wizardTopRef = useRef<HTMLDivElement | null>(null);

  const [verifying, setVerifying] = useState(false);
  const [saving, setSaving] = useState(false);
  const [savedNotice, setSavedNotice] = useState<'saved' | 'updated' | null>(null);
  const [serverResult, setServerResult] = useState<ManualEstimateResult | null>(null);
  const [serverError, setServerError] = useState<string | null>(null);
  const [copiedNotice, setCopiedNotice] = useState(false);

  const [savedCars, setSavedCars] = useState<SavedVehicleSuggestion[]>([]);
  const [appliedSuggestionLabel, setAppliedSuggestionLabel] = useState<string | null>(null);
  const vehicleTouchedRef = useRef(false);
  const draftRestoredRef = useRef(false);

  const [authOpen, setAuthOpen] = useState(false);
  const [authMode, setAuthMode] = useState<SignInMode>('signIn');

  const selectableProfiles = useMemo(() => PROFILES.filter((p) => p.id !== 'generic'), []);
  const selectedProfile = profileId === 'custom' ? undefined : getProfileInfo(profileId);
  const trimCapacities = selectedProfile?.capacitiesKwh ?? [];

  const goToWizardStep = useCallback((next: ManualWizardStep) => {
    setWizardStep(next);
    requestAnimationFrame(() => {
      const el = wizardTopRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      if (rect.top < 76 || rect.top > window.innerHeight * 0.55) {
        const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
        el.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'start' });
      }
    });
  }, []);

  const applyInputObject = useCallback((inp: ManualEstimateInput, options?: { keepSessions?: boolean }) => {
    setProfileId(inp.vehicle.profileId || 'hyundai-kia');
    setCustomName(inp.vehicle.customName ?? '');
    setLinkedVin(inp.vehicle.vin ?? null);
    setVehicleYear(inp.vehicle.year ?? null);
    setOriginalUsableKwh(inp.vehicle.originalUsableKwh || 64);
    setChemistry(inp.vehicle.chemistry ?? 'unknown');
    setVehicleAgeYears(inp.vehicle.vehicleAgeYears ?? null);
    setOdometerKm(inp.vehicle.odometerKm ?? null);
    setOriginalRatedRangeKm(inp.vehicle.originalRatedRangeKm ?? null);
    if (inp.vehicle.vehicleAgeYears !== null || inp.vehicle.odometerKm !== null || inp.vehicle.originalRatedRangeKm !== null) {
      setVehicleExtrasOpen(true);
    }
    if (!options?.keepSessions && Array.isArray(inp.sessions) && inp.sessions.length > 0) {
      setSessions(inp.sessions.map((s) => ({ ...s, media: s.media ?? [] })));
    }
    const cor = inp.corroboration;
    if (cor) {
      setBmsDisplayedUsableKwh(cor.bmsDisplayedUsableKwh ?? null);
      setFullChargeRangeKm(cor.fullChargeRangeKm ?? null);
      setTripDistanceKm(cor.tripDistanceKm ?? null);
      setTripConsumptionKwhPer100km(cor.tripConsumptionKwhPer100km ?? null);
      setTripSocUsedPct(cor.tripSocUsedPct ?? null);
    }
  }, []);

  const applyVehicleSuggestion = useCallback((s: SavedVehicleSuggestion) => {
    vehicleTouchedRef.current = true;
    setServerResult(null);
    setSavedNotice(null);
    const prof = s.profileId && s.profileId !== 'generic' && getProfileInfo(s.profileId) ? s.profileId : 'custom';
    setProfileId(prof);
    setCustomName(s.name);
    setLinkedVin(s.vin);
    setVehicleYear(s.year);
    const kwh = s.originalUsableKwh && s.originalUsableKwh >= 5 ? s.originalUsableKwh : defaultCapacityForProfile(prof);
    setOriginalUsableKwh(kwh);
    setChemistry(s.chemistry);
    if (s.year && s.year >= 2008 && s.year <= new Date().getFullYear()) {
      const approxAge = Math.max(0.5, new Date().getFullYear() - s.year);
      setVehicleAgeYears(approxAge);
    }
    if (s.odometerKm !== null) {
      setOdometerKm(s.odometerKm);
    }
    setAppliedSuggestionLabel(s.name);
  }, []);

  // Restore draft saved before OAuth/login redirect, if present.
  useEffect(() => {
    if (requestedEditId) return;
    try {
      const raw = window.sessionStorage.getItem(DRAFT_STORAGE_KEY);
      if (!raw) return;
      window.sessionStorage.removeItem(DRAFT_STORAGE_KEY);
      const parsed = JSON.parse(raw) as ManualEstimateInput;
      if (parsed?.vehicle && Array.isArray(parsed.sessions)) {
        draftRestoredRef.current = true;
        vehicleTouchedRef.current = true;
        applyInputObject(parsed);
        setWizardStep('sessions');
      }
    } catch {
      // ignore storage errors
    }
  }, [requestedEditId, applyInputObject]);

  // If ?id=... is provided and user is signed in, load full saved manual measurement.
  useEffect(() => {
    if (!requestedEditId) return;
    if (!user) {
      setAuthOpen(true);
      return;
    }
    let active = true;
    setLoadingSaved(true);
    setServerError(null);
    getMyManualEstimate(requestedEditId)
      .then(({ estimate }) => {
        if (!active) return;
        vehicleTouchedRef.current = true;
        setEditingId(estimate.id);
        setEditingDateMs(estimate.measuredAt);
        applyInputObject(estimate.input);
        setServerResult(estimate.result);
      })
      .catch((e) => {
        if (!active) return;
        setServerError(e instanceof Error ? e.message : String(e));
      })
      .finally(() => {
        if (active) setLoadingSaved(false);
      });
    return () => {
      active = false;
    };
  }, [requestedEditId, user, applyInputObject]);

  // Load saved vehicles for prefill suggestions whenever signed in.
  useEffect(() => {
    if (!user) {
      setSavedCars([]);
      return;
    }
    let active = true;
    myCars()
      .then(({ items, manualVehicles }) => {
        if (!active) return;
        const list: SavedVehicleSuggestion[] = [];
        for (const c of items) {
          const name = [c.make, c.model, c.year].filter(Boolean).join(' ') || c.vin || 'EV';
          list.push({
            key: c.vin ? `vin:${c.vin}` : buildManualVehicleKey({ profileId: c.profileId, customName: name }),
            vin: c.vin,
            profileId: c.profileId ?? null,
            name,
            year: c.year,
            originalUsableKwh: c.nominalCapacityKwh ?? null,
            chemistry: normalizeManualChemistry(c.chemistry, c.profileId),
            odometerKm: c.odometerKm ?? null,
            obdSoh: c.soh,
            manualSoh: c.latestManualSoh ?? null,
          });
        }
        for (const m of manualVehicles ?? []) {
          list.push({
            key: m.vehicleKey,
            vin: m.vin,
            profileId: m.profileId,
            name: m.vehicleLabel,
            year: m.year,
            originalUsableKwh: m.originalUsableKwh,
            chemistry: normalizeManualChemistry(m.chemistry, m.profileId),
            odometerKm: m.odometerKm,
            obdSoh: null,
            manualSoh: m.latestManualSoh,
          });
        }
        setSavedCars(list);

        if (!requestedEditId && !draftRestoredRef.current) {
          const targetByVin = requestedVin ? list.find((s) => s.vin === requestedVin.toUpperCase()) : undefined;
          const targetByKey = requestedCarKey ? list.find((s) => s.key === requestedCarKey) : undefined;
          const target = targetByVin ?? targetByKey ?? (!vehicleTouchedRef.current && list.length === 1 ? list[0] : undefined);
          if (target) {
            applyVehicleSuggestion(target);
          }
        }
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [user, requestedEditId, requestedVin, requestedCarKey, applyVehicleSuggestion]);

  const currentInput = useMemo<ManualEstimateInput>(
    () => ({
      vehicle: {
        profileId,
        customName: customName.trim() || undefined,
        vin: linkedVin || null,
        year: vehicleYear,
        originalUsableKwh: Number.isFinite(originalUsableKwh) && originalUsableKwh >= 5 ? originalUsableKwh : 60,
        chemistry,
        vehicleAgeYears,
        odometerKm,
        originalRatedRangeKm,
      },
      sessions: (canMultiSession ? sessions : sessions.slice(0, 1)).map((s) => ({
        ...s,
        startSocPct: Math.min(99, Math.max(0, Number(s.startSocPct) || 0)),
        endSocPct: Math.min(100, Math.max(1, Number(s.endSocPct) || 1)),
        energyKwh: Math.min(250, Math.max(0.2, Number(s.energyKwh) || 0.2)),
        media: canUploadMedia ? (s.media ?? []) : [],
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
      linkedVin,
      vehicleYear,
      originalUsableKwh,
      chemistry,
      vehicleAgeYears,
      odometerKm,
      originalRatedRangeKm,
      sessions,
      canMultiSession,
      canUploadMedia,
      bmsDisplayedUsableKwh,
      fullChargeRangeKm,
      tripDistanceKm,
      tripConsumptionKwhPer100km,
      tripSocUsedPct,
    ],
  );

  // Instant reactive estimate in browser; replaced by authoritative server result when verified or saved.
  const localResult = useMemo(() => estimateManualBatterySoh(currentInput), [currentInput]);
  const result = serverResult ?? localResult;

  const persistDraftForAuth = () => {
    try {
      const sanitized: ManualEstimateInput = {
        ...currentInput,
        sessions: currentInput.sessions.map((s) => ({ ...s, media: [] })),
      };
      window.sessionStorage.setItem(DRAFT_STORAGE_KEY, JSON.stringify(sanitized));
    } catch {
      // ignore storage quota errors
    }
  };

  const openAuthGate = (mode: SignInMode = 'signIn') => {
    persistDraftForAuth();
    setAuthMode(mode);
    setAuthOpen(true);
  };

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
    vehicleTouchedRef.current = true;
    setAppliedSuggestionLabel(null);
    setServerResult(null);
    setSavedNotice(null);
    setProfileId(nextId);
    if (nextId === 'custom') {
      setChemistry('unknown');
      return;
    }
    setOriginalUsableKwh(defaultCapacityForProfile(nextId));
    if (nextId === 'tesla-sx') setChemistry('nca');
    else if (nextId === 'byd') setChemistry('lfp');
    else setChemistry('nmc');
  };

  const updateSession = <K extends keyof ManualChargingSession>(id: string, key: K, value: ManualChargingSession[K]) => {
    setServerResult(null);
    setSavedNotice(null);
    setSessions((prev) => prev.map((s) => (s.id === id ? { ...s, [key]: value } : s)));
  };

  const addSession = () => {
    if (!canMultiSession) {
      openAuthGate('signIn');
      return;
    }
    if (sessions.length >= MANUAL_ESTIMATE_MAX_SESSIONS) return;
    setServerResult(null);
    setSavedNotice(null);
    setSessions((prev) => [...prev, NEW_SESSION(prev.length + 1)]);
  };

  const removeSession = (id: string) => {
    setServerResult(null);
    setSavedNotice(null);
    setSessions((prev) => prev.filter((s) => s.id !== id));
  };

  const loadSample = () => {
    vehicleTouchedRef.current = true;
    setAppliedSuggestionLabel(null);
    setEditingId(null);
    setEditingDateMs(null);
    setServerResult(null);
    setServerError(null);
    setSavedNotice(null);
    applyInputObject({
      ...SAMPLE_INPUT,
      sessions: canMultiSession ? SAMPLE_INPUT.sessions : SAMPLE_INPUT.sessions.slice(0, 1),
    });
    goToWizardStep('result');
  };

  const resetAll = () => {
    vehicleTouchedRef.current = false;
    setAppliedSuggestionLabel(null);
    setEditingId(null);
    setEditingDateMs(null);
    setServerResult(null);
    setServerError(null);
    setSavedNotice(null);
    setProfileId('hyundai-kia');
    setCustomName('');
    setLinkedVin(null);
    setVehicleYear(null);
    setOriginalUsableKwh(64);
    setChemistry('nmc');
    setVehicleAgeYears(null);
    setOdometerKm(null);
    setOriginalRatedRangeKm(null);
    setVehicleExtrasOpen(false);
    setSessionExtrasOpen({});
    setSessions([NEW_SESSION(1)]);
    setBmsDisplayedUsableKwh(null);
    setFullChargeRangeKm(null);
    setTripDistanceKm(null);
    setTripConsumptionKwhPer100km(null);
    setTripSocUsedPct(null);
    goToWizardStep('vehicle');
    if (window.location.search) {
      window.history.replaceState(null, '', '/estimate');
    }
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

  const saveToAccount = async () => {
    if (!user) {
      openAuthGate('signIn');
      return;
    }
    setSaving(true);
    setServerError(null);
    setSavedNotice(null);
    try {
      if (editingId) {
        const res = await updateMyManualEstimate(editingId, currentInput);
        setServerResult(res.result);
        setEditingDateMs(res.estimate.measuredAt);
        setSavedNotice('updated');
      } else {
        const res = await saveMyManualEstimate(currentInput);
        setServerResult(res.result);
        setEditingId(res.estimate.id);
        setEditingDateMs(res.estimate.measuredAt);
        setSavedNotice('saved');
        window.history.replaceState(null, '', `/estimate?id=${encodeURIComponent(res.estimate.id)}`);
      }
    } catch (e) {
      setServerError(e instanceof Error ? e.message : String(e));
    } finally {
      setSaving(false);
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

  const visibleSessions = canMultiSession ? sessions : sessions.slice(0, 1);
  const sohText = result.estimatedSohPct === null ? '—' : `${formatNumber(locale, result.estimatedSohPct, 1)}%`;
  const wizardIndex = MANUAL_STEPS.indexOf(wizardStep);
  const progressPct = ((wizardIndex + 1) / MANUAL_STEPS.length) * 100;
  const hasVehicleExtras = vehicleAgeYears !== null || odometerKm !== null || originalRatedRangeKm !== null;

  const livePreviewStrip = result.estimatedSohPct !== null && wizardStep !== 'result' && (
    <div className="surface-card bg-[var(--surface-2)] px-4 py-3 flex flex-wrap items-center justify-between gap-3">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 min-w-0">
        <span className="text-xs font-medium text-[var(--text-3)]">{t('manual.livePreviewLabel')}</span>
        <span className="text-base font-extrabold mono tabular-nums" style={{ color: VERDICT_COLOR[result.verdict] }}>
          {sohText} SOH
        </span>
        {result.marginPct !== null && (
          <span className="text-xs text-[var(--text-2)] mono tabular-nums">±{formatNumber(locale, result.marginPct, 1)}%</span>
        )}
        <span className="text-xs text-[var(--text-3)] mono tabular-nums">
          {t('manual.livePreviewSessions', {
            valid: result.chargingSummary.validSessionCount,
            total: result.chargingSummary.sessionCount,
          })}
        </span>
      </div>
      <button
        type="button"
        onClick={() => goToWizardStep('result')}
        className="btn-base btn-secondary !min-h-[38px] !px-3 text-xs shrink-0"
      >
        <span>{t('manual.step.4')}</span>
        <Icon name="arrowRight" size={13} />
      </button>
    </div>
  );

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

      {loadingSaved && (
        <Banner kind="info" icon="info">
          {t('manual.loadingSaved')}
        </Banner>
      )}

      {editingId && editingDateMs && !loadingSaved && (
        <Banner kind="info" icon="check">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span>{t('manual.editingNotice', { date: formatDateTime(locale, new Date(editingDateMs).toISOString()) })}</span>
            <button
              type="button"
              className="font-semibold text-[var(--accent)] hover:underline underline-offset-2 text-xs"
              onClick={() => onOpenAccount('cars')}
            >
              {t('manual.viewAccount')} →
            </button>
          </div>
        </Banner>
      )}

      {/* Progressive Stepper + Progress Bar */}
      <div ref={wizardTopRef} className="scroll-mt-20 space-y-3">
        <div className="flex items-center justify-between gap-3 text-xs font-semibold">
          <span className="text-[var(--text-2)]">
            {t('manual.stepProgress', { current: wizardIndex + 1, total: MANUAL_STEPS.length })}
            <span className="text-[var(--text-3)]"> · </span>
            <span className="text-[var(--text)]">{t(STEP_LABEL_KEY[wizardStep])}</span>
          </span>
          <span className="mono tabular-nums text-[var(--accent)]">{Math.round(progressPct)}%</span>
        </div>

        <div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--surface-2)] border border-[var(--border)]">
          <div
            className="h-full bg-[var(--accent)] transition-all duration-300"
            style={{ width: `${progressPct}%` }}
          />
        </div>

        <nav aria-label={t('manual.title')}>
          <ol className="grid grid-cols-4 gap-1.5 sm:gap-2.5 rounded-[8px] border border-[var(--border)] bg-[var(--surface-2)] p-1.5">
            {MANUAL_STEPS.map((stepId, idx) => {
              const active = idx === wizardIndex;
              const done = idx < wizardIndex;
              return (
                <li key={stepId} className="min-w-0">
                  <button
                    type="button"
                    aria-current={active ? 'step' : undefined}
                    onClick={() => goToWizardStep(stepId)}
                    className={`w-full min-h-[44px] flex items-center justify-center sm:justify-start gap-2 rounded-[6px] px-2 py-2 sm:px-3 text-xs sm:text-sm font-semibold transition-colors ${
                      active
                        ? 'bg-[var(--surface)] text-[var(--text)] border border-[var(--border)] shadow-xs'
                        : done
                          ? 'text-[var(--good)] hover:bg-[var(--surface)]/70'
                          : 'text-[var(--text-3)] hover:text-[var(--text-2)] hover:bg-[var(--surface)]/50'
                    }`}
                  >
                    <span
                      className={`inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-[5px] text-xs mono tabular-nums ${
                        active
                          ? 'bg-[var(--accent)] text-[var(--accent-fg)]'
                          : done
                            ? 'bg-[var(--good-soft)] text-[var(--good)]'
                            : 'bg-[var(--surface)] text-[var(--text-3)] border border-[var(--border)]'
                      }`}
                    >
                      {done ? <Icon name="check" size={13} /> : idx + 1}
                    </span>
                    <span className="truncate hidden sm:inline">{t(STEP_LABEL_KEY[stepId])}</span>
                  </button>
                </li>
              );
            })}
          </ol>
        </nav>
      </div>

      {/* STEP 1: Vehicle Baseline */}
      {wizardStep === 'vehicle' && (
        <div className="max-w-3xl mx-auto space-y-5">
          <Card title={t('manual.vehicleCard')} icon="car">
            <div className="space-y-4">
              {/* Saved Vehicle Suggestions for Logged-In Users */}
              {user && savedCars.length > 0 && (
                <div className="rounded-[8px] border border-[color-mix(in_srgb,var(--accent)_30%,transparent)] bg-[var(--accent-soft)] p-3.5 space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="text-xs font-bold text-[var(--text)]">{t('manual.suggest.title')}</div>
                    <span className="text-[11px] text-[var(--text-2)]">{t('manual.suggest.hint')}</span>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {savedCars.map((car) => {
                      const active =
                        (car.vin && linkedVin === car.vin) ||
                        (!car.vin && customName === car.name);
                      return (
                        <button
                          key={car.key}
                          type="button"
                          onClick={() => applyVehicleSuggestion(car)}
                          className={`inline-flex flex-wrap items-center gap-2 rounded-[6px] border px-3 py-2 text-left text-xs transition-colors ${
                            active
                              ? 'border-[var(--accent)] bg-[var(--surface)] text-[var(--text)] shadow-xs'
                              : 'border-[var(--border)] bg-[var(--surface)] text-[var(--text-2)] hover:border-[var(--accent)] hover:text-[var(--text)]'
                          }`}
                        >
                          <span className="font-semibold text-[var(--text)]">{car.name}</span>
                          {car.originalUsableKwh && (
                            <span className="mono text-[11px] text-[var(--text-3)]">{car.originalUsableKwh} kWh</span>
                          )}
                          {car.obdSoh !== null && (
                            <span className="mono text-[11px] font-semibold text-[var(--good)]">
                              {t('manual.suggest.sourceObd', { soh: formatNumber(locale, car.obdSoh, 1) })}
                            </span>
                          )}
                          {car.manualSoh !== null && (
                            <span className="mono text-[11px] font-semibold text-[var(--accent)]">
                              {t('manual.suggest.sourceManual', { soh: formatNumber(locale, car.manualSoh, 1) })}
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                  {appliedSuggestionLabel && (
                    <div className="text-[11px] font-medium text-[var(--good)]">
                      {t('manual.suggest.applied', { car: appliedSuggestionLabel })}
                    </div>
                  )}
                </div>
              )}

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
                      vehicleTouchedRef.current = true;
                      setServerResult(null);
                      setSavedNotice(null);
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
                        vehicleTouchedRef.current = true;
                        setServerResult(null);
                        setSavedNotice(null);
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
                      vehicleTouchedRef.current = true;
                      setServerResult(null);
                      setSavedNotice(null);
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
                      vehicleTouchedRef.current = true;
                      setServerResult(null);
                      setSavedNotice(null);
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

              {/* Collapsible Optional Vehicle History */}
              <div className="pt-2 border-t border-[var(--border)]">
                <button
                  type="button"
                  aria-expanded={vehicleExtrasOpen || hasVehicleExtras}
                  onClick={() => setVehicleExtrasOpen((v) => !v)}
                  className="inline-flex min-h-[38px] items-center gap-2 text-xs font-semibold text-[var(--text-2)] hover:text-[var(--text)] transition-colors"
                >
                  <Icon
                    name="chevronDown"
                    size={14}
                    className={`transition-transform duration-150 ${vehicleExtrasOpen || hasVehicleExtras ? 'rotate-180' : ''}`}
                  />
                  <span>{t('manual.optionalVehicleDetails')}</span>
                </button>

                {(vehicleExtrasOpen || hasVehicleExtras) && (
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 pt-3">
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
                          vehicleTouchedRef.current = true;
                          setServerResult(null);
                          setSavedNotice(null);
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
                          vehicleTouchedRef.current = true;
                          setServerResult(null);
                          setSavedNotice(null);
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
                          vehicleTouchedRef.current = true;
                          setServerResult(null);
                          setSavedNotice(null);
                          setOriginalRatedRangeKm(numOrNull(e.target.value));
                        }}
                      />
                    </div>
                  </div>
                )}
              </div>
            </div>
          </Card>

          <div className="flex justify-end">
            <button
              type="button"
              onClick={() => goToWizardStep('sessions')}
              className="btn-base btn-primary !min-h-[46px] !px-6 w-full sm:w-auto"
            >
              <span>{t('manual.nextStep')}</span>
              <Icon name="arrowRight" size={16} />
            </button>
          </div>
        </div>
      )}

      {/* STEP 2: Charging Sessions */}
      {wizardStep === 'sessions' && (
        <div className="max-w-3xl mx-auto space-y-5">
          <Card
            title={t('manual.sessionsCard')}
            subtitle={t('manual.sessionsSubtitle')}
            icon="bolt"
            actions={
              <button
                type="button"
                onClick={addSession}
                disabled={canMultiSession && sessions.length >= MANUAL_ESTIMATE_MAX_SESSIONS}
                className="btn-base btn-primary !min-h-[38px] !px-3 text-xs"
              >
                <Icon name={canMultiSession ? 'plus' : 'lock'} size={14} />
                <span>{t('manual.addSession')}</span>
              </button>
            }
          >
            <div className="space-y-4">
              {!user && (
                <div className="rounded-[8px] border border-[color-mix(in_srgb,var(--accent)_30%,transparent)] bg-[var(--accent-soft)] p-3.5 flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-start gap-2.5 min-w-0 flex-1">
                    <span className="text-[var(--accent)] mt-0.5 shrink-0">
                      <Icon name="lock" size={16} />
                    </span>
                    <p className="text-xs text-[var(--text)] leading-relaxed">{t('manual.auth.guestBanner')}</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => openAuthGate('signIn')}
                    className="btn-base btn-primary !min-h-[36px] !px-3.5 text-xs shrink-0"
                  >
                    {t('manual.auth.signInBtn')}
                  </button>
                </div>
              )}

              {visibleSessions.map((sess, index) => {
                const analysis = localResult.sessionResults[index];
                const delta = sess.endSocPct - sess.startSocPct;
                const extrasOpen = Boolean(sessionExtrasOpen[sess.id]);
                return (
                  <div
                    key={sess.id}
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
                          value={sess.label ?? ''}
                          onChange={(e) => updateSession(sess.id, 'label', e.target.value)}
                          className="input-control !min-h-[36px] !py-1 text-xs flex-1 min-w-[160px]"
                        />
                      </div>

                      {visibleSessions.length > 1 && (
                        <button
                          type="button"
                          onClick={() => removeSession(sess.id)}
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
                        <label htmlFor={`charger-${sess.id}`} className="block text-xs font-medium text-[var(--text-2)]">
                          {t('manual.chargerType')}
                        </label>
                        <select
                          id={`charger-${sess.id}`}
                          className="input-control !min-h-[40px] !py-1.5 text-xs"
                          value={sess.chargerType}
                          onChange={(e) => updateSession(sess.id, 'chargerType', e.target.value as ChargerType)}
                        >
                          {CHARGER_TYPES.map((ct) => (
                            <option key={ct} value={ct}>
                              {t(`manual.charger.${ct}` as MessageKey)}
                            </option>
                          ))}
                        </select>
                      </div>

                      <div className="space-y-1">
                        <label htmlFor={`source-${sess.id}`} className="block text-xs font-medium text-[var(--text-2)]">
                          {t('manual.energySource')}
                        </label>
                        <select
                          id={`source-${sess.id}`}
                          className="input-control !min-h-[40px] !py-1.5 text-xs"
                          value={sess.energySource}
                          onChange={(e) => updateSession(sess.id, 'energySource', e.target.value as EnergySource)}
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
                        <label htmlFor={`start-${sess.id}`} className="block text-xs font-medium text-[var(--text-2)]">
                          {t('manual.startSoc')}
                        </label>
                        <input
                          id={`start-${sess.id}`}
                          type="number"
                          min={0}
                          max={99}
                          step={1}
                          className="input-control mono tabular-nums !min-h-[42px]"
                          value={sess.startSocPct}
                          onChange={(e) => updateSession(sess.id, 'startSocPct', Number(e.target.value) || 0)}
                        />
                      </div>

                      <div className="space-y-1">
                        <label htmlFor={`end-${sess.id}`} className="block text-xs font-medium text-[var(--text-2)]">
                          {t('manual.endSoc')}
                        </label>
                        <input
                          id={`end-${sess.id}`}
                          type="number"
                          min={1}
                          max={100}
                          step={1}
                          className="input-control mono tabular-nums !min-h-[42px]"
                          value={sess.endSocPct}
                          onChange={(e) => updateSession(sess.id, 'endSocPct', Number(e.target.value) || 0)}
                        />
                      </div>

                      <div className="space-y-1">
                        <label htmlFor={`kwh-${sess.id}`} className="block text-xs font-medium text-[var(--text-2)]">
                          {t('manual.energyKwh')}
                        </label>
                        <input
                          id={`kwh-${sess.id}`}
                          type="number"
                          min={0.2}
                          max={250}
                          step={0.1}
                          className="input-control mono tabular-nums !min-h-[42px]"
                          value={sess.energyKwh}
                          onChange={(e) => updateSession(sess.id, 'energyKwh', Number(e.target.value) || 0)}
                        />
                      </div>
                    </div>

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

                    {/* Collapsible optional thermal / power / timing conditions */}
                    <div className="pt-1">
                      <button
                        type="button"
                        aria-expanded={extrasOpen}
                        onClick={() => setSessionExtrasOpen((prev) => ({ ...prev, [sess.id]: !prev[sess.id] }))}
                        className="inline-flex min-h-[36px] items-center gap-2 text-xs font-semibold text-[var(--text-2)] hover:text-[var(--text)] transition-colors"
                      >
                        <Icon
                          name="chevronDown"
                          size={14}
                          className={`transition-transform duration-150 ${extrasOpen ? 'rotate-180' : ''}`}
                        />
                        <span>{t('manual.optionalConditions')}</span>
                      </button>

                      {extrasOpen && (
                        <div className="space-y-3 pt-3">
                          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                            <div className="space-y-1">
                              <label htmlFor={`temp-${sess.id}`} className="block text-[11px] font-medium text-[var(--text-3)]">
                                {t('manual.ambientTemp')}
                              </label>
                              <input
                                id={`temp-${sess.id}`}
                                type="number"
                                min={-40}
                                max={60}
                                step={1}
                                placeholder="18"
                                className="input-control mono tabular-nums !min-h-[38px] text-xs"
                                value={sess.ambientTempC ?? ''}
                                onChange={(e) => updateSession(sess.id, 'ambientTempC', numOrNull(e.target.value))}
                              />
                            </div>

                            <div className="space-y-1">
                              <label htmlFor={`power-${sess.id}`} className="block text-[11px] font-medium text-[var(--text-3)]">
                                {t('manual.powerKw')}
                              </label>
                              <input
                                id={`power-${sess.id}`}
                                type="number"
                                min={0.5}
                                max={500}
                                step={0.1}
                                placeholder="11"
                                className="input-control mono tabular-nums !min-h-[38px] text-xs"
                                value={sess.powerKw ?? ''}
                                onChange={(e) => updateSession(sess.id, 'powerKw', numOrNull(e.target.value))}
                              />
                            </div>

                            <div className="space-y-1">
                              <label htmlFor={`dur-${sess.id}`} className="block text-[11px] font-medium text-[var(--text-3)]">
                                {t('manual.durationMin')}
                              </label>
                              <input
                                id={`dur-${sess.id}`}
                                type="number"
                                min={1}
                                max={4320}
                                step={1}
                                placeholder="180"
                                className="input-control mono tabular-nums !min-h-[38px] text-xs"
                                value={sess.durationMin ?? ''}
                                onChange={(e) => updateSession(sess.id, 'durationMin', numOrNull(e.target.value))}
                              />
                            </div>

                            <div className="space-y-1">
                              <label htmlFor={`date-${sess.id}`} className="block text-[11px] font-medium text-[var(--text-3)]">
                                {t('manual.date')}
                              </label>
                              <input
                                id={`date-${sess.id}`}
                                type="date"
                                className="input-control mono !min-h-[38px] text-xs"
                                value={sess.date ?? ''}
                                onChange={(e) => updateSession(sess.id, 'date', e.target.value)}
                              />
                            </div>
                          </div>

                          <label className="flex items-start gap-2.5 text-xs text-[var(--text-2)] cursor-pointer">
                            <input
                              type="checkbox"
                              className="mt-0.5 h-4 w-4 accent-[var(--accent)]"
                              checked={Boolean(sess.climateOrPreconditioningOn)}
                              onChange={(e) => updateSession(sess.id, 'climateOrPreconditioningOn', e.target.checked)}
                            />
                            <span>{t('manual.climateOn')}</span>
                          </label>
                        </div>
                      )}
                    </div>

                    <SessionMediaUpload
                      sessionId={sess.id}
                      media={sess.media ?? []}
                      canUpload={canUploadMedia}
                      onRequireAuth={() => openAuthGate('signIn')}
                      onChange={(nextMedia: SessionMediaItem[]) => updateSession(sess.id, 'media', nextMedia)}
                    />
                  </div>
                );
              })}
            </div>
          </Card>

          {livePreviewStrip}

          <div className="flex flex-col-reverse sm:flex-row sm:items-center justify-between gap-3">
            <button
              type="button"
              onClick={() => goToWizardStep('vehicle')}
              className="btn-base btn-secondary !min-h-[44px] w-full sm:w-auto"
            >
              {t('manual.prevStep')}
            </button>
            <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5 w-full sm:w-auto">
              <button
                type="button"
                onClick={() => goToWizardStep('result')}
                className="btn-base btn-secondary !min-h-[44px]"
              >
                <span>{t('manual.skipToResult')}</span>
              </button>
              <button
                type="button"
                onClick={() => goToWizardStep('calibration')}
                className="btn-base btn-primary !min-h-[46px] !px-6"
              >
                <span>{t('manual.nextStep')}</span>
                <Icon name="arrowRight" size={16} />
              </button>
            </div>
          </div>
        </div>
      )}

      {/* STEP 3: Optional Corroboration Cross-Checks */}
      {wizardStep === 'calibration' && (
        <div className="max-w-3xl mx-auto space-y-5">
          <Card title={t('manual.corroborationCard')} subtitle={t('manual.corroborationHint')} icon="chart">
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
                      setSavedNotice(null);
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
                      setSavedNotice(null);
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
                      setSavedNotice(null);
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
                      setSavedNotice(null);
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
                      setSavedNotice(null);
                      setTripSocUsedPct(numOrNull(e.target.value));
                    }}
                  />
                </div>
              </div>
            </div>
          </Card>

          {livePreviewStrip}

          <div className="flex flex-col-reverse sm:flex-row sm:items-center justify-between gap-3">
            <button
              type="button"
              onClick={() => goToWizardStep('sessions')}
              className="btn-base btn-secondary !min-h-[44px] w-full sm:w-auto"
            >
              {t('manual.prevStep')}
            </button>
            <button
              type="button"
              onClick={() => goToWizardStep('result')}
              className="btn-base btn-primary !min-h-[46px] !px-6 w-full sm:w-auto"
            >
              <span>{t('manual.viewResult')}</span>
              <Icon name="arrowRight" size={16} />
            </button>
          </div>
        </div>
      )}

      {/* STEP 4: Full Result, Analytics & Account Save */}
      {wizardStep === 'result' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Primary Result & Save Actions */}
          <div className="lg:col-span-6 space-y-5">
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

            {/* Save / Verify Actions */}
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-2.5 w-full sm:w-auto">
                  <button
                    type="button"
                    onClick={saveToAccount}
                    disabled={saving}
                    className="btn-base btn-primary !min-h-[44px] w-full sm:w-auto"
                  >
                    <Icon name={user ? 'shield' : 'lock'} size={16} />
                    <span>
                      {user
                        ? saving
                          ? t('manual.saving')
                          : editingId
                            ? t('manual.updateBtn')
                            : t('manual.saveBtn')
                        : t('manual.auth.signInBtn')}
                    </span>
                  </button>

                  {user && (
                    <button
                      type="button"
                      onClick={verifyOnServer}
                      disabled={verifying}
                      className="btn-base btn-secondary !min-h-[44px] text-xs"
                    >
                      <Icon name="check" size={14} />
                      <span>{verifying ? t('manual.verifying') : t('manual.verifyBtn')}</span>
                    </button>
                  )}
                </div>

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

              {savedNotice && (
                <Banner kind="info" icon="check">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span>{t(savedNotice === 'updated' ? 'manual.updatedOk' : 'manual.savedOk')}</span>
                    <button
                      type="button"
                      onClick={() => onOpenAccount('cars')}
                      className="font-semibold text-[var(--accent)] hover:underline underline-offset-2 text-xs"
                    >
                      {t('manual.viewAccount')} →
                    </button>
                  </div>
                </Banner>
              )}
              {serverResult && !savedNotice && (
                <Banner kind="info" icon="check">
                  {t('manual.verifiedOk')}
                </Banner>
              )}
              {serverError && (
                <Banner kind="bad" icon="alert">
                  {serverError}
                </Banner>
              )}

              <div className="flex flex-wrap items-center gap-2.5 pt-2">
                <button
                  type="button"
                  onClick={() => goToWizardStep('sessions')}
                  className="btn-base btn-secondary !min-h-[42px] text-xs"
                >
                  {t('manual.editInputs')}
                </button>
              </div>
            </div>
          </div>

          {/* Analytics Breakdown & Guidance */}
          <div className="lg:col-span-6 space-y-5">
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
      )}

      {/* Inline Sign In / Register Modal for Multi-Session & Media Gating */}
      {authOpen && (
        <div
          className="fixed inset-0 z-[95] flex items-center justify-center bg-black/65 p-4 backdrop-blur-[2px]"
          role="dialog"
          aria-modal="true"
          aria-label={t('manual.auth.gateTitle')}
          onClick={() => setAuthOpen(false)}
        >
          <div className="w-full max-w-md space-y-3" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between gap-2 px-1">
              <p className="text-xs text-white/90 font-medium">{t('manual.auth.gateHint')}</p>
              <button
                type="button"
                onClick={() => setAuthOpen(false)}
                aria-label={t('common.close')}
                className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-[6px] border border-white/20 bg-black/40 text-white hover:bg-black/60"
              >
                <Icon name="close" size={16} />
              </button>
            </div>
            {session.accounts.enabled ? (
              <SignIn
                accounts={session.accounts}
                mode={authMode}
                onMode={setAuthMode}
                oauthNext="/estimate"
                title={t('manual.auth.gateTitle')}
                onSignedIn={(signed) => {
                  onUser(signed);
                  setAuthOpen(false);
                }}
              />
            ) : (
              <Banner kind="info" icon="info">
                {t('account.error.unavailable')}
              </Banner>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
