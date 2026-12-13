/**
 * Sign in, create an account, or ask for a new password — one card that
 * switches between those modes. Used on the account page and offered on the
 * access-code screen, so there is only one place to get these forms right.
 */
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
import { Banner, Icon, type IconName } from '../components/ui';

export type SignInMode = 'signIn' | 'signUp' | 'forgot' | 'reset';

const PROVIDER_ICON: Record<Provider, IconName> = { google: 'globe', apple: 'bolt' };

/** Turns a server answer into wording the person can act on. */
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
}: {
  accounts: SessionInfo['accounts'];
  mode: SignInMode;
  onMode(mode: SignInMode): void;
  onSignedIn(user: AccountUser): void;
  resetToken?: string | null;
  title?: ReactNode;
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
    <form className="card auth-card stack" onSubmit={submit}>
      <div className="card-title" style={{ marginBottom: 0 }}>
        <Icon name={mode === 'signUp' ? 'plus' : 'lock'} />
        <h2>{title ?? t(heading[mode])}</h2>
      </div>

      {mode === 'signIn' && accounts.providers.length > 0 && (
        <>
          <div className="stack" style={{ gap: 8 }}>
            {accounts.providers.map((provider) => (
              <button key={provider} type="button" className="btn btn-lg" onClick={() => startProviderSignIn(provider)}>
                <Icon name={PROVIDER_ICON[provider]} size={18} />
                {t('account.continueWith', { provider: t(`account.provider.${provider}` as MessageKey) })}
              </button>
            ))}
          </div>
          <div className="divider-text">{t('account.or')}</div>
        </>
      )}

      {mode !== 'reset' && (
        <div className="field">
          <label htmlFor="ac-email">{t('account.email')}</label>
          <input
            id="ac-email"
            className="input"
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
        <div className="field">
          <label htmlFor="ac-name">{t('account.name')}</label>
          <input id="ac-name" className="input" autoComplete="name" value={name} onChange={(e) => setName(e.target.value)} maxLength={80} />
        </div>
      )}

      {mode !== 'forgot' && (
        <div className="field">
          <label htmlFor="ac-password">{mode === 'signIn' ? t('account.password') : t('account.passwordNew')}</label>
          <input
            id="ac-password"
            className="input"
            type="password"
            autoComplete={mode === 'signIn' ? 'current-password' : 'new-password'}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
            minLength={mode === 'signIn' ? undefined : minLength}
            maxLength={200}
            autoFocus={mode === 'reset'}
          />
          {mode !== 'signIn' && <span className="faint">{t('account.minLength', { n: minLength })}</span>}
        </div>
      )}

      {mode === 'forgot' && <p className="faint" style={{ margin: 0 }}>{t('account.forgotHint')}</p>}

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

      <button type="submit" className="btn btn-primary btn-lg" disabled={busy}>
        {t(mode === 'forgot' ? 'account.send' : heading[mode])}
      </button>

      <div className="row" style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
        {mode === 'signIn' && (
          <>
            <button type="button" className="link-btn" onClick={() => onMode('signUp')}>
              {t('account.noAccount')} {t('account.signUp')}
            </button>
            {accounts.canSendMail && (
              <button type="button" className="link-btn" onClick={() => onMode('forgot')}>
                {t('account.forgot')}
              </button>
            )}
          </>
        )}
        {mode !== 'signIn' && (
          <button type="button" className="link-btn" onClick={() => onMode('signIn')}>
            {t('account.haveAccount')} {t('account.signIn')}
          </button>
        )}
      </div>
    </form>
  );
}
