import { useState, type FormEvent } from 'react';
import { login } from '../api';
import { usePreferences } from '../app/preferences';
import { Banner, Icon } from '../components/ui';

export function AuthGate({ onAuthenticated }: { onAuthenticated(): void }) {
  const { t } = usePreferences();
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
      </form>
    </div>
  );
}
