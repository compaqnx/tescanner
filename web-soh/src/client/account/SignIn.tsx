import { useState, type FormEvent, type ReactNode } from 'react';
import type { MessageKey } from '../../shared/i18n';
import {
  ApiError,
  forgotPassword,
  resetPassword,
  signIn,
  signUp,
  startProviderSignIn,
  type AccountUser,
  type Provider,
  type SessionInfo,
} from '../api';
import { usePreferences } from '../app/preferences';
import { Banner, Icon } from '../components/ui';

export type SignInMode = 'signIn' | 'signUp' | 'forgot' | 'reset';

function ProviderMark({ provider }: { provider: Provider }) {
  if (provider === 'apple') {
    return (
      <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true" focusable="false" fill="currentColor">
        <path d="M16.37 12.78c-.03-2.7 2.21-4 2.31-4.06-1.26-1.84-3.22-2.1-3.92-2.13-1.67-.17-3.26.98-4.1.98-.85 0-2.15-.96-3.54-.93-1.82.03-3.5 1.06-4.44 2.69-1.89 3.28-.48 8.13 1.36 10.79.9 1.3 1.97 2.76 3.38 2.71 1.36-.06 1.87-.88 3.51-.88 1.63 0 2.1.88 3.53.85 1.46-.03 2.38-1.33 3.27-2.63 1.03-1.51 1.46-2.97 1.48-3.05-.03-.01-2.84-1.09-2.87-4.34zM13.7 4.57c.74-.9 1.24-2.15 1.1-3.4-1.07.04-2.36.71-3.13 1.61-.69.8-1.29 2.07-1.13 3.29 1.19.09 2.42-.6 3.16-1.5z" />
      </svg>
    );
  }
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <path fill="#4285F4" d="M23.52 12.27c0-.79-.07-1.54-.2-2.27H12v4.51h6.47a5.54 5.54 0 0 1-2.4 3.58v3h3.88c2.27-2.09 3.57-5.17 3.57-8.82z" />
      <path fill="#34A853" d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3c-1.08.72-2.45 1.16-4.05 1.16-3.13 0-5.78-2.11-6.73-4.96H1.28v3.09A11.995 11.995 0 0 0 12 24z" />
      <path fill="#FBBC05" d="M5.27 14.29a7.2 7.2 0 0 1 0-4.58V6.62H1.28a12 12 0 0 0 0 10.76l3.99-3.09z" />
      <path fill="#EA4335" d="M12 4.77c1.76 0 3.35.61 4.6 1.8l3.44-3.44C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.69 1.28 6.62l3.99 3.09C6.22 6.86 8.87 4.77 12 4.77z" />
    </svg>
  );
}

export function messageFor(error: unknown, t: (key: MessageKey, params?: Record<string, string | number>) => string, minLength: number): string {
  if (!(error instanceof ApiError)) return t('results.downloadFailed', { message: (error as Error)?.message ?? '' });
  switch (error.code) {
    case 'email in use':
      return t('account.emailInUse');
    case 'wrong e-mail or password':
      return t('account.wrongCredentials');
    case 'wrong current password':
    case 'wrong password':
      return t('account.wrongPassword');
    case 'too many attempts':
      return t('account.tooMany');
    case 'this link is no longer valid':
      return t('account.linkInvalid');
    case 'invalid details':
      return error.details.field === 'password' ? t('account.minLength', { n: minLength }) : t('auth.invalid');
    default:
      return t('auth.invalid');
  }
}

