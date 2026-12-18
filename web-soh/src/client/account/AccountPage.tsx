import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { ApiError } from '../api';
import { formatDateTime, formatNumber, type MessageKey } from '../../shared/i18n';
import { formatMoney, type Order, type OrderItem, type OrderStatus } from '../../shared/shop';
import { buildManualVehicleKey } from '../../shared/manualSoh';
import {
  cancelMyOrder,
  changePassword,
  closeAccount,
  createPassport,
  deleteMyManualEstimate,
  deleteMyReport,
  deletePassport,
  myCars,
  myManualEstimates,
  myPassports,
  myReportPdfUrl,
  myReports,
  myShopOrders,
  resendVerification,
  signOutAccount,
  signOutEverywhere,
  updateMyOrder,
  updatePassport,
  updateProfile,
  verifyEmail,
  type AccountUser,
  type CarRow,
  type ManualEstimateSummary,
  type ManualVehicleGroup,
  type Passport,
  type ReportRow,
  type SessionInfo,
} from '../api';
import { usePreferences } from '../app/preferences';
import { PassportLink } from '../components/PassportLink';
import { CarHistory } from './CarHistory';
import { StickerButton } from './StickerButton';
import { Banner, Card, Icon, StatusText, UserAvatar } from '../components/ui';
import { messageFor, SignIn, type SignInMode } from './SignIn';

type Tab = 'cars' | 'passports' | 'orders' | 'settings';

const carName = (car: { make: string | null; model: string | null; year: number | null }, fallback: string): string =>
  [car.make, car.model, car.year].filter(Boolean).join(' ') || fallback;

async function resizeAvatarFile(file: File): Promise<string> {
  if (!file.type.startsWith('image/')) throw new Error('invalid image');
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('load failed'));
      el.src = url;
    });
    const w = img.naturalWidth || img.width;
    const h = img.naturalHeight || img.height;
    if (!w || !h) throw new Error('empty image');
    const size = 256;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('canvas unavailable');
    const side = Math.min(w, h);
    const sx = (w - side) / 2;
    const sy = (h - side) / 2;
    ctx.drawImage(img, sx, sy, side, side, 0, 0, size, size);

    const webp = canvas.toDataURL('image/webp', 0.85);
    if (webp.startsWith('data:image/webp') && webp.length <= 170_000) return webp;
    const jpeg = canvas.toDataURL('image/jpeg', 0.82);
    if (jpeg.length <= 170_000) return jpeg;
    const compact = canvas.toDataURL('image/jpeg', 0.68);
    if (compact.length <= 170_000) return compact;
    throw new Error('image too large');
  } finally {
    URL.revokeObjectURL(url);
  }
}

