import { useCallback, useEffect, useState, type FormEvent } from 'react';
import type { Locale } from '../shared/report';
import { usePreferences, type ThemePreference } from '../client/app/preferences';
import { Banner, Icon, type IconName } from '../client/components/ui';
import { adminApi, ApiError, SESSION_LOST } from './api';
import { useAdminT, type AdminKey } from './i18n';
import { CodesPage } from './pages/CodesPage';
import { DashboardPage } from './pages/DashboardPage';
import { LogsPage } from './pages/LogsPage';
import { ReportsPage } from './pages/ReportsPage';
import { SettingsPage } from './pages/SettingsPage';
import { UsersPage } from './pages/UsersPage';

type Page = 'dashboard' | 'codes' | 'users' | 'reports' | 'logs' | 'settings';
const PAGES: Array<{ id: Page; key: AdminKey; icon: IconName }> = [
  { id: 'dashboard', key: 'nav.dashboard', icon: 'chart' },
  { id: 'codes', key: 'nav.codes', icon: 'key' },
  { id: 'users', key: 'nav.users', icon: 'car' },
  { id: 'reports', key: 'nav.reports', icon: 'battery' },
  { id: 'logs', key: 'nav.logs', icon: 'list' },
  { id: 'settings', key: 'nav.settings', icon: 'gear' },
];

const pageFromHash = (): Page => {
  const id = window.location.hash.replace(/^#\/?/, '') as Page;
  return PAGES.some((p) => p.id === id) ? id : 'dashboard';
};

export function AdminApp() {
  const t = useAdminT();
  const [state, setState] = useState<{ configured: boolean; authenticated: boolean } | null>(null);
  const [page, setPage] = useState<Page>(pageFromHash);

  const check = useCallback(() => {
    adminApi
      .session()
      .then(setState)
      .catch(() => setState({ configured: true, authenticated: false }));
  }, []);

  useEffect(() => {
    document.title = `${t('title')} · TeScanner EV Health`;
  }, [t]);
  useEffect(check, [check]);
  useEffect(() => {
    const onHash = () => setPage(pageFromHash());
    const onLost = () => setState((s) => (s ? { ...s, authenticated: false } : s));
    window.addEventListener('hashchange', onHash);
    window.addEventListener(SESSION_LOST, onLost);
    return () => {
      window.removeEventListener('hashchange', onHash);
      window.removeEventListener(SESSION_LOST, onLost);
    };
  }, []);

  if (!state) return null;
  if (!state.authenticated) {
    return (
      <div className="app">
        <AdminHeader />
        <Login configured={state.configured} onDone={check} />
      </div>
    );
  }

  return (
    <div className="app admin">
      <AdminHeader
        onLogout={() => {
          void adminApi.logout().finally(check);
        }}
      />
      <nav className="admin-nav" aria-label={t('title')}>
        {PAGES.map((p) => (
          <a key={p.id} href={`#/${p.id}`} aria-current={page === p.id ? 'page' : undefined}>
            <Icon name={p.icon} size={16} />
            {t(p.key)}
          </a>
        ))}
        <span className="spacer" />
        <a href="/" target="_blank" rel="noopener">
          <Icon name="external" size={16} />
          {t('nav.openApp')}
        </a>
      </nav>
      <main>
        {page === 'dashboard' && <DashboardPage />}
        {page === 'codes' && <CodesPage />}
        {page === 'users' && <UsersPage />}
        {page === 'reports' && <ReportsPage />}
        {page === 'logs' && <LogsPage />}
        {page === 'settings' && <SettingsPage />}
      </main>
    </div>
  );
}

const THEMES: Array<{ id: ThemePreference; icon: IconName }> = [
  { id: 'light', icon: 'sun' },
  { id: 'dark', icon: 'moon' },
  { id: 'system', icon: 'monitor' },
];
const LOCALES: Locale[] = ['en', 'ro'];

function AdminHeader({ onLogout }: { onLogout?: () => void }) {
  const t = useAdminT();
  const { theme, setTheme, locale, setLocale, t: appT } = usePreferences();
  return (
    <header className="header">
      <div className="brand">
        <div className="brand-mark">
          <Icon name="bolt" size={22} />
        </div>
        <div style={{ minWidth: 0 }}>
          <div className="brand-name">{appT('app.name')}</div>
          <div className="brand-tag">{t('title')}</div>
        </div>
      </div>
      <div className="toolbar">
        <div className="segmented" role="group" aria-label={appT('common.language')}>
          {LOCALES.map((id) => (
            <button key={id} type="button" aria-pressed={locale === id} onClick={() => setLocale(id)}>
              {id.toUpperCase()}
            </button>
          ))}
        </div>
        <div className="segmented" role="group" aria-label={appT('common.theme')}>
          {THEMES.map((item) => (
            <button key={item.id} type="button" aria-pressed={theme === item.id} onClick={() => setTheme(item.id)} title={appT(`common.theme.${item.id}`)}>
              <Icon name={item.icon} size={16} />
              <span className="sr-only">{appT(`common.theme.${item.id}`)}</span>
            </button>
          ))}
        </div>
        {onLogout && (
          <button type="button" className="btn btn-icon" onClick={onLogout} title={t('logout')} aria-label={t('logout')}>
            <Icon name="logout" size={18} />
          </button>
        )}
      </div>
    </header>
  );
}

function Login({ configured, onDone }: { configured: boolean; onDone(): void }) {
  const t = useAdminT();
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await adminApi.login(password);
      onDone();
    } catch (e) {
      if (e instanceof ApiError && e.status === 429) {
        setError(t('login.locked', { minutes: Math.ceil(Number(e.body.retryAfterSeconds ?? 900) / 60) }));
      } else setError(t('login.invalid'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="center-screen">
      <form className="card auth-card stack" onSubmit={submit}>
        <div className="card-title" style={{ marginBottom: 0 }}>
          <Icon name="lock" />
          <h2>{t('login.title')}</h2>
        </div>
        {!configured ? (
          <Banner kind="warn" icon="alert">
            {t('login.notConfigured')}
          </Banner>
        ) : (
          <>
            <p className="muted">{t('login.subtitle')}</p>
            <input
              className="input"
              type="password"
              autoComplete="current-password"
              placeholder={t('login.password')}
              aria-label={t('login.password')}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              autoFocus
              required
              maxLength={200}
            />
            {error && (
              <Banner kind="bad" icon="alert">
                {error}
              </Banner>
            )}
            <button type="submit" className="btn btn-primary" disabled={busy || !password}>
              {t('login.submit')}
            </button>
          </>
        )}
      </form>
    </div>
  );
}
