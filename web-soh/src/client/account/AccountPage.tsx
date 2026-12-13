import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { ApiError } from '../api';
import { formatDateTime, formatNumber, type MessageKey } from '../../shared/i18n';
import {
  changePassword,
  closeAccount,
  createPassport,
  deleteMyReport,
  deletePassport,
  myCars,
  myPassports,
  myReportPdfUrl,
  myReports,
  resendVerification,
  signOutAccount,
  signOutEverywhere,
  updatePassport,
  updateProfile,
  verifyEmail,
  type AccountUser,
  type CarRow,
  type Passport,
  type ReportRow,
  type SessionInfo,
} from '../api';
import { usePreferences } from '../app/preferences';
import { PassportLink } from '../components/PassportLink';
import { CarHistory } from './CarHistory';
import { Banner, Card, Icon, StatusText } from '../components/ui';
import { messageFor, SignIn, type SignInMode } from './SignIn';

type Tab = 'cars' | 'passports' | 'settings';

const carName = (car: { make: string | null; model: string | null; year: number | null }, fallback: string): string =>
  [car.make, car.model, car.year].filter(Boolean).join(' ') || fallback;

export function AccountPage({
  session,
  onUser,
  onNavigate,
}: {
  session: SessionInfo;
  onUser(user: AccountUser | null): void;
  onNavigate(path: string): void;
}) {
  const { t, locale } = usePreferences();
  const params = new URLSearchParams(window.location.search);
  const resetToken = params.get('reset');
  const [mode, setMode] = useState<SignInMode>(resetToken ? 'reset' : 'signIn');
  const [tab, setTab] = useState<Tab>(() => {
    const wanted = params.get('tab');
    return wanted === 'passports' || wanted === 'settings' ? wanted : 'cars';
  });
  const [cars, setCars] = useState<CarRow[]>([]);
  const [reports, setReports] = useState<ReportRow[]>([]);
  const [passports, setPassports] = useState<Passport[]>([]);
  const [notice, setNotice] = useState<MessageKey | null>(null);
  const [error, setError] = useState<string | null>(null);
  const user = session.user;

  const reload = useCallback(async () => {
    const [carList, reportList, passportList] = await Promise.all([myCars(), myReports(), myPassports()]);
    setCars(carList.items);
    setReports(reportList.items);
    setPassports(passportList.items);
  }, []);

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

  const tabs: Array<{ id: Tab; key: MessageKey; icon: 'car' | 'copy' | 'gear' }> = [
    { id: 'cars', key: 'account.cars', icon: 'car' },
    { id: 'passports', key: 'passport.shared', icon: 'copy' },
    { id: 'settings', key: 'account.settings', icon: 'gear' },
  ];

  return (
    <div className="space-y-6">
      <section className="surface-card p-5 sm:p-6 flex flex-wrap items-center justify-between gap-4">
        <div className="min-w-0 space-y-1">
          <h1 className="text-xl sm:text-2xl font-bold text-[var(--text)] truncate">{user.name || user.email}</h1>
          <div className="flex flex-wrap items-center gap-2 text-xs text-[var(--text-2)]">
            {user.name && <span className="truncate">{user.email}</span>}
            {user.name && <span aria-hidden="true">·</span>}
            <StatusText tone={user.emailVerified ? 'good' : 'watch'}>
              {t(user.emailVerified ? 'account.verified' : 'account.unverified')}
            </StatusText>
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
            {t(item.key)}
          </button>
        ))}
      </div>

      {tab === 'cars' && (
        <CarsTab
          cars={cars}
          reports={reports}
          passports={passports}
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
          onDelete={async (id) => {
            await deleteMyReport(id);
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

      {tab === 'settings' && (
        <SettingsTab
          user={user}
          session={session}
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
  reports,
  passports,
  onManage,
  onShare,
  onDelete,
}: {
  cars: CarRow[];
  reports: ReportRow[];
  passports: Passport[];
  onManage(): void;
  onShare(input: { reportId: string; label?: string | null; showVin: boolean; showCells: boolean; expiresInDays: number | null }): Promise<boolean>;
  onDelete(id: string): Promise<void>;
}) {
  const { t, locale } = usePreferences();
  const [sharing, setSharing] = useState<CarRow | null>(null);
  const [history, setHistory] = useState<CarRow | null>(null);

  if (reports.length === 0) {
    return (
      <Card title={t('account.history')} icon="list">
        <p className="text-sm text-[var(--text-2)]">{t('account.noScans')}</p>
      </Card>
    );
  }

  return (
    <div className="space-y-6">
      <Card title={t('account.cars')} icon="car">
        <div className="divide-y divide-[var(--border)]">
          {cars.map((car) => {
            const carSeries = car.vin
              ? reports
                  .filter((r) => r.vin === car.vin && r.soh !== null)
                  .slice()
                  .reverse()
                  .map((r) => r.soh as number)
              : [];
            return (
              <div key={`${car.vin ?? ''}-${car.lastAt}`} className="flex flex-wrap items-center justify-between gap-4 py-4 first:pt-0 last:pb-0">
                <div className="min-w-0 space-y-1">
                  <div className="font-semibold text-[var(--text)]">{carName(car, t('results.vehicle'))}</div>
                  <div className="text-xs text-[var(--text-2)] flex flex-wrap items-center gap-x-2 gap-y-0.5">
                    {car.vin && <span className="mono">{car.vin}</span>}
                    {car.vin && <span aria-hidden="true">·</span>}
                    <span>{t('account.scans', { n: car.scans })}</span>
                    <span aria-hidden="true">·</span>
                    <span>{t('account.lastScan', { date: formatDateTime(locale, new Date(car.lastAt).toISOString()) })}</span>
                  </div>
                </div>

                <div className="flex items-center gap-4">
                  {carSeries.length >= 2 && (
                    <div className="hidden sm:flex items-center gap-2" title={t('account.sohTrend')}>
                      <SohSparkline values={carSeries} />
                    </div>
                  )}
                  {car.soh !== null && (
                    <span className="text-lg font-bold mono text-[var(--accent)]">{formatNumber(locale, car.soh, 1)}%</span>
                  )}
                  {car.scans >= 2 && (
                    <button
                      type="button"
                      className="btn-base btn-secondary !min-h-[36px] !px-3 text-xs"
                      aria-pressed={history?.latestReportId === car.latestReportId}
                      onClick={() => setHistory(history?.latestReportId === car.latestReportId ? null : car)}
                    >
                      <Icon name="chart" size={14} />
                      {t('history.button')}
                    </button>
                  )}
                  {liveLinkFor(car, passports) ? (
                    <button type="button" className="btn-base btn-secondary !min-h-[36px] !px-3 text-xs text-[var(--good)]" onClick={onManage}>
                      <Icon name="check" size={14} />
                      {t('passport.manage')}
                    </button>
                  ) : (
                    <button type="button" className="btn-base btn-secondary !min-h-[36px] !px-3 text-xs" onClick={() => setSharing(car)}>
                      <Icon name="external" size={14} />
                      {t('passport.create')}
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </Card>

      {history && (
        <CarHistory
          key={history.latestReportId}
          reportId={history.latestReportId}
          carName={carName(history, t('results.vehicle'))}
          onClose={() => setHistory(null)}
        />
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

      <Card title={t('account.history')} icon="list">
        <div className="divide-y divide-[var(--border)]">
          {reports.map((report) => (
            <div key={report.id} className="flex flex-wrap items-center justify-between gap-3 py-3.5 first:pt-0 last:pb-0">
              <div className="min-w-0">
                <div className="font-semibold text-sm text-[var(--text)]">{carName(report, t('results.vehicle'))}</div>
                <div className="text-xs text-[var(--text-3)] mt-0.5">
                  {formatDateTime(locale, new Date(report.scannedAt).toISOString())}
                  {report.vin ? ` · ${report.vin}` : ''}
                </div>
              </div>

              <div className="flex items-center gap-2.5">
                {report.soh !== null && <span className="text-sm font-bold mono text-[var(--text)]">{formatNumber(locale, report.soh, 1)}%</span>}
                {report.stored && (
                  <a className="btn-base btn-secondary !min-h-[34px] !px-3 text-xs" href={myReportPdfUrl(report.id)} download>
                    <Icon name="download" size={14} />
                    {t('account.downloadPdf')}
                  </a>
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
  onUser,
  onError,
  onNotice,
  onNavigate,
  locale,
}: {
  user: AccountUser;
  session: SessionInfo;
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