export function SignIn({
  accounts,
  mode,
  onMode,
  onSignedIn,
  resetToken,
  title,
  oauthNext = '/account',
}: {
  accounts: SessionInfo['accounts'];
  mode: SignInMode;
  onMode(mode: SignInMode): void;
  onSignedIn(user: AccountUser): void;
  resetToken?: string | null;
  title?: ReactNode;
  oauthNext?: string;
}) {
  const { t, locale } = usePreferences();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [name, setName] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<MessageKey | null>(null);
  const [busy, setBusy] = useState(false);

  const minLength = accounts.passwordMinLength;

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      if (mode === 'signIn') {
        onSignedIn((await signIn(email, password)).user);
      } else if (mode === 'signUp') {
        const result = await signUp({ email, password, name: name.trim() || undefined, locale });
        if (!result.verificationSent) setNotice('account.noMail');
        onSignedIn(result.user);
      } else if (mode === 'forgot') {
        await forgotPassword(email, locale);
        setNotice('account.forgotSent');
      } else if (resetToken) {
        onSignedIn((await resetPassword(resetToken, password)).user);
      }
    } catch (problem) {
      setError(messageFor(problem, t, minLength));
    } finally {
      setBusy(false);
    }
  };

  const heading: Record<SignInMode, MessageKey> = {
    signIn: 'account.signIn',
    signUp: 'account.signUp',
    forgot: 'account.forgotTitle',
    reset: 'account.resetTitle',
  };

  return (
    <form className="surface-card w-full p-6 sm:p-8 space-y-5" onSubmit={submit}>
      <div className="flex items-center gap-3">
        <span className="inline-flex h-10 w-10 items-center justify-center rounded-[6px] bg-[var(--accent-soft)] text-[var(--accent)]">
          <Icon name={mode === 'signUp' ? 'plus' : 'lock'} size={20} />
        </span>
        <h1 className="text-xl font-bold text-[var(--text)]">{title ?? t(heading[mode])}</h1>
      </div>

      {mode === 'signIn' && accounts.providers.length > 0 && (
        <div className="space-y-4">
          <div className="space-y-2.5">
            {accounts.providers.map((provider) => (
              <button
                key={provider}
                type="button"
                className="btn-base btn-secondary w-full !min-h-[44px]"
                onClick={() => startProviderSignIn(provider, oauthNext)}
              >
                <ProviderMark provider={provider} />
                {t('account.continueWith', { provider: t(`account.provider.${provider}` as MessageKey) })}
              </button>
            ))}
          </div>
          <div className="flex items-center gap-3 text-xs text-[var(--text-3)]">
            <span className="h-px flex-1 bg-[var(--border)]" />
            <span>{t('account.or')}</span>
            <span className="h-px flex-1 bg-[var(--border)]" />
          </div>
        </div>
      )}

      {mode !== 'reset' && (
        <div className="space-y-1.5">
          <label htmlFor="ac-email" className="block text-sm font-medium text-[var(--text-2)]">
            {t('account.email')}
          </label>
          <input
            id="ac-email"
            className="input-control"
            type="email"
            autoComplete="email"
            inputMode="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            required
            maxLength={180}
            autoFocus
          />
        </div>
      )}

      {mode === 'signUp' && (
        <div className="space-y-1.5">
          <label htmlFor="ac-name" className="block text-sm font-medium text-[var(--text-2)]">
            {t('account.name')}
          </label>
          <input id="ac-name" className="input-control" autoComplete="name" value={name} onChange={(e) => setName(e.target.value)} maxLength={80} />
        </div>
      )}

      {mode !== 'forgot' && (
        <div className="space-y-1.5">
          <label htmlFor="ac-password" className="block text-sm font-medium text-[var(--text-2)]">
            {mode === 'signIn' ? t('account.password') : t('account.passwordNew')}
          </label>
          <input
            id="ac-password"
            className="input-control"
            type="password"
            autoComplete={mode === 'signIn' ? 'current-password' : 'new-password'}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
            minLength={mode === 'signIn' ? undefined : minLength}
            maxLength={200}
            autoFocus={mode === 'reset'}
          />
          {mode !== 'signIn' && <p className="text-xs text-[var(--text-3)]">{t('account.minLength', { n: minLength })}</p>}
        </div>
      )}

      {mode === 'forgot' && <p className="text-sm text-[var(--text-2)]">{t('account.forgotHint')}</p>}

      {error && (
        <Banner kind="bad" icon="alert">
          {error}
        </Banner>
      )}
      {notice && (
        <Banner kind="info" icon="info">
          {t(notice)}
        </Banner>
      )}

      <button type="submit" className="btn-base btn-primary w-full !min-h-[44px]" disabled={busy}>
        {t(mode === 'forgot' ? 'account.send' : heading[mode])}
      </button>

      <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-sm">
        {mode === 'signIn' && (
          <>
            <button type="button" className="text-[var(--accent)] font-medium hover:underline underline-offset-4" onClick={() => onMode('signUp')}>
              {t('account.noAccount')} {t('account.signUp')}
            </button>
            {accounts.canSendMail && (
              <button type="button" className="text-[var(--text-2)] hover:text-[var(--text)] hover:underline underline-offset-4" onClick={() => onMode('forgot')}>
                {t('account.forgot')}
              </button>
            )}
          </>
        )}
        {mode !== 'signIn' && (
          <button type="button" className="text-[var(--accent)] font-medium hover:underline underline-offset-4" onClick={() => onMode('signIn')}>
            {t('account.haveAccount')} {t('account.signIn')}
          </button>
        )}
      </div>
    </form>
  );
}
