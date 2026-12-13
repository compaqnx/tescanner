/**
 * The account area: the cars someone has scanned, their saved scans, the
 * passports they share, and the settings for the account itself. Everything
 * here needs an account; signed out, the same page offers the sign-in card.
 */
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { formatDateTime, type MessageKey } from '../../shared/i18n';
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
import { Banner, Card, Icon } from '../components/ui';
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
  const [tab, setTab] = useState<Tab>('cars');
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

  // Links from an e-mail arrive as /account?verify=… or ?reset=…; a failed
  // Google / Apple sign-in comes back as ?error=…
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
      <div className="center-screen">
        <div className="stack" style={{ width: '100%', maxWidth: 440 }}>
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
          <button type="button" className="link-btn" onClick={() => onNavigate('/')}>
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
    <div className="stack">
      <section className="card account-head">
        <div>
          <h2 style={{ margin: 0 }}>{user.name || user.email}</h2>
          <p className="faint" style={{ margin: '4px 0 0' }}>
            {user.name ? `${user.email} · ` : ''}
            <span className={user.emailVerified ? 'state-good' : 'state-watch'}>
              {t(user.emailVerified ? 'account.verified' : 'account.unverified')}
            </span>
          </p>
        </div>
        <div className="row" style={{ gap: 8 }}>
          <button type="button" className="btn" onClick={() => onNavigate('/')}>
            <Icon name="bolt" size={16} /> {t('account.scanNow')}
          </button>
          <button
            type="button"
            className="btn"
            onClick={() => {
              void signOutAccount().then(() => onUser(null));
            }}
          >
            <Icon name="logout" size={16} /> {t('account.signOut')}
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
            className="link-btn"
            onClick={() => {
              void resendVerification().then((r) => setNotice(r.sent ? 'account.verifySent' : 'account.noMail'));
            }}
          >
            {t('account.verifyResend')}
          </button>
        </Banner>
      )}

      <div className="tabs" role="tablist">
        {tabs.map((item) => (
          <button key={item.id} type="button" role="tab" aria-selected={tab === item.id} onClick={() => setTab(item.id)}>
            <Icon name={item.icon} size={16} /> {t(item.key)}
          </button>
        ))}
      </div>

      {tab === 'cars' && (
        <CarsTab
          cars={cars}
          reports={reports}
          onShare={async (input) => {
            await createPassport(input);
            await reload();
            setTab('passports');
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

function CarsTab({
  cars,
  reports,
  onShare,
  onDelete,
}: {
  cars: CarRow[];
  reports: ReportRow[];
  onShare(input: { vin?: string | null; reportId?: string | null; label?: string | null; showVin: boolean; showCells: boolean; expiresInDays: number | null }): Promise<void>;
  onDelete(id: string): Promise<void>;
}) {
  const { t, locale } = usePreferences();
  const [sharing, setSharing] = useState<CarRow | null>(null);

  if (reports.length === 0) {
    return (
      <Card title={t('account.history')} icon="list">
        <p className="muted" style={{ margin: 0 }}>
          {t('account.noScans')}
        </p>
      </Card>
    );
  }

  return (
    <div className="stack">
      <Card title={t('account.cars')} icon="car">
        <div className="stack">
          {cars.map((car) => (
            <div key={`${car.vin ?? ''}-${car.lastAt}`} className="list-row">
              <div>
                <strong>{carName(car, t('results.vehicle'))}</strong>
                <div className="faint">
                  {car.vin ? <span className="mono">{car.vin}</span> : null}
                  {car.vin ? ' · ' : ''}
                  {t('account.scans', { n: car.scans })} · {t('account.lastScan', { date: formatDateTime(locale, new Date(car.lastAt).toISOString()) })}
                </div>
              </div>
              <div className="row" style={{ gap: 8, alignItems: 'center' }}>
                {car.soh !== null && <span className="badge state-info">{car.soh.toFixed(1)}%</span>}
                <button type="button" className="btn" onClick={() => setSharing(car)}>
                  <Icon name="copy" size={16} /> {t('passport.create')}
                </button>
              </div>
            </div>
          ))}
        </div>
      </Card>

      {sharing && (
        <ShareForm
          car={sharing}
          onCancel={() => setSharing(null)}
          onShare={async (input) => {
            await onShare(input);
            setSharing(null);
          }}
        />
      )}

      <Card title={t('account.history')} icon="list">
        <div className="stack">
          {reports.map((report) => (
            <div key={report.id} className="list-row">
              <div>
                <strong>{carName(report, t('results.vehicle'))}</strong>
                <div className="faint">{formatDateTime(locale, new Date(report.scannedAt).toISOString())}</div>
              </div>
              <div className="row" style={{ gap: 8, alignItems: 'center' }}>
                {report.soh !== null && <span className="badge state-info">{report.soh.toFixed(1)}%</span>}
                {report.stored && (
                  <a className="btn" href={myReportPdfUrl(report.id)} download>
                    <Icon name="download" size={16} /> {t('account.downloadPdf')}
                  </a>
                )}
                <button
                  type="button"
                  className="btn btn-icon"
                  title={t('account.deleteScan')}
                  aria-label={t('account.deleteScan')}
                  onClick={() => {
                    if (window.confirm(t('account.deleteScanConfirm'))) void onDelete(report.id);
                  }}
                >
                  <Icon name="trash" size={16} />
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
  onShare(input: { vin?: string | null; label?: string | null; showVin: boolean; showCells: boolean; expiresInDays: number | null }): Promise<void>;
  onCancel(): void;
}) {
  const { t } = usePreferences();
  const [label, setLabel] = useState(carName(car, ''));
  const [showVin, setShowVin] = useState(true);
  const [showCells, setShowCells] = useState(true);
  const [days, setDays] = useState<string>('');
  const [busy, setBusy] = useState(false);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    await onShare({ vin: car.vin, label: label.trim() || null, showVin, showCells, expiresInDays: days ? Number(days) : null }).finally(() => setBusy(false));
  };

  return (
    <Card title={t('passport.createFor', { car: carName(car, t('results.vehicle')) })} icon="copy">
      <form className="stack" onSubmit={submit}>
        <div className="field">
          <label htmlFor="pp-label">{t('passport.label')}</label>
          <input id="pp-label" className="input" value={label} onChange={(e) => setLabel(e.target.value)} maxLength={80} />
          <span className="faint">{t('passport.labelHint')}</span>
        </div>
        <label className="check">
          <input type="checkbox" checked={showVin} onChange={(e) => setShowVin(e.target.checked)} />
          <span>
            {t('passport.showVin')}
            <span className="faint"> — {t('passport.showVinHint')}</span>
          </span>
        </label>
        <label className="check">
          <input type="checkbox" checked={showCells} onChange={(e) => setShowCells(e.target.checked)} />
          <span>{t('passport.showCells')}</span>
        </label>
        <div className="field">
          <label htmlFor="pp-days">{t('passport.expires')}</label>
          <select id="pp-days" className="select" value={days} onChange={(e) => setDays(e.target.value)}>
            <option value="">{t('passport.expires.never')}</option>
            {[7, 30, 90, 365].map((n) => (
              <option key={n} value={n}>
                {t('passport.expires.days', { n })}
              </option>
            ))}
          </select>
        </div>
        <div className="row" style={{ gap: 8 }}>
          <button type="submit" className="btn btn-primary" disabled={busy}>
            <Icon name="check" size={16} /> {t('passport.create')}
          </button>
          <button type="button" className="btn" onClick={onCancel}>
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
  const [copied, setCopied] = useState<number | null>(null);

  if (passports.length === 0) {
    return (
      <Card title={t('passport.shared')} icon="copy">
        <p className="muted" style={{ margin: 0 }}>
          {t('passport.none')}
        </p>
      </Card>
    );
  }

  return (
    <div className="stack">
      {passports.map((passport) => {
        const expired = passport.expiresAt !== null && passport.expiresAt <= Date.now();
        return (
          <Card key={passport.id} title={passport.label || passport.vin || passport.slug} icon="copy">
            <div className="stack">
              <div className="row" style={{ gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                <span className={`badge ${passport.live ? 'state-good' : 'state-bad'}`}>
                  {passport.live ? t('passport.live') : expired ? t('passport.expired') : t('passport.off')}
                </span>
                <span className="faint">{t('passport.scans', { n: passport.reportCount })}</span>
                <span className="faint">
                  {passport.views > 0
                    ? `${t('passport.views', { n: passport.views })}${passport.lastViewedAt ? ` · ${formatDateTime(locale, new Date(passport.lastViewedAt).toISOString())}` : ''}`
                    : t('passport.neverViewed')}
                </span>
              </div>

              <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
                <input className="input mono" readOnly value={passport.url} onFocus={(e) => e.currentTarget.select()} style={{ flex: '1 1 240px' }} />
                <button
                  type="button"
                  className="btn"
                  onClick={() => {
                    void navigator.clipboard?.writeText(passport.url).then(() => {
                      setCopied(passport.id);
                      window.setTimeout(() => setCopied(null), 2000);
                    });
                  }}
                >
                  <Icon name="copy" size={16} /> {copied === passport.id ? t('passport.copied') : t('passport.copy')}
                </button>
                <a className="btn" href={passport.url} target="_blank" rel="noreferrer">
                  <Icon name="external" size={16} /> {t('passport.open')}
                </a>
              </div>

              <label className="check">
                <input type="checkbox" checked={passport.showVin} onChange={(e) => void onChange(passport.id, { showVin: e.target.checked })} />
                <span>{t('passport.showVin')}</span>
              </label>
              <label className="check">
                <input type="checkbox" checked={passport.showCells} onChange={(e) => void onChange(passport.id, { showCells: e.target.checked })} />
                <span>{t('passport.showCells')}</span>
              </label>

              <div className="row" style={{ gap: 8 }}>
                <button type="button" className="btn" onClick={() => void onChange(passport.id, { revoked: passport.revokedAt === null })}>
                  <Icon name={passport.revokedAt === null ? 'lock' : 'eye'} size={16} />
                  {passport.revokedAt === null ? t('passport.revoke') : t('passport.enable')}
                </button>
                <button
                  type="button"
                  className="btn btn-danger"
                  onClick={() => {
                    if (window.confirm(t('passport.deleteConfirm'))) void onDelete(passport.id);
                  }}
                >
                  <Icon name="trash" size={16} /> {t('passport.delete')}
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
    <div className="stack">
      <Card title={t('account.settings')} icon="gear">
        <form
          className="stack"
          onSubmit={(event) => {
            event.preventDefault();
            void guard(async () => {
              const result = await updateProfile({ name: name.trim() || null, locale });
              onUser(result.user);
              onNotice('account.saved');
            });
          }}
        >
          <div className="field">
            <label htmlFor="set-name">{t('account.name')}</label>
            <input id="set-name" className="input" value={name} onChange={(e) => setName(e.target.value)} maxLength={80} />
          </div>
          <div className="row">
            <button type="submit" className="btn btn-primary">
              <Icon name="check" size={16} /> {t('account.saved').replace('.', '')}
            </button>
          </div>
        </form>
      </Card>

      <Card title={t('account.security')} icon="lock">
        <form
          className="stack"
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
            <p className="faint" style={{ margin: 0 }}>
              {t('account.setPasswordHint', { providers: user.providers.map((p) => t(`account.provider.${p}` as MessageKey)).join(', ') })}
            </p>
          )}
          {user.hasPassword && (
            <div className="field">
              <label htmlFor="set-current">{t('account.passwordCurrent')}</label>
              <input id="set-current" className="input" type="password" autoComplete="current-password" value={current} onChange={(e) => setCurrent(e.target.value)} required />
            </div>
          )}
          <div className="field">
            <label htmlFor="set-next">{t('account.passwordNew')}</label>
            <input
              id="set-next"
              className="input"
              type="password"
              autoComplete="new-password"
              value={next}
              onChange={(e) => setNext(e.target.value)}
              minLength={minLength}
              required
            />
            <span className="faint">{t('account.minLength', { n: minLength })}</span>
          </div>
          <div className="row">
            <button type="submit" className="btn btn-primary">
              {t(user.hasPassword ? 'account.changePassword' : 'account.setPassword')}
            </button>
          </div>
        </form>

        <hr className="rule" />
        <p className="faint" style={{ marginTop: 0 }}>
          {t('account.signOutAllHint')}
        </p>
        <button
          type="button"
          className="btn"
          onClick={() => {
            void signOutEverywhere().then(() => onUser(null));
          }}
        >
          <Icon name="logout" size={16} /> {t('account.signOutAll')}
        </button>
      </Card>

      <Card title={t('account.delete')} icon="trash">
        <p className="faint" style={{ marginTop: 0 }}>
          {t('account.deleteHint')}
        </p>
        <form
          className="stack"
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
            <div className="field">
              <label htmlFor="del-password">{t('account.password')}</label>
              <input id="del-password" className="input" type="password" autoComplete="current-password" value={confirmPassword} onChange={(e) => setConfirmPassword(e.target.value)} required />
            </div>
          )}
          <div className="row">
            <button type="submit" className="btn btn-danger">
              <Icon name="trash" size={16} /> {t('account.delete')}
            </button>
          </div>
        </form>
      </Card>
    </div>
  );
}
