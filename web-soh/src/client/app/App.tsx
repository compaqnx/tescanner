import { useEffect, useMemo, useState } from 'react';
import type { MessageKey } from '../../shared/i18n';
import type { ProfileId } from '../../shared/profiles';
import { getSession, logout, signOutAccount, type AccountUser, type SessionInfo } from '../api';
import { AccountPage } from '../account/AccountPage';
import { Header } from '../components/Header';
import { Banner, Icon } from '../components/ui';
import { SIMULATED_CARS } from '../obd/simulator/cars';
import { SimulatedElm327 } from '../obd/simulator/simulatedElm';
import type { Transport } from '../obd/transport/types';
import { AuthGate } from '../panels/AuthGate';
import { ConnectPanel } from '../panels/ConnectPanel';
import { PreparePanel, detectCompat } from '../panels/PreparePanel';
import { ResultsPanel } from '../panels/ResultsPanel';
import { ScanPanel } from '../panels/ScanPanel';
import { useScan } from '../session/useScan';
import { usePreferences } from './preferences';

type Step = 'prepare' | 'connect' | 'scan' | 'results';
const STEPS: Step[] = ['prepare', 'connect', 'scan', 'results'];

const STEP_KEYS: Record<Step, MessageKey> = {
  prepare: 'steps.prepare',
  connect: 'steps.connect',
  scan: 'steps.scan',
  results: 'steps.results',
};