export function AccountPage({
  session,
  onUser,
  onNavigate,
  onReorder,
  onOrdersChanged,
}: {
  session: SessionInfo;
  onUser(user: AccountUser | null): void;
  onNavigate(path: string): void;
  onReorder?(items: OrderItem[]): void;
  onOrdersChanged?(): void;
}) {
  const { t, locale } = usePreferences();
  const params = new URLSearchParams(window.location.search);
  const resetToken = params.get('reset');
  const [mode, setMode] = useState<SignInMode>(resetToken ? 'reset' : 'signIn');
  const [tab, setTab] = useState<Tab>(() => {
    const wanted = params.get('tab');
    if (wanted === 'orders' && session.shopEnabled !== false) return 'orders';
    return wanted === 'passports' || wanted === 'settings' ? wanted : 'cars';
  });
  const [cars, setCars] = useState<CarRow[]>([]);
  const [manualVehicles, setManualVehicles] = useState<ManualVehicleGroup[]>([]);
  const [reports, setReports] = useState<ReportRow[]>([]);
  const [manualEstimates, setManualEstimates] = useState<ManualEstimateSummary[]>([]);
  const [passports, setPassports] = useState<Passport[]>([]);
  const [orders, setOrders] = useState<Order[]>([]);
  const [notice, setNotice] = useState<MessageKey | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [avatarBusy, setAvatarBusy] = useState(false);
  const avatarInputRef = useRef<HTMLInputElement>(null);
  const user = session.user;

  const reload = useCallback(async () => {
    const shopActive = session.shopEnabled !== false;
    const [carList, reportList, manualList, passportList, orderList] = await Promise.all([
      myCars(),
      myReports(),
      myManualEstimates(),
      myPassports(),
      shopActive ? myShopOrders().catch(() => ({ items: [] as Order[] })) : Promise.resolve({ items: [] as Order[] }),
    ]);
    setCars(carList.items);
    setManualVehicles(carList.manualVehicles ?? []);
    setReports(reportList.items);
    setManualEstimates(manualList.items);
    setPassports(passportList.items);
    setOrders(orderList.items);
  }, [session.shopEnabled]);

  useEffect(() => {
    if (!user) return;
    reload().catch(() => setError(t('auth.invalid')));
  }, [user, reload, t]);

  useEffect(() => {
    const verify = params.get('verify');
    const failed = params.get('error');
    if (failed) setError(t(`account.error.${failed}` as MessageKey));
    if (!verify) return;
    void (async () => {
      try {
        const result = await verifyEmail(verify);
        onUser(result.user);
        setNotice('account.verifyDone');
      } catch (problem) {
        setError(messageFor(problem, t, session.accounts.passwordMinLength));
      } finally {
        window.history.replaceState(null, '', '/account');
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (!session.accounts.enabled) {
    return (
      <Banner kind="info" icon="info">
        {t('account.error.unavailable')}
      </Banner>
    );
  }

  if (!user) {
    return (
      <div className="min-h-[65vh] flex items-center justify-center py-6">
        <div className="w-full max-w-md space-y-4">
          {error && (
            <Banner kind="bad" icon="alert">
              {error}
            </Banner>
          )}
          <SignIn
            accounts={session.accounts}
            mode={mode}
            onMode={(next) => {
              setMode(next);
              setError(null);
            }}
            resetToken={resetToken}
            onSignedIn={(signed) => {
              onUser(signed);
              window.history.replaceState(null, '', '/account');
            }}
          />
          <button
            type="button"
            className="text-sm font-medium text-[var(--accent)] hover:underline underline-offset-4"
            onClick={() => onNavigate('/')}
          >
            ← {t('nav.scanner')}
          </button>
        </div>
      </div>
    );
  }

  const showOrdersTab = session.shopEnabled !== false && (orders.length > 0 || tab === 'orders');

  const tabs: Array<{ id: Tab; key: MessageKey; icon: 'car' | 'copy' | 'bag' | 'gear'; count?: number }> = [
    { id: 'cars', key: 'account.cars', icon: 'car' },
    { id: 'passports', key: 'passport.shared', icon: 'copy' },
    ...(showOrdersTab ? [{ id: 'orders' as const, key: 'account.orders' as const, icon: 'bag' as const, count: orders.length }] : []),
    { id: 'settings', key: 'account.settings', icon: 'gear' },
  ];

  const handleAvatarFile = async (file: File) => {
    setAvatarBusy(true);
    setError(null);
    try {
      const dataUrl = await resizeAvatarFile(file);
      const result = await updateProfile({ avatarUrl: dataUrl });
      onUser(result.user);
      setNotice('account.saved');
    } catch {
      setError(t('account.avatarError'));
    } finally {
      setAvatarBusy(false);
    }
  };

  const handleAvatarRemove = async () => {
    setAvatarBusy(true);
    setError(null);
    try {
      const result = await updateProfile({ avatarUrl: null });
      onUser(result.user);
      setNotice('account.saved');
    } catch (problem) {
      setError(messageFor(problem, t, session.accounts.passwordMinLength));
    } finally {
      setAvatarBusy(false);
    }
  };

  return (
    <div className="space-y-6 min-w-0">
      <input
        ref={avatarInputRef}
        type="file"
        accept="image/png,image/jpeg,image/webp"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = '';
          if (file) void handleAvatarFile(file);
        }}
      />

      <section className="surface-card p-5 sm:p-6 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-4 min-w-0 flex-1">
          <button
            type="button"
            onClick={() => avatarInputRef.current?.click()}
            disabled={avatarBusy}
            aria-label={t('account.avatarChange')}
            title={t('account.avatarChange')}
            className="relative group shrink-0 rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
          >
            <UserAvatar src={user.avatarUrl} name={user.name || user.email} size="lg" className="transition-opacity group-hover:opacity-90" />
            <span className="absolute -bottom-0.5 -right-0.5 inline-flex h-6 w-6 items-center justify-center rounded-full border border-[var(--border)] bg-[var(--surface)] text-[var(--text)] shadow-xs group-hover:border-[var(--accent)] group-hover:text-[var(--accent)] transition-colors">
              <Icon name="camera" size={12} />
            </span>
          </button>

          <div className="min-w-0 space-y-1">
            <h1 className="text-xl sm:text-2xl font-bold text-[var(--text)] truncate">{user.name || user.email}</h1>
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-[var(--text-2)]">
              {user.name && <span className="truncate max-w-full">{user.email}</span>}
              {user.name && <span aria-hidden="true">·</span>}
              <StatusText tone={user.emailVerified ? 'good' : 'watch'}>
                {t(user.emailVerified ? 'account.verified' : 'account.unverified')}
              </StatusText>
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button type="button" className="btn-base btn-primary" onClick={() => onNavigate('/')}>
            <Icon name="bolt" size={16} />
            {t('account.scanNow')}
          </button>
          <button
            type="button"
            className="btn-base btn-secondary"
            onClick={() => {
              void signOutAccount().then(() => onUser(null));
            }}
          >
            <Icon name="logout" size={16} />
            {t('account.signOut')}
          </button>
        </div>
      </section>

      {notice && (
        <Banner kind="info" icon="check">
          {t(notice)}
        </Banner>
      )}
      {error && (
        <Banner kind="bad" icon="alert">
          {error}
        </Banner>
      )}
      {!user.emailVerified && session.accounts.canSendMail && (
        <Banner kind="warn" icon="info">
          {t('account.verifyNeeded')}{' '}
          <button
            type="button"
            className="font-semibold text-[var(--accent)] underline underline-offset-2"
            onClick={() => {
              void resendVerification().then((r) => setNotice(r.sent ? 'account.verifySent' : 'account.noMail'));
            }}
          >
            {t('account.verifyResend')}
          </button>
        </Banner>
      )}

      <div className="flex items-center gap-1 rounded-[8px] border border-[var(--border)] bg-[var(--surface-2)] p-1 overflow-x-auto" role="tablist">
        {tabs.map((item) => (
          <button
            key={item.id}
            type="button"
            role="tab"
            aria-selected={tab === item.id}
            onClick={() => setTab(item.id)}
            className={`flex-1 inline-flex items-center justify-center gap-2 px-4 py-2 text-xs sm:text-sm font-semibold rounded-lg whitespace-nowrap shrink-0 transition-colors ${
              tab === item.id ? 'bg-[var(--surface)] text-[var(--text)] shadow-sm' : 'text-[var(--text-2)] hover:text-[var(--text)]'
            }`}
          >
            <Icon name={item.icon} size={15} />
            <span>{t(item.key)}</span>
            {item.count !== undefined && item.count > 0 && (
              <span className="mono text-[11px] font-semibold text-[var(--text-3)] tabular-nums">({item.count})</span>
            )}
          </button>
        ))}
      </div>

      {tab === 'cars' && (
        <CarsTab
          cars={cars}
          manualVehicles={manualVehicles}
          reports={reports}
          manualEstimates={manualEstimates}
          passports={passports}
          manualEstimateEnabled={session.manualEstimateEnabled !== false}
          onNavigate={onNavigate}
          onManage={() => setTab('passports')}
          onShare={async (input) => {
            setError(null);
            try {
              await createPassport(input);
            } catch (problem) {
              const code = problem instanceof ApiError ? problem.code : String((problem as Error)?.message ?? problem);
              setError(
                code === 'scan not found'
                  ? t('passport.error.notFound')
                  : code === 'no scan of that car'
                    ? t('passport.error.noScan')
                    : t('share.failed', { message: code }),
              );
              window.scrollTo({ top: 0, behavior: 'smooth' });
              return false;
            }
            await reload();
            setTab('passports');
            window.scrollTo({ top: 0, behavior: 'smooth' });
            return true;
          }}
          onQuickPassport={async (reportId, label) => {
            const created = await createPassport({ reportId, reuse: true, label });
            await reload();
            return created;
          }}
          onDelete={async (id) => {
            await deleteMyReport(id);
            await reload();
          }}
          onDeleteManual={async (id) => {
            await deleteMyManualEstimate(id);
            await reload();
          }}
        />
      )}

      {tab === 'passports' && (
        <PassportsTab
          passports={passports}
          onChange={async (id, patch) => {
            await updatePassport(id, patch);
            await reload();
          }}
          onDelete={async (id) => {
            await deletePassport(id);
            await reload();
          }}
        />
      )}

      {tab === 'orders' && (
        <OrdersTab
          orders={orders}
          onNavigate={onNavigate}
          onReorder={onReorder}
          onOrderChanged={async (updated) => {
            setOrders((prev) => prev.map((o) => (o.id === updated.id ? updated : o)));
            onOrdersChanged?.();
          }}
        />
      )}

      {tab === 'settings' && (
        <SettingsTab
          user={user}
          session={session}
          avatarBusy={avatarBusy}
          onPickAvatar={() => avatarInputRef.current?.click()}
          onRemoveAvatar={() => void handleAvatarRemove()}
          onUser={onUser}
          onError={setError}
          onNotice={setNotice}
          onNavigate={onNavigate}
          locale={locale}
        />
      )}
    </div>
  );
}

function SohSparkline({ values }: { values: number[] }) {
  if (values.length < 2) return null;
  const min = Math.min(...values, 60);
  const max = Math.max(...values, 100);
  const range = Math.max(5, max - min);
  const w = 110;
  const h = 30;
  const pts = values
    .map((v, i) => {
      const x = (i / (values.length - 1)) * (w - 8) + 4;
      const y = h - 4 - ((v - min) / range) * (h - 8);
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');

  return (
    <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} className="shrink-0" aria-hidden="true">
      <polyline fill="none" stroke="var(--accent)" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" points={pts} />
    </svg>
  );
}

/** The live link that shares this car, if any. */
const liveLinkFor = (car: CarRow, passports: Passport[]): Passport | undefined =>
  passports.find((p) => p.live && (car.vin ? p.vin === car.vin : p.vin === null && p.reportId === car.latestReportId));

function CarsTab({
  cars,
  manualVehicles,
  reports,
  manualEstimates,
  passports,
  manualEstimateEnabled,
  onNavigate,
  onManage,
  onShare,
  onQuickPassport,
  onDelete,
  onDeleteManual,
}: {
  cars: CarRow[];
  manualVehicles: ManualVehicleGroup[];
  reports: ReportRow[];
  manualEstimates: ManualEstimateSummary[];
  passports: Passport[];
  manualEstimateEnabled: boolean;
  onNavigate(path: string): void;
  onManage(): void;
  onShare(input: { reportId: string; label?: string | null; showVin: boolean; showCells: boolean; expiresInDays: number | null }): Promise<boolean>;
  onQuickPassport(reportId: string, label: string): Promise<Passport>;
  onDelete(id: string): Promise<void>;
  onDeleteManual(id: string): Promise<void>;
}) {
  const { t, locale } = usePreferences();
  const [sharing, setSharing] = useState<CarRow | null>(null);
  const [historyTarget, setHistoryTarget] = useState<{ reportId: string; name: string } | null>(null);
  const historyRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!historyTarget) return;
    const raf = requestAnimationFrame(() => {
      historyRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
    return () => cancelAnimationFrame(raf);
  }, [historyTarget?.reportId]);

  if (reports.length === 0 && manualEstimates.length === 0) {
    return (
      <Card title={t('account.cars')} icon="car">
        <p className="text-sm text-[var(--text-2)] mb-4">{t('account.noHistoryYet')}</p>
        <div className="flex flex-wrap gap-2.5">
          <button type="button" className="btn-base btn-primary" onClick={() => onNavigate('/')}>
            <Icon name="bolt" size={15} />
            <span>{t('account.scanNow')}</span>
          </button>
          {manualEstimateEnabled && (
            <button type="button" className="btn-base btn-secondary" onClick={() => onNavigate('/estimate')}>
              <Icon name="calculator" size={15} />
              <span>{t('account.manualNew')}</span>
            </button>
          )}
        </div>
      </Card>
    );
  }

  const unifiedCars = [
    ...cars.map((car) => {
      const name = carName(car, t('results.vehicle'));
      const rawName = [car.make, car.model, car.year].filter(Boolean).join(' ');
      const fallbackKey = buildManualVehicleKey({ profileId: car.profileId, customName: rawName });
      const manualCount = car.manualCount ?? 0;
      const estimatePath = car.latestManualId
        ? `/estimate?id=${encodeURIComponent(car.latestManualId)}`
        : car.vin
          ? `/estimate?vin=${encodeURIComponent(car.vin)}`
          : `/estimate?carKey=${encodeURIComponent(fallbackKey)}`;

      const obdPoints = car.vin
        ? reports.filter((r) => r.vin === car.vin && r.soh !== null).map((r) => ({ at: r.scannedAt, soh: r.soh as number }))
        : [];
      const manPoints = manualEstimates
        .filter((m) => (car.vin ? m.vin === car.vin : m.vehicleKey === fallbackKey))
        .filter((m) => m.estimatedSohPct !== null)
        .map((m) => ({ at: m.measuredAt, soh: m.estimatedSohPct as number }));
      const series = [...obdPoints, ...manPoints].sort((a, b) => a.at - b.at).map((p) => p.soh);

      return {
        key: `obd-${car.vin ?? ''}-${car.latestReportId}`,
        name,
        vin: car.vin,
        hasObd: true,
        hasManual: manualCount > 0,
        obdSoh: car.soh,
        manualSoh: car.latestManualSoh ?? null,
        manualMargin: car.latestManualMargin ?? null,
        scans: car.scans,
        manualCount,
        lastAt: Math.max(car.lastAt, car.lastManualAt ?? 0),
        historyReportId: car.latestReportId,
        totalPoints: car.scans + manualCount,
        carRow: car,
        series,
        estimatePath,
      };
    }),
    ...manualVehicles.map((m) => {
      const series = manualEstimates
        .filter((e) => (m.vin ? e.vin === m.vin : e.vehicleKey === m.vehicleKey))
        .filter((e) => e.estimatedSohPct !== null)
        .sort((a, b) => a.measuredAt - b.measuredAt)
        .map((e) => e.estimatedSohPct as number);

      return {
        key: `manual-${m.vehicleKey}`,
        name: m.vehicleLabel,
        vin: m.vin,
        hasObd: false,
        hasManual: true,
        obdSoh: null,
        manualSoh: m.latestManualSoh,
        manualMargin: m.latestManualMargin,
        scans: 0,
        manualCount: m.manualCount,
        lastAt: m.lastManualAt,
        historyReportId: `manual:${m.latestManualId}`,
        totalPoints: m.manualCount,
        carRow: null as CarRow | null,
        series,
        estimatePath: `/estimate?id=${encodeURIComponent(m.latestManualId)}`,
      };
    }),
  ].sort((a, b) => b.lastAt - a.lastAt);

  return (
    <div className="space-y-6 min-w-0">
      <Card title={t('account.cars')} icon="car">
        <div className="divide-y divide-[var(--border)]">
          {unifiedCars.map((v) => {
            const sourceKey: MessageKey =
              v.hasObd && v.hasManual ? 'account.source.hybrid' : v.hasObd ? 'account.source.obd' : 'account.source.manual';
            const sourceTone = v.hasObd && v.hasManual ? 'good' : v.hasObd ? 'info' : 'watch';
            const primarySoh = v.obdSoh ?? v.manualSoh;

            return (
              <div key={v.key} className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 py-4 first:pt-0 last:pb-0">
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex items-baseline justify-between gap-2">
                    <div className="font-semibold text-[var(--text)] min-w-0 break-words">{v.name}</div>
                    {primarySoh !== null && (
                      <span className="sm:hidden text-base font-bold mono text-[var(--accent)] shrink-0 tabular-nums">
                        {formatNumber(locale, primarySoh, 1)}%
                        {v.obdSoh === null && v.manualMargin !== null && (
                          <span className="text-xs font-normal text-[var(--text-3)]"> ±{formatNumber(locale, v.manualMargin, 1)}%</span>
                        )}
                      </span>
                    )}
                  </div>

                  <div className="text-xs text-[var(--text-2)] flex flex-wrap items-center gap-x-2 gap-y-0.5">
                    <StatusText tone={sourceTone}>{t(sourceKey)}</StatusText>
                    {v.vin && <span aria-hidden="true">·</span>}
                    {v.vin && <span className="mono break-all">{v.vin}</span>}
                    {v.scans > 0 && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span>{t('account.scans', { n: v.scans })}</span>
                      </>
                    )}
                    {v.manualCount > 0 && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span>
                          {t('account.source.manual')}: {v.manualCount}
                        </span>
                      </>
                    )}
                    <span aria-hidden="true">·</span>
                    <span>{t('account.lastScan', { date: formatDateTime(locale, new Date(v.lastAt).toISOString()) })}</span>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 sm:gap-3 w-full sm:w-auto sm:justify-end">
                  {v.series.length >= 2 && (
                    <div className="hidden sm:flex items-center gap-2" title={t('account.sohTrend')}>
                      <SohSparkline values={v.series} />
                    </div>
                  )}

                  {v.obdSoh !== null && (
                    <div className="hidden sm:flex flex-col items-end leading-tight">
                      {v.manualSoh !== null && <span className="text-[10px] font-semibold uppercase tracking-wide text-[var(--text-3)]">OBD</span>}
                      <span className="text-lg font-bold mono text-[var(--accent)] tabular-nums">{formatNumber(locale, v.obdSoh, 1)}%</span>
                    </div>
                  )}

                  {v.manualSoh !== null && (
                    <div className="hidden sm:flex flex-col items-end leading-tight">
                      {v.obdSoh !== null && (
                        <span className="text-[10px] font-semibold uppercase tracking-wide text-[var(--text-3)]">Manual</span>
                      )}
                      <span
                        className={`${v.obdSoh !== null ? 'text-sm font-semibold text-[var(--text)]' : 'text-lg font-bold text-[var(--accent)]'} mono tabular-nums`}
                      >
                        {formatNumber(locale, v.manualSoh, 1)}%
                        {v.manualMargin !== null && (
                          <span className="text-xs font-normal text-[var(--text-3)]"> ±{formatNumber(locale, v.manualMargin, 1)}%</span>
                        )}
                      </span>
                    </div>
                  )}

                  {v.totalPoints >= 2 && (
                    <button
                      type="button"
                      className="btn-base btn-secondary !min-h-[36px] !px-3 text-xs max-w-full !whitespace-normal text-center"
                      aria-pressed={historyTarget?.reportId === v.historyReportId}
                      onClick={() =>
                        setHistoryTarget(historyTarget?.reportId === v.historyReportId ? null : { reportId: v.historyReportId, name: v.name })
                      }
                    >
                      <Icon name="chart" size={14} />
                      <span>{t('history.button')}</span>
                    </button>
                  )}

                  {manualEstimateEnabled && (
                    <button
                      type="button"
                      className="btn-base btn-secondary !min-h-[36px] !px-3 text-xs max-w-full !whitespace-normal text-center"
                      onClick={() => onNavigate(v.estimatePath)}
                    >
                      <Icon name="calculator" size={14} />
                      <span>{t('account.manualAddSession')}</span>
                    </button>
                  )}

                  {v.carRow &&
                    (liveLinkFor(v.carRow, passports) ? (
                      <button
                        type="button"
                        className="btn-base btn-secondary !min-h-[36px] !px-3 text-xs text-[var(--good)] max-w-full !whitespace-normal text-center"
                        onClick={onManage}
                      >
                        <Icon name="check" size={14} />
                        <span>{t('passport.manage')}</span>
                      </button>
                    ) : (
                      <button
                        type="button"
                        className="btn-base btn-secondary !min-h-[36px] !px-3 text-xs max-w-full !whitespace-normal text-center"
                        onClick={() => setSharing(v.carRow)}
                      >
                        <Icon name="external" size={14} />
                        <span>{t('passport.create')}</span>
                      </button>
                    ))}
                </div>
              </div>
            );
          })}
        </div>
      </Card>

      {historyTarget && (
        <div ref={historyRef} className="scroll-mt-20">
          <CarHistory
            key={historyTarget.reportId}
            reportId={historyTarget.reportId}
            carName={historyTarget.name}
            onClose={() => setHistoryTarget(null)}
          />
        </div>
      )}

      {sharing && (
        <ShareForm
          car={sharing}
          onCancel={() => setSharing(null)}
          onShare={async (input) => {
            if (await onShare(input)) setSharing(null);
          }}
        />
      )}

      {(manualEstimates.length > 0 || manualEstimateEnabled) && (
        <Card
          title={t('account.manualMeasurements')}
          icon="calculator"
          actions={
            manualEstimateEnabled ? (
              <button type="button" className="btn-base btn-secondary !min-h-[34px] !px-3 text-xs" onClick={() => onNavigate('/estimate')}>
                <Icon name="plus" size={14} />
                <span>{t('account.manualNew')}</span>
              </button>
            ) : undefined
          }
        >
          {manualEstimates.length === 0 ? (
            <p className="text-sm text-[var(--text-2)]">{t('account.manualMeasurementsNone')}</p>
          ) : (
            <div className="divide-y divide-[var(--border)]">
              {manualEstimates.map((m) => {
                const confTone = m.confidenceLevel === 'high' ? 'good' : m.confidenceLevel === 'moderate' ? 'info' : 'watch';
                return (
                  <div key={m.id} className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5 sm:gap-3 py-3.5 first:pt-0 last:pb-0">
                    <div className="min-w-0 flex-1">
                      <div className="flex items-baseline justify-between gap-2">
                        <div className="font-semibold text-sm text-[var(--text)] min-w-0 break-words">{m.vehicleLabel}</div>
                        <span className="sm:hidden text-sm font-bold mono text-[var(--text)] shrink-0 tabular-nums">
                          {m.estimatedSohPct !== null ? `${formatNumber(locale, m.estimatedSohPct, 1)}%` : '—'}
                        </span>
                      </div>
                      <div className="text-xs text-[var(--text-3)] mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5">
                        <span>{formatDateTime(locale, new Date(m.measuredAt).toISOString())}</span>
                        {m.vin && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="mono break-all">{m.vin}</span>
                          </>
                        )}
                        <span aria-hidden="true">·</span>
                        <span>{t('account.manualSessionsCount', { n: m.sessionCount })}</span>
                        {m.mediaCount > 0 && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span>{t('account.manualMediaCount', { n: m.mediaCount })}</span>
                          </>
                        )}
                        <span aria-hidden="true">·</span>
                        <StatusText tone={confTone}>{t(`manual.result.conf.${m.confidenceLevel}` as MessageKey)}</StatusText>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto sm:justify-end">
                      <span className="hidden sm:inline text-sm font-bold mono text-[var(--text)] tabular-nums">
                        {m.estimatedSohPct !== null ? `${formatNumber(locale, m.estimatedSohPct, 1)}%` : '—'}
                        {m.marginPct !== null && (
                          <span className="text-xs font-normal text-[var(--text-3)]"> ±{formatNumber(locale, m.marginPct, 1)}%</span>
                        )}
                      </span>
                      <button
                        type="button"
                        className="btn-base btn-secondary !min-h-[34px] !px-3 text-xs max-w-full !whitespace-normal"
                        onClick={() => onNavigate(`/estimate?id=${encodeURIComponent(m.id)}`)}
                      >
                        <Icon name="calculator" size={14} />
                        <span>{t('account.manualAddSession')}</span>
                      </button>
                      <button
                        type="button"
                        className="btn-base btn-secondary !min-h-[34px] !w-[34px] !p-0 text-[var(--text-2)] hover:text-[var(--bad)]"
                        title={t('account.deleteScan')}
                        aria-label={t('account.deleteScan')}
                        onClick={() => {
                          if (window.confirm(t('account.manualDeleteConfirm'))) void onDeleteManual(m.id);
                        }}
                      >
                        <Icon name="trash" size={15} />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </Card>
      )}

      {reports.length > 0 && (
        <Card title={t('account.history')} icon="list">
          <div className="divide-y divide-[var(--border)]">
            {reports.map((report) => (
              <div key={report.id} className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5 sm:gap-3 py-3.5 first:pt-0 last:pb-0">
                <div className="min-w-0 flex-1">
                  <div className="flex items-baseline justify-between gap-2">
                    <div className="font-semibold text-sm text-[var(--text)] min-w-0 break-words">{carName(report, t('results.vehicle'))}</div>
                    {report.soh !== null && (
                      <span className="sm:hidden text-sm font-bold mono text-[var(--text)] shrink-0 tabular-nums">
                        {formatNumber(locale, report.soh, 1)}%
                      </span>
                    )}
                  </div>
                  <div className="text-xs text-[var(--text-3)] mt-0.5 break-words">
                    {formatDateTime(locale, new Date(report.scannedAt).toISOString())}
                    {report.vin ? ' · ' : ''}
                    {report.vin && <span className="mono break-all">{report.vin}</span>}
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto sm:justify-end">
                  {report.soh !== null && (
                    <span className="hidden sm:inline text-sm font-bold mono text-[var(--text)] tabular-nums">
                      {formatNumber(locale, report.soh, 1)}%
                    </span>
                  )}
                  {report.stored && (
                    <a
                      className="btn-base btn-secondary !min-h-[34px] !px-3 text-xs max-w-full !whitespace-normal"
                      href={myReportPdfUrl(report.id)}
                      download
                    >
                      <Icon name="download" size={14} />
                      <span>{t('account.downloadPdf')}</span>
                    </a>
                  )}
                  {report.stored && (
                    <StickerButton
                      reportId={report.id}
                      passportUrl={
                        passports.find(
                          (p) =>
                            p.live &&
                            ((report.vin && p.vin === report.vin) || p.reportId === report.id),
                        )?.url ?? null
                      }
                      onActivatePassport={() => onQuickPassport(report.id, carName(report, t('results.vehicle')))}
                    />
                  )}
                  <button
                    type="button"
                    className="btn-base btn-secondary !min-h-[34px] !w-[34px] !p-0 text-[var(--text-2)] hover:text-[var(--bad)]"
                    title={t('account.deleteScan')}
                    aria-label={t('account.deleteScan')}
                    onClick={() => {
                      if (window.confirm(t('account.deleteScanConfirm'))) void onDelete(report.id);
                    }}
                  >
                    <Icon name="trash" size={15} />
                  </button>
                </div>
              </div>
            ))}
          </div>
        </Card>
      )}
    </div>
  );
}

function ShareForm({
  car,
  onShare,
  onCancel,
}: {
  car: CarRow;
  onShare(input: { reportId: string; label?: string | null; showVin: boolean; showCells: boolean; expiresInDays: number | null }): Promise<void>;
  onCancel(): void;
}) {
  const { t } = usePreferences();
  const [label, setLabel] = useState(carName(car, ''));
  const [showVin, setShowVin] = useState(Boolean(car.vin));
  const [showCells, setShowCells] = useState(true);
  const [days, setDays] = useState<string>('');
  const [busy, setBusy] = useState(false);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    // The newest scan names the car: the service shares the VIN's whole history, or this scan when there is no VIN.
    await onShare({ reportId: car.latestReportId, label: label.trim() || null, showVin, showCells, expiresInDays: days ? Number(days) : null }).finally(() => setBusy(false));
  };

  return (
    <Card title={t('passport.createFor', { car: carName(car, t('results.vehicle')) })} icon="copy">
      <form className="space-y-4" onSubmit={submit}>
        <div className="space-y-1.5">
          <label htmlFor="pp-label" className="block text-sm font-medium text-[var(--text-2)]">
            {t('passport.label')}
          </label>
          <input id="pp-label" className="input-control" value={label} onChange={(e) => setLabel(e.target.value)} maxLength={80} />
          <p className="text-xs text-[var(--text-3)]">{t('passport.labelHint')}</p>
        </div>

        {car.vin && (
          <label className="flex items-start gap-3 text-sm text-[var(--text)] cursor-pointer">
            <input type="checkbox" className="mt-1 h-4 w-4 accent-[var(--accent)]" checked={showVin} onChange={(e) => setShowVin(e.target.checked)} />
            <span>
              {t('passport.showVin')}
              <span className="text-[var(--text-3)]"> — {t('passport.showVinHint')}</span>
            </span>
          </label>
        )}

        <label className="flex items-start gap-3 text-sm text-[var(--text)] cursor-pointer">
          <input type="checkbox" className="mt-1 h-4 w-4 accent-[var(--accent)]" checked={showCells} onChange={(e) => setShowCells(e.target.checked)} />
          <span>{t('passport.showCells')}</span>
        </label>

        <div className="space-y-1.5 max-w-xs">
          <label htmlFor="pp-days" className="block text-sm font-medium text-[var(--text-2)]">
            {t('passport.expires')}
          </label>
          <select id="pp-days" className="input-control" value={days} onChange={(e) => setDays(e.target.value)}>
            <option value="">{t('passport.expires.never')}</option>
            {[7, 30, 90, 365].map((n) => (
              <option key={n} value={n}>
                {t('passport.expires.days', { n })}
              </option>
            ))}
          </select>
        </div>

        <div className="flex flex-wrap gap-2.5 pt-2">
          <button type="submit" className="btn-base btn-primary" disabled={busy}>
            <Icon name="check" size={16} />
            {t('passport.create')}
          </button>
          <button type="button" className="btn-base btn-secondary" onClick={onCancel}>
            {t('common.cancel')}
          </button>
        </div>
      </form>
    </Card>
  );
}

function PassportsTab({
  passports,
  onChange,
  onDelete,
}: {
  passports: Passport[];
  onChange(id: number, patch: { showVin?: boolean; showCells?: boolean; revoked?: boolean }): Promise<void>;
  onDelete(id: number): Promise<void>;
}) {
  const { t, locale } = usePreferences();

  if (passports.length === 0) {
    return (
      <Card title={t('passport.shared')} icon="copy">
        <p className="text-sm text-[var(--text-2)]">{t('passport.none')}</p>
      </Card>
    );
  }

  return (
    <div className="space-y-5">
      {passports.map((passport) => {
        const expired = passport.expiresAt !== null && passport.expiresAt <= Date.now();
        return (
          <Card
            key={passport.id}
            title={passport.label || passport.vin || passport.slug}
            icon="copy"
            actions={
              <StatusText tone={passport.live ? 'good' : 'bad'}>
                {passport.live ? t('passport.live') : expired ? t('passport.expired') : t('passport.off')}
              </StatusText>
            }
          >
            <div className="space-y-4">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-[var(--text-3)]">
                <span>{t('passport.scans', { n: passport.reportCount })}</span>
                <span aria-hidden="true">·</span>
                <span>
                  {passport.views > 0
                    ? `${t('passport.views', { n: passport.views })}${passport.lastViewedAt ? ` · ${formatDateTime(locale, new Date(passport.lastViewedAt).toISOString())}` : ''}`
                    : t('passport.neverViewed')}
                </span>
              </div>

              {passport.live ? (
                <PassportLink url={passport.url} filename={`passport-qr-${passport.slug.slice(0, 6)}.png`} />
              ) : (
                <input className="input-control mono w-full opacity-60" readOnly value={passport.url} />
              )}

              <div className="flex flex-wrap gap-x-6 gap-y-2 pt-1">
                {passport.vin && (
                  <label className="flex items-center gap-2.5 text-sm text-[var(--text)] cursor-pointer">
                    <input
                      type="checkbox"
                      className="h-4 w-4 accent-[var(--accent)]"
                      checked={passport.showVin}
                      onChange={(e) => void onChange(passport.id, { showVin: e.target.checked })}
                    />
                    <span>{t('passport.showVin')}</span>
                  </label>
                )}
                <label className="flex items-center gap-2.5 text-sm text-[var(--text)] cursor-pointer">
                  <input
                    type="checkbox"
                    className="h-4 w-4 accent-[var(--accent)]"
                    checked={passport.showCells}
                    onChange={(e) => void onChange(passport.id, { showCells: e.target.checked })}
                  />
                  <span>{t('passport.showCells')}</span>
                </label>
              </div>

              <div className="flex flex-wrap gap-2.5 pt-2 border-t border-[var(--border)]">
                <button type="button" className="btn-base btn-secondary" onClick={() => void onChange(passport.id, { revoked: passport.revokedAt === null })}>
                  <Icon name={passport.revokedAt === null ? 'lock' : 'eye'} size={15} />
                  {passport.revokedAt === null ? t('passport.revoke') : t('passport.enable')}
                </button>
                <button
                  type="button"
                  className="btn-base btn-danger"
                  onClick={() => {
                    if (window.confirm(t('passport.deleteConfirm'))) void onDelete(passport.id);
                  }}
                >
                  <Icon name="trash" size={15} />
                  {t('passport.delete')}
                </button>
              </div>
            </div>
          </Card>
        );
      })}
    </div>
  );
}

function SettingsTab({
  user,
  session,
  avatarBusy,
  onPickAvatar,
  onRemoveAvatar,
  onUser,
  onError,
  onNotice,
  onNavigate,
  locale,
}: {
  user: AccountUser;
  session: SessionInfo;
  avatarBusy: boolean;
  onPickAvatar(): void;
  onRemoveAvatar(): void;
  onUser(user: AccountUser | null): void;
  onError(message: string | null): void;
  onNotice(key: MessageKey | null): void;
  onNavigate(path: string): void;
  locale: string;
}) {
  const { t } = usePreferences();
  const [name, setName] = useState(user.name ?? '');
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const minLength = session.accounts.passwordMinLength;

  const guard = async (action: () => Promise<void>) => {
    onError(null);
    try {
      await action();
    } catch (problem) {
      onError(messageFor(problem, t, minLength));
    }
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-start">
      <div className="space-y-6">
        <Card title={t('account.settings')} icon="gear">
          <div className="space-y-5">
            <div className="flex flex-wrap items-center gap-4 pb-4 border-b border-[var(--border)]">
              <UserAvatar src={user.avatarUrl} name={user.name || user.email} size="lg" />
              <div className="min-w-0 flex-1 space-y-2">
                <div className="text-sm font-medium text-[var(--text)]">{t('account.avatar')}</div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    className="btn-base btn-secondary !min-h-[34px] !px-3 text-xs"
                    disabled={avatarBusy}
                    onClick={onPickAvatar}
                  >
                    <Icon name="camera" size={14} />
                    <span>{t('account.avatarChange')}</span>
                  </button>
                  {user.avatarUrl && (
                    <button
                      type="button"
                      className="btn-base btn-secondary !min-h-[34px] !px-3 text-xs text-[var(--bad)]"
                      disabled={avatarBusy}
                      onClick={onRemoveAvatar}
                    >
                      <Icon name="trash" size={14} />
                      <span>{t('account.avatarRemove')}</span>
                    </button>
                  )}
                </div>
                <p className="text-xs text-[var(--text-3)]">{t('account.avatarHint')}</p>
              </div>
            </div>

            <form
              className="space-y-4"
              onSubmit={(event) => {
                event.preventDefault();
                void guard(async () => {
                  const result = await updateProfile({ name: name.trim() || null, locale });
                  onUser(result.user);
                  onNotice('account.saved');
                });
              }}
            >
              <div className="space-y-1.5">
                <label htmlFor="set-name" className="block text-sm font-medium text-[var(--text-2)]">
                  {t('account.name')}
                </label>
                <input id="set-name" className="input-control" value={name} onChange={(e) => setName(e.target.value)} maxLength={80} />
              </div>
              <button type="submit" className="btn-base btn-primary">
                <Icon name="check" size={15} />
                {t('account.saved').replace('.', '')}
              </button>
            </form>
          </div>
        </Card>

        <Card title={t('account.delete')} icon="trash">
          <p className="text-sm text-[var(--text-2)] mb-4">{t('account.deleteHint')}</p>
          <form
            className="space-y-4"
            onSubmit={(event) => {
              event.preventDefault();
              if (!window.confirm(t('account.deleteConfirm'))) return;
              void guard(async () => {
                await closeAccount(user.hasPassword ? confirmPassword : undefined);
                onUser(null);
                onNavigate('/');
              });
            }}
          >
            {user.hasPassword && (
              <div className="space-y-1.5">
                <label htmlFor="del-password" className="block text-sm font-medium text-[var(--text-2)]">
                  {t('account.password')}
                </label>
                <input
                  id="del-password"
                  className="input-control"
                  type="password"
                  autoComplete="current-password"
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  required
                />
              </div>
            )}
            <button type="submit" className="btn-base btn-danger">
              <Icon name="trash" size={15} />
              {t('account.delete')}
            </button>
          </form>
        </Card>
      </div>

      <Card title={t('account.security')} icon="lock">
        <form
          className="space-y-4"
          onSubmit={(event) => {
            event.preventDefault();
            void guard(async () => {
              const result = await changePassword(next, user.hasPassword ? current : undefined);
              onUser(result.user);
              setCurrent('');
              setNext('');
              onNotice('account.saved');
            });
          }}
        >
          {!user.hasPassword && user.providers.length > 0 && (
            <p className="text-sm text-[var(--text-2)]">
              {t('account.setPasswordHint', { providers: user.providers.map((p) => t(`account.provider.${p}` as MessageKey)).join(', ') })}
            </p>
          )}
          {user.hasPassword && (
            <div className="space-y-1.5">
              <label htmlFor="set-current" className="block text-sm font-medium text-[var(--text-2)]">
                {t('account.passwordCurrent')}
              </label>
              <input
                id="set-current"
                className="input-control"
                type="password"
                autoComplete="current-password"
                value={current}
                onChange={(e) => setCurrent(e.target.value)}
                required
              />
            </div>
          )}
          <div className="space-y-1.5">
            <label htmlFor="set-next" className="block text-sm font-medium text-[var(--text-2)]">
              {t('account.passwordNew')}
            </label>
            <input
              id="set-next"
              className="input-control"
              type="password"
              autoComplete="new-password"
              value={next}
              onChange={(e) => setNext(e.target.value)}
              minLength={minLength}
              required
            />
            <p className="text-xs text-[var(--text-3)]">{t('account.minLength', { n: minLength })}</p>
          </div>
          <button type="submit" className="btn-base btn-primary">
            {t(user.hasPassword ? 'account.changePassword' : 'account.setPassword')}
          </button>
        </form>

        <div className="mt-6 pt-5 border-t border-[var(--border)] space-y-3">
          <p className="text-xs text-[var(--text-2)]">{t('account.signOutAllHint')}</p>
          <button
            type="button"
            className="btn-base btn-secondary"
            onClick={() => {
              void signOutEverywhere().then(() => onUser(null));
            }}
          >
            <Icon name="logout" size={15} />
            {t('account.signOutAll')}
          </button>
        </div>
      </Card>
    </div>
  );
}

const ORDER_STATUS_TONE: Record<OrderStatus, 'good' | 'watch' | 'bad' | 'info' | 'unknown'> = {
  pending: 'watch',
  confirmed: 'info',
  shipped: 'good',
  cancelled: 'bad',
};

const ORDER_STEPS: Array<'pending' | 'confirmed' | 'shipped'> = ['pending', 'confirmed', 'shipped'];

function OrdersTab({
  orders,
  onNavigate,
  onReorder,
  onOrderChanged,
}: {
  orders: Order[];
  onNavigate(path: string): void;
  onReorder?(items: OrderItem[]): void;
  onOrderChanged(order: Order): Promise<void> | void;
}) {
  const { t, locale } = usePreferences();
  const [editingId, setEditingId] = useState<string | null>(null);
  const [confirmCancelId, setConfirmCancelId] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ kind: 'info' | 'bad'; text: string } | null>(null);

  const [phone, setPhone] = useState('');
  const [address, setAddress] = useState('');
  const [city, setCity] = useState('');
  const [postalCode, setPostalCode] = useState('');
  const [notes, setNotes] = useState('');

  if (orders.length === 0) {
    return (
      <Card title={t('shop.myOrders')} icon="bag">
        <div className="space-y-4">
          <p className="text-sm text-[var(--text-2)]">{t('shop.noOrders')}</p>
          <button type="button" className="btn-base btn-ink" onClick={() => onNavigate('/shop')}>
            <Icon name="bag" size={15} />
            <span>{t('shop.browse')}</span>
          </button>
        </div>
      </Card>
    );
  }

  const activeCount = orders.filter((o) => o.status === 'pending' || o.status === 'confirmed').length;

  const beginEdit = (order: Order) => {
    setConfirmCancelId(null);
    setFeedback(null);
    setEditingId(order.id);
    setPhone(order.customerPhone);
    setAddress(order.shippingAddress);
    setCity(order.shippingCity);
    setPostalCode(order.postalCode);
    setNotes(order.notes ?? '');
  };

  const saveEdit = async (event: FormEvent, orderId: string) => {
    event.preventDefault();
    setBusyId(orderId);
    setFeedback(null);
    try {
      const res = await updateMyOrder(orderId, {
        customerPhone: phone.trim(),
        shippingAddress: address.trim(),
        shippingCity: city.trim(),
        postalCode: postalCode.trim(),
        notes: notes.trim() || null,
      });
      await onOrderChanged(res.order);
      setEditingId(null);
      setFeedback({ kind: 'info', text: t('shop.deliveryUpdated') });
    } catch (e) {
      setFeedback({ kind: 'bad', text: (e as Error).message });
    } finally {
      setBusyId(null);
    }
  };

  const cancelOrder = async (orderId: string) => {
    setBusyId(orderId);
    setConfirmCancelId(null);
    setFeedback(null);
    try {
      const res = await cancelMyOrder(orderId);
      await onOrderChanged(res.order);
      setEditingId(null);
      setFeedback({ kind: 'info', text: t('shop.orderCancelled') });
    } catch (e) {
      setFeedback({ kind: 'bad', text: (e as Error).message });
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-[var(--text-2)]">{t('shop.ordersSubtitle')}</p>
        {activeCount > 0 && (
          <span className="mono text-xs font-semibold text-[var(--accent)] tabular-nums">
            {t('shop.activeOrdersCount', { n: activeCount })}
          </span>
        )}
      </div>

      {feedback && (
        <Banner kind={feedback.kind} icon={feedback.kind === 'info' ? 'check' : 'alert'}>
          {feedback.text}
        </Banner>
      )}

      {orders.map((order) => {
        const isEditing = editingId === order.id;
        const isConfirmCancel = confirmCancelId === order.id;
        const isBusy = busyId === order.id;
        const stepIdx = order.status === 'shipped' ? 2 : order.status === 'confirmed' ? 1 : order.status === 'pending' ? 0 : -1;

        return (
          <Card
            key={order.id}
            title={order.orderNumber}
            subtitle={formatDateTime(locale, new Date(order.createdAt).toISOString())}
            icon="package"
            actions={
              <div className="flex items-center gap-3">
                <span className="mono text-sm sm:text-base font-bold text-[var(--text)] tabular-nums">
                  {formatMoney(order.totalCents, order.currency, locale)}
                </span>
                <StatusText tone={ORDER_STATUS_TONE[order.status]}>{t(`shop.status.${order.status}` as MessageKey)}</StatusText>
              </div>
            }
          >
            <div className="space-y-4">
              {order.status !== 'cancelled' && (
                <ol className="grid grid-cols-3 gap-2 rounded-[6px] border border-[var(--border)] bg-[var(--surface-2)] p-1.5">
                  {ORDER_STEPS.map((st, idx) => {
                    const reached = idx <= stepIdx;
                    const current = idx === stepIdx;
                    return (
                      <li
                        key={st}
                        className={`flex items-center justify-center gap-1.5 rounded-[5px] px-2 py-1.5 text-xs font-semibold transition-colors ${
                          current
                            ? 'bg-[var(--surface)] text-[var(--text)] border border-[var(--border)] shadow-xs'
                            : reached
                              ? 'text-[var(--good)]'
                              : 'text-[var(--text-3)]'
                        }`}
                      >
                        <Icon name={reached && !current ? 'check' : current && st === 'shipped' ? 'check' : 'package'} size={13} />
                        <span className="truncate">{t(`shop.orderStep.${st}` as MessageKey)}</span>
                      </li>
                    );
                  })}
                </ol>
              )}

              <ul className="divide-y divide-[var(--border)] text-sm">
                {order.items.map((item) => (
                  <li key={`${order.id}-${item.productId}`} className="py-2 flex items-center justify-between gap-2">
                    <span className="text-[var(--text)]">
                      {item.title}{' '}
                      <span className="mono text-xs text-[var(--text-3)] tabular-nums">
                        × {item.quantity} ({formatMoney(item.unitPriceCents, order.currency, locale)})
                      </span>
                    </span>
                    <span className="mono font-semibold text-[var(--text)] tabular-nums">
                      {formatMoney(item.lineTotalCents, order.currency, locale)}
                    </span>
                  </li>
                ))}
              </ul>

              <div className="flex flex-wrap items-center justify-between gap-3 text-xs text-[var(--text-2)] pt-1 border-t border-[var(--border)]">
                <div className="flex flex-wrap items-center gap-3">
                  <span>
                    {t('shop.subtotal')}: <strong className="mono text-[var(--text)]">{formatMoney(order.subtotalCents, order.currency, locale)}</strong>
                  </span>
                  <span aria-hidden="true">·</span>
                  <span>
                    {t('shop.shipping')}:{' '}
                    <strong className={`mono ${order.shippingCents === 0 ? 'text-[var(--good)]' : 'text-[var(--text)]'}`}>
                      {order.shippingCents === 0 ? t('shop.free') : formatMoney(order.shippingCents, order.currency, locale)}
                    </strong>
                  </span>
                  {order.fxRate && order.currency === 'RON' && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="mono text-[var(--text-3)]">1 EUR = {order.fxRate.toFixed(4)} RON</span>
                    </>
                  )}
                </div>
                <span className="mono font-bold text-[var(--text)]">
                  {t('shop.total')}: {formatMoney(order.totalCents, order.currency, locale)}
                </span>
              </div>

              {isEditing ? (
                <form className="rounded-[8px] border border-[var(--border)] bg-[var(--surface-2)] p-4 space-y-3" onSubmit={(e) => void saveEdit(e, order.id)}>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div className="space-y-1">
                      <label htmlFor={`ord-phone-${order.id}`} className="block text-xs font-medium text-[var(--text-2)]">
                        {t('shop.customerPhone')}
                      </label>
                      <input
                        id={`ord-phone-${order.id}`}
                        className="input-control"
                        value={phone}
                        onChange={(e) => setPhone(e.target.value)}
                        required
                        minLength={5}
                        maxLength={40}
                      />
                    </div>
                    <div className="space-y-1">
                      <label htmlFor={`ord-zip-${order.id}`} className="block text-xs font-medium text-[var(--text-2)]">
                        {t('shop.postalCode')}
                      </label>
                      <input
                        id={`ord-zip-${order.id}`}
                        className="input-control mono"
                        value={postalCode}
                        onChange={(e) => setPostalCode(e.target.value)}
                        required
                        minLength={2}
                        maxLength={24}
                      />
                    </div>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div className="space-y-1">
                      <label htmlFor={`ord-addr-${order.id}`} className="block text-xs font-medium text-[var(--text-2)]">
                        {t('shop.shippingAddress')}
                      </label>
                      <input
                        id={`ord-addr-${order.id}`}
                        className="input-control"
                        value={address}
                        onChange={(e) => setAddress(e.target.value)}
                        required
                        minLength={4}
                        maxLength={240}
                      />
                    </div>
                    <div className="space-y-1">
                      <label htmlFor={`ord-city-${order.id}`} className="block text-xs font-medium text-[var(--text-2)]">
                        {t('shop.shippingCity')}
                      </label>
                      <input
                        id={`ord-city-${order.id}`}
                        className="input-control"
                        value={city}
                        onChange={(e) => setCity(e.target.value)}
                        required
                        minLength={2}
                        maxLength={100}
                      />
                    </div>
                  </div>
                  <div className="space-y-1">
                    <label htmlFor={`ord-notes-${order.id}`} className="block text-xs font-medium text-[var(--text-2)]">
                      {t('shop.notes')}
                    </label>
                    <textarea
                      id={`ord-notes-${order.id}`}
                      rows={2}
                      className="input-control"
                      value={notes}
                      onChange={(e) => setNotes(e.target.value)}
                      maxLength={500}
                    />
                  </div>
                  <div className="flex flex-wrap gap-2 pt-1">
                    <button type="submit" className="btn-base btn-primary !min-h-[36px] !text-xs" disabled={isBusy}>
                      <Icon name="check" size={14} />
                      {t('shop.saveDelivery')}
                    </button>
                    <button type="button" className="btn-base btn-secondary !min-h-[36px] !text-xs" disabled={isBusy} onClick={() => setEditingId(null)}>
                      {t('common.cancel')}
                    </button>
                  </div>
                </form>
              ) : (
                <div className="rounded-[6px] border border-[var(--border)] bg-[var(--surface-2)] px-3.5 py-2.5 text-xs text-[var(--text-2)] flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <span className="font-semibold text-[var(--text)]">{t('shop.shippingTo')}:</span>{' '}
                    {order.shippingAddress}, {order.shippingCity} ({order.postalCode}) · {order.customerPhone}
                    {order.notes ? ` · ${order.notes}` : ''}
                  </div>
                  <span>{t(`shop.payment.${order.paymentMethod}` as MessageKey)}</span>
                </div>
              )}

              {order.status === 'confirmed' && (
                <p className="text-xs text-[var(--text-3)]">{t('shop.confirmedLockedHint')}</p>
              )}
              {order.status === 'shipped' && (
                <p className="text-xs text-[var(--text-3)]">{t('shop.shippedLockedHint')}</p>
              )}

              <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-[var(--border)]">
                {order.status === 'pending' && !isEditing && (
                  <button
                    type="button"
                    className="btn-base btn-secondary !min-h-[36px] !text-xs"
                    disabled={isBusy}
                    onClick={() => beginEdit(order)}
                  >
                    <Icon name="pencil" size={14} />
                    <span>{t('shop.editDelivery')}</span>
                  </button>
                )}

                {(order.status === 'pending' || order.status === 'confirmed') && (
                  isConfirmCancel ? (
                    <>
                      <button
                        type="button"
                        className="btn-base btn-danger !min-h-[36px] !text-xs"
                        disabled={isBusy}
                        onClick={() => void cancelOrder(order.id)}
                      >
                        <Icon name="close" size={14} />
                        <span>{t('shop.cancelOrderConfirm')}</span>
                      </button>
                      <button
                        type="button"
                        className="btn-base btn-secondary !min-h-[36px] !text-xs"
                        disabled={isBusy}
                        onClick={() => setConfirmCancelId(null)}
                      >
                        {t('shop.keepOrder')}
                      </button>
                    </>
                  ) : (
                    <button
                      type="button"
                      className="btn-base btn-danger !min-h-[36px] !text-xs"
                      disabled={isBusy}
                      onClick={() => {
                        setEditingId(null);
                        setConfirmCancelId(order.id);
                      }}
                    >
                      <Icon name="close" size={14} />
                      <span>{t('shop.cancelOrder')}</span>
                    </button>
                  )
                )}

                {(order.status === 'shipped' || order.status === 'cancelled') && onReorder && (
                  <button
                    type="button"
                    className="btn-base btn-secondary !min-h-[36px] !text-xs"
                    onClick={() => onReorder(order.items)}
                  >
                    <Icon name="bag" size={14} />
                    <span>{t('shop.orderAgain')}</span>
                  </button>
                )}
              </div>
            </div>
          </Card>
        );
      })}
    </div>
  );
}
