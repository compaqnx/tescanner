import { useEffect, useMemo, useState } from 'react';
import type { MessageKey } from '../../shared/i18n';
import type { ProfileId } from '../../shared/profiles';
import { AccountPage } from '../account/AccountPage';
import { getSession, logout, signOutAccount, type AccountUser, type SessionInfo } from '../api';
import { Header } from '../components/Header';
import { Banner, Icon } from '../components/ui';
import type { Transport } from '../obd/transport/types';
import { AuthGate } from '../panels/AuthGate';
import { ConnectPanel } from '../panels/ConnectPanel';
import { detectCompat, PreparePanel } from '../panels/PreparePanel';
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

/** The two pages this app has. No router: one is the scanner, one the account. */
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
  const { t, locale } = usePreferences();
  const [session, setSession] = useState<SessionInfo | null>(null);
  const [path, go] = usePath();
  const [step, setStep] = useState<Step>('prepare');
  const [profile, setProfile] = useState<ProfileId | 'auto'>('auto');
  const [capacity, setCapacity] = useState<number | null>(null);
  const compat = useMemo(detectCompat, []);
  const scan = useScan();

  useEffect(() => {
    getSession()
      .then(setSession)
      // Service unreachable: still allow scanning; saving and the PDF will
      // report the error themselves.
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
  }, []);

  useEffect(() => {
    if (step === 'scan' && scan.state?.phase === 'done') setStep('results');
  }, [step, scan.state?.phase]);

  useEffect(() => {
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, [step]);

  const onUser = (user: AccountUser | null) => {
    // The tier changes with the account, so the whole session is read again.
    setSession((current) => (current ? { ...current, user, tier: user ? 'user' : current.code ? 'code' : 'visitor' } : current));
    getSession().then(setSession).catch(() => undefined);
  };

  if (!session) return null;
  const maintenance = session.maintenance ? (
    <Banner kind="warn" icon="alert" title={t('app.maintenance')}>
      {session.maintenance === 'maintenance' ? '' : session.maintenance}
    </Banner>
  ) : null;
  const nav = { path, go, accounts: session.accounts.enabled, signedIn: Boolean(session.user) };

  if (path === '/account') {
    return (
      <div className="app">
        <Header company={session.company} nav={nav} />
        {maintenance}
        <main>
          <AccountPage session={session} onUser={onUser} onNavigate={go} />
        </main>
      </div>
    );
  }

  if (session.authRequired && !session.authenticated) {
    return (
      <div className="app">
        <Header company={session.company} nav={nav} />
        {maintenance}
        <AuthGate
          accounts={session.accounts}
          onAuthenticated={() => getSession().then(setSession).catch(() => setSession({ ...session, authenticated: true }))}
        />
      </div>
    );
  }

  const onConnected = (transport: Transport) => {
    setStep('scan');
    scan.start(transport, { locale, profile, userCapacityKwh: capacity ?? undefined });
  };
  const newScan = () => {
    scan.reset();
    setStep('prepare');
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

  return (
    <div className="app">
      <Header company={session.company} onLogout={signOut} nav={nav} />
      {maintenance}

      {step === 'prepare' && (
        <div className="hero">
          <h1>{t('app.tagline')}</h1>
        </div>
      )}

      <ol className="stepper" aria-label="Progress">
        {STEPS.map((s, i) => {
          const index = STEPS.indexOf(step);
          const state = i < index ? 'done' : i === index ? 'active' : 'todo';
          return (
            <li key={s} data-state={state} aria-current={state === 'active' ? 'step' : undefined}>
              <span className="num">{state === 'done' ? <Icon name="check" size={14} /> : i + 1}</span>
              {t(STEP_KEYS[s])}
            </li>
          );
        })}
      </ol>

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
        {step === 'connect' && <ConnectPanel compat={compat} onConnected={onConnected} onBack={() => setStep('prepare')} />}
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
        {step === 'results' && scan.state && <ResultsPanel report={scan.state.report} onNewScan={newScan} session={session} onNavigate={go} />}
      </main>

      <footer className="footer">
        {t('app.name')} · {t('report.subtitle')}
      </footer>
    </div>
  );
}
