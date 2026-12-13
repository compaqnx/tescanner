import { useState, type FormEvent } from 'react';
import { SignIn, type SignInMode } from '../account/SignIn';
import { login, type SessionInfo } from '../api';
import { usePreferences } from '../app/preferences';
import { Banner, Icon } from '../components/ui';

export function AuthGate({ onAuthenticated, accounts }: { onAuthenticated(): void; accounts: SessionInfo['accounts'] }) {
  const { t } = usePreferences();
  const [mode, setMode] = useState<SignInMode | null>(null);
  const [code, setCode] = useState('');
  const [error, setError] = useState(false);
  const [busy, setBusy] = useState(false);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError(false);
    const ok = await login(code).catch(() => false);
    setBusy(false);
    if (ok) onAuthenticated();
    else setError(true);
  };

  // With accounts switched on, a personal sign-in sits next to the workshop
  // access code: either one opens the scanner.
  if (mode) {
    return (
      <div className="center-screen">
        <div className="stack" style={{ width: '100%', maxWidth: 440 }}>
          <SignIn accounts={accounts} mode={mode} onMode={setMode} onSignedIn={() => onAuthenticated()} />
          <button type="button" className="link-btn" onClick={() => setMode(null)}>
            {'\u2190 '}
            {t('auth.title')}
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="center-screen">
      <form className="card auth-card stack" onSubmit={submit}>
        <div className="card-title" style={{ marginBottom: 0 }}>
          <Icon name="lock" />
          <h2>{t('auth.title')}</h2>
        </div>
        <p className="muted">{t('auth.subtitle')}</p>
        <input
          className="input"
          type="password"
          autoComplete="one-time-code"
          placeholder={t('auth.placeholder')}
          value={code}
          onChange={(e) => setCode(e.target.value)}
          autoFocus
          required
          maxLength={200}
        />
        {error && (
          <Banner kind="bad" icon="alert">
            {t('auth.invalid')}
          </Banner>
        )}
        <button type="submit" className="btn btn-primary" disabled={busy || !code}>
          {t('auth.submit')}
        </button>
        {accounts.enabled && (
          <>
            <div className="divider-text">{t('account.or')}</div>
            <div className="row" style={{ gap: 8, justifyContent: 'center', flexWrap: 'wrap' }}>
              <button type="button" className="btn" onClick={() => setMode('signIn')}>
                {t('account.signIn')}
              </button>
              <button type="button" className="btn" onClick={() => setMode('signUp')}>
                {t('account.signUp')}
              </button>
            </div>
          </>
        )}
      </form>
    </div>
  );
}