function usePath(): [string, (path: string) => void] {
  const [path, setPath] = useState(window.location.pathname);
  useEffect(() => {
    const onPop = () => setPath(window.location.pathname);
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);
  const go = (next: string) => {
    window.history.pushState(null, '', next);
    setPath(next.split('?')[0]!);
    window.scrollTo({ top: 0 });
  };
  return [path, go];
}

export function App() {
  const { t, locale, branding, setBranding } = usePreferences();
  const [session, setSession] = useState<SessionInfo | null>(null);
  const [path, go] = usePath();
  const [step, setStep] = useState<Step>('prepare');
  const [profile, setProfile] = useState<ProfileId | 'auto'>('auto');
  const [capacity, setCapacity] = useState<number | null>(null);
  const compat = useMemo(detectCompat, []);
  const scan = useScan();

  useEffect(() => {
    getSession()
      .then((s) => {
        setSession(s);
        if (s.branding) setBranding(s.branding);
      })
      .catch(() =>
        setSession({
          authRequired: false,
          authenticated: true,
          company: null,
          tier: 'code',
          entitlements: { pdf: true, store: true, history: false, passport: false, detail: true },
          accounts: { enabled: false, providers: [], canSendMail: false, passwordMinLength: 10 },
          user: null,
          code: null,
        }),
      );
  }, [setBranding]);

  useEffect(() => {
    document.title = branding.siteName || t('app.name');
  }, [branding.siteName, t]);

  useEffect(() => {
    if (step === 'scan' && scan.state?.phase === 'done') setStep('results');
  }, [step, scan.state?.phase]);

  useEffect(() => {
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, [step]);

  const onUser = (user: AccountUser | null) => {
    setSession((current) => (current ? { ...current, user, tier: user ? 'user' : current.code ? 'code' : 'visitor' } : current));
    getSession()
      .then((s) => {
        setSession(s);
        if (s.branding) setBranding(s.branding);
      })
      .catch(() => undefined);
  };

  if (!session) {
    return (
      <div className="min-h-screen bg-[var(--bg)]">
        <div className="h-16 border-b border-[var(--border)] bg-[var(--surface)]" />
        <div className="mx-auto max-w-6xl px-4 sm:px-6 py-10 space-y-6 animate-pulse lg:border-x lg:border-[var(--border)] min-h-[calc(100vh-4rem)]">
          <div className="h-12 w-72 rounded-[6px] bg-[var(--surface-2)]" />
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            <div className="lg:col-span-5 h-72 rounded-[8px] bg-[var(--surface)] border border-[var(--border)]" />
            <div className="lg:col-span-7 h-72 rounded-[8px] bg-[var(--surface)] border border-[var(--border)]" />
          </div>
        </div>
      </div>
    );
  }

  const maintenance = session.maintenance ? (
    <div className="mx-auto max-w-6xl px-4 sm:px-6 pt-4">
      <Banner kind="warn" icon="alert" title={t('app.maintenance')}>
        {session.maintenance === 'maintenance' ? '' : session.maintenance}
      </Banner>
    </div>
  ) : null;

  const onConnected = (transport: Transport) => {
    setStep('scan');
    scan.start(transport, { locale, profile, userCapacityKwh: capacity ?? undefined });
  };

  const startDemoScan = () => {
    setProfile('auto');
    setStep('scan');
    scan.start(new SimulatedElm327(SIMULATED_CARS.kona.create()), { locale, profile: 'auto' });
  };

  const nav = {
    path,
    go,
    accounts: session.accounts.enabled,
    signedIn: Boolean(session.user),
    onSelectProfile: (next: ProfileId | 'auto') => {
      setProfile(next);
      setCapacity(null);
      setStep('prepare');
    },
    onStartDemo: path === '/' ? startDemoScan : undefined,
  };

  const signOut = session.user
    ? () => {
        void signOutAccount().then(() => onUser(null));
      }
    : session.authRequired
      ? () => {
          void logout().then(() => setSession({ ...session, authenticated: false }));
        }
      : undefined;

  const siteTitle = branding.siteName || t('app.name');

  if (path === '/account') {
    return (
      <div className="min-h-screen flex flex-col bg-[var(--bg)]">
        <Header company={session.company} onLogout={signOut} nav={nav} />
        {maintenance}
        <main className="flex-1 w-full mx-auto max-w-6xl px-4 sm:px-6 py-8 lg:border-x lg:border-[var(--border)]">
          <AccountPage session={session} onUser={onUser} onNavigate={go} />
        </main>
        <footer className="border-t border-[var(--border)] py-5 px-4 text-center text-xs text-[var(--text-3)]">
          {session.company ? `${session.company} · ` : ''}
          {siteTitle} · {t('report.subtitle')}
        </footer>
      </div>
    );
  }

  if (session.authRequired && !session.authenticated) {
    return (
      <div className="min-h-screen flex flex-col bg-[var(--bg)]">
        <Header company={session.company} nav={nav} />
        {maintenance}
        <main className="flex-1 w-full mx-auto max-w-6xl px-4 sm:px-6 py-10 flex items-center justify-center lg:border-x lg:border-[var(--border)]">
          <AuthGate
            accounts={session.accounts}
            onAuthenticated={() => getSession().then(setSession).catch(() => setSession({ ...session, authenticated: true }))}
          />
        </main>
        <footer className="border-t border-[var(--border)] py-5 px-4 text-center text-xs text-[var(--text-3)]">
          {session.company ? `${session.company} · ` : ''}
          {siteTitle} · {t('report.subtitle')}
        </footer>
      </div>
    );
  }

  const newScan = () => {
    scan.reset();
    setStep('prepare');
  };

  const currentIndex = STEPS.indexOf(step);

  return (
    <div className="min-h-screen flex flex-col bg-[var(--bg)]">
      <Header company={session.company} onLogout={signOut} nav={nav} />
      {maintenance}

      <div className="flex-1 w-full mx-auto max-w-6xl lg:border-x lg:border-[var(--border)]">
        {step === 'prepare' && (
          <section className="px-4 sm:px-8 pt-10 pb-8 sm:pt-14 sm:pb-10 border-b border-[var(--border)]">
            <div className="max-w-3xl space-y-5">
              <h1 className="text-4xl sm:text-5xl lg:text-[3.35rem] font-bold text-[var(--text)] leading-[1.04] tracking-[-0.035em]">
                {t('app.tagline')}
              </h1>
              <p className="text-base sm:text-lg text-[var(--text-2)] max-w-2xl leading-relaxed">
                {t('report.subtitle')}
              </p>
              <div className="flex flex-wrap items-center gap-3 pt-1">
                <button type="button" className="btn-base btn-ink" onClick={() => setStep('connect')}>
                  <span>{t('hero.startScan')}</span>
                  <Icon name="arrowRight" size={15} />
                </button>
                <button type="button" className="btn-base btn-secondary" onClick={startDemoScan}>
                  <span>{t('hero.tryDemo')}</span>
                  <Icon name="arrowRight" size={15} />
                </button>
              </div>
            </div>
          </section>
        )}

        <div className="px-4 sm:px-8 py-6 sm:py-8 space-y-6">
          {/* Responsive Stepper */}
          <nav aria-label="Progress">
            <ol className="grid grid-cols-4 gap-2 sm:gap-3 rounded-[8px] border border-[var(--border)] bg-[var(--surface-2)] p-1.5 sm:p-2">
              {STEPS.map((s, i) => {
                const state = i < currentIndex ? 'done' : i === currentIndex ? 'active' : 'todo';
                return (
                  <li
                    key={s}
                    data-state={state}
                    aria-current={state === 'active' ? 'step' : undefined}
                    className={`flex items-center justify-center sm:justify-start gap-2 rounded-[6px] px-2 py-2 sm:px-3 text-xs sm:text-sm font-semibold transition-colors ${
                      state === 'active'
                        ? 'bg-[var(--surface)] text-[var(--text)] border border-[var(--border)] shadow-xs'
                        : state === 'done'
                          ? 'text-[var(--good)]'
                          : 'text-[var(--text-3)]'
                    }`}
                  >
                    <span
                      className={`inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-[5px] text-xs mono ${
                        state === 'active'
                          ? 'bg-[var(--accent)] text-[var(--accent-fg)]'
                          : state === 'done'
                            ? 'bg-[var(--good-soft)] text-[var(--good)]'
                            : 'bg-[var(--surface)] text-[var(--text-3)] border border-[var(--border)]'
                      }`}
                    >
                      {state === 'done' ? <Icon name="check" size={13} /> : i + 1}
                    </span>
                    <span className="truncate hidden xs:inline sm:inline">{t(STEP_KEYS[s])}</span>
                  </li>
                );
              })}
            </ol>
          </nav>

          <main>
            {step === 'prepare' && (
              <PreparePanel
                compat={compat}
                profile={profile}
                onProfile={setProfile}
                capacity={capacity}
                onCapacity={setCapacity}
                onContinue={() => setStep('connect')}
              />
            )}
            {step === 'connect' && (
              <ConnectPanel compat={compat} onConnected={onConnected} onBack={() => setStep('prepare')} />
            )}
            {step === 'scan' && scan.state && (
              <ScanPanel
                state={scan.state}
                focusLost={scan.focusLost}
                onStop={scan.stop}
                onRetry={() => {
                  scan.reset();
                  setStep('connect');
                }}
                onBack={() => {
                  scan.reset();
                  setStep('prepare');
                }}
              />
            )}
            {step === 'results' && scan.state && (
              <ResultsPanel report={scan.state.report} onNewScan={newScan} session={session} onNavigate={go} />
            )}
          </main>
        </div>
      </div>

      <footer className="border-t border-[var(--border)] py-5 px-4 text-center text-xs text-[var(--text-3)]">
        {session.company ? `${session.company} · ` : ''}
        {siteTitle} · {t('report.subtitle')}
      </footer>
    </div>
  );
}
