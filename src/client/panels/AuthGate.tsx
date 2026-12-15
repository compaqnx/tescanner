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

  if (mode) {
    return (
      <div className="w-full max-w-md space-y-4">
        <SignIn accounts={accounts} mode={mode} onMode={setMode} onSignedIn={() => onAuthenticated()} />
        <button
          type="button"
          className="text-sm font-medium text-[var(--accent)] hover:underline underline-offset-4"
          onClick={() => setMode(null)}
        >
          ← {t('auth.title')}
        </button>
      </div>
    );
  }

  return (
    <form className="surface-card w-full max-w-md p-6 sm:p-8 space-y-5" onSubmit={submit}>
      <div className="flex items-center gap-3">
        <span className="inline-flex h-10 w-10 items-center justify-center rounded-[6px] bg-[var(--accent-soft)] text-[var(--accent)]">
          <Icon name="lock" size={20} />
        </span>
        <div>
          <h1 className="text-lg font-bold text-[var(--text)]">{t('auth.title')}</h1>
          <p className="text-sm text-[var(--text-2)]">{t('auth.subtitle')}</p>
        </div>
      </div>

      <div className="space-y-2">
        <input
          className="input-control mono"
          type="password"
          autoComplete="one-time-code"
          placeholder={t('auth.placeholder')}
          aria-label={t('auth.placeholder')}
          value={code}
          onChange={(e) => setCode(e.target.value)}
          autoFocus
          required
          maxLength={200}
        />
      </div>

      {error && (
        <Banner kind="bad" icon="alert">
          {t('auth.invalid')}
        </Banner>
      )}

      <button type="submit" className="btn-base btn-primary w-full" disabled={busy || !code}>
        <Icon name="key" size={16} />
        {t('auth.submit')}
      </button>

      {accounts.enabled && (
        <div className="space-y-4 pt-1">
          <div className="flex items-center gap-3 text-xs text-[var(--text-3)]">
            <span className="h-px flex-1 bg-[var(--border)]" />
            <span>{t('account.or')}</span>
            <span className="h-px flex-1 bg-[var(--border)]" />
          </div>
          <div className="grid grid-cols-2 gap-2.5">
            <button type="button" className="btn-base btn-secondary" onClick={() => setMode('signIn')}>
              {t('account.signIn')}
            </button>
            <button type="button" className="btn-base btn-secondary" onClick={() => setMode('signUp')}>
              {t('account.signUp')}
            </button>
          </div>
        </div>
      )}
    </form>
  );
}
