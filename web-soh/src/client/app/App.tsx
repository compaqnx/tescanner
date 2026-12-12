import { useEffect, useMemo, useState } from 'react';
import type { MessageKey } from '../../shared/i18n';
import type { ProfileId } from '../../shared/profiles';
import { getSession, logout, type SessionInfo } from '../api';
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

export function App() {
  const { t, locale } = usePreferences();
  const [session, setSession] = useState<SessionInfo | null>(null);
  const [step, setStep] = useState<Step>('prepare');
  const [profile, setProfile] = useState<ProfileId | 'auto'>('auto');
  const [capacity, setCapacity] = useState<number | null>(null);
  const compat = useMemo(detectCompat, []);
  const scan = useScan();

  useEffect(() => {
    getSession()
      .then(setSession)
      // Service unreachable: still allow scanning; the PDF download will report the error.
      .catch(() => setSession({ authRequired: false, authenticated: true, company: null }));
  }, []);

  useEffect(() => {
    if (step === 'scan' && scan.state?.phase === 'done') setStep('results');
  }, [step, scan.state?.phase]);

  useEffect(() => {
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, [step]);

  if (!session) return null;
  const maintenance = session.maintenance ? (
    <Banner kind="warn" icon="alert" title={t('app.maintenance')}>
      {session.maintenance === 'maintenance' ? '' : session.maintenance}
    </Banner>
  ) : null;
  if (session.authRequired && !session.authenticated) {
    return (
      <div className="app">
        <Header company={session.company} />
        {maintenance}
        <AuthGate onAuthenticated={() => setSession({ ...session, authenticated: true })} />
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
  const signOut = session.authRequired
    ? () => {
        void logout().then(() => setSession({ ...session, authenticated: false }));
      }
    : undefined;

  return (
    <div className="app">
      <Header company={session.company} onLogout={signOut} />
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
        {step === 'results' && scan.state && <ResultsPanel report={scan.state.report} onNewScan={newScan} />}
      </main>

      <footer className="footer">
        {t('app.name')} · {t('report.subtitle')}
      </footer>
    </div>
  );
}
