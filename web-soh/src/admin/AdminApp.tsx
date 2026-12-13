import { useCallback, useEffect, useState, type FormEvent } from 'react';
import type { Locale } from '../shared/report';
import { getBranding } from '../client/api';
import { usePreferences, type ThemePreference } from '../client/app/preferences';
import { Banner, BrandMark, Icon, type IconName } from '../client/components/ui';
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
  const { branding, setBranding, t: appT } = usePreferences();
  const [state, setState] = useState<{ configured: boolean; authenticated: boolean } | null>(null);
  const [page, setPage] = useState<Page>(pageFromHash);

  const check = useCallback(() => {
    adminApi
      .session()
      .then(setState)
      .catch(() => setState({ configured: true, authenticated: false }));
  }, []);

  useEffect(() => {
    getBranding()
      .then((b) => setBranding(b))
      .catch(() => undefined);
  }, [setBranding]);

  useEffect(() => {
    const siteTitle = branding.siteName || appT('app.name');
    document.title = `${t('title')} · ${siteTitle}`;
  }, [t, branding.siteName, appT]);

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
      <div className="min-h-screen flex flex-col bg-[var(--bg)]">
        <AdminHeader />
        <main className="flex-1 w-full mx-auto max-w-7xl px-4 sm:px-6 flex items-center justify-center lg:border-x lg:border-[var(--border)]">
          <Login configured={state.configured} onDone={check} />
        </main>
      </div>
    );
  }

  return (
    <div className="min-h-screen flex flex-col bg-[var(--bg)]">
      <AdminHeader
        onLogout={() => {
          void adminApi.logout().finally(check);
        }}
      />

      <div className="flex-1 w-full mx-auto max-w-7xl px-4 sm:px-6 py-6 flex flex-col lg:flex-row gap-6 items-start lg:border-x lg:border-[var(--border)]">
        {/* Desktop Sidebar + Mobile Horizontal Nav */}
        <aside className="w-full lg:w-60 shrink-0 lg:sticky lg:top-20">
          <nav className="surface-card p-1.5 flex lg:flex-col gap-1 overflow-x-auto" aria-label={t('title')}>
            {PAGES.map((p) => {
              const active = page === p.id;
              return (
                <a
                  key={p.id}
                  href={`#/${p.id}`}
                  aria-current={active ? 'page' : undefined}
                  className={`flex items-center gap-2.5 rounded-[6px] px-3 py-2 text-sm font-medium whitespace-nowrap shrink-0 transition-colors ${
                    active
                      ? 'bg-[var(--accent-soft)] text-[var(--accent)] font-semibold'
                      : 'text-[var(--text-2)] hover:text-[var(--text)] hover:bg-[var(--surface-2)]'
                  }`}
                >
                  <Icon name={p.icon} size={16} />
                  <span>{t(p.key)}</span>
                </a>
              );
            })}
            <div className="hidden lg:block my-1 h-px bg-[var(--border)]" />
            <a
              href="/"
              className="flex items-center gap-2.5 rounded-[6px] px-3 py-2 text-sm font-medium text-[var(--text-2)] hover:text-[var(--text)] hover:bg-[var(--surface-2)] whitespace-nowrap shrink-0"
            >
              <Icon name="external" size={16} />
              <span>{t('nav.openApp')}</span>
            </a>
          </nav>
        </aside>

        <main className="flex-1 min-w-0 w-full">
          {page === 'dashboard' && <DashboardPage />}
          {page === 'codes' && <CodesPage />}
          {page === 'users' && <UsersPage />}
          {page === 'reports' && <ReportsPage />}
          {page === 'logs' && <LogsPage />}
          {page === 'settings' && <SettingsPage />}
        </main>
      </div>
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
  const { theme, setTheme, locale, setLocale, branding, t: appT } = usePreferences();
  const siteTitle = branding.siteName || appT('app.name');

  return (
    <header className="sticky top-0 z-30">
      <div className="h-[3px] w-full bg-[var(--accent)]" />
      <div className="border-b border-[var(--border)] bg-[color-mix(in_srgb,var(--surface)_94%,transparent)] backdrop-blur-md">
        <div className="relative mx-auto flex h-16 max-w-7xl items-center justify-between gap-4 px-4 sm:px-6 lg:border-x lg:border-[var(--border)]">
          <span
            aria-hidden="true"
            className="hidden lg:block absolute -bottom-[3.5px] -left-[3.5px] h-1.5 w-1.5 rounded-full border border-[var(--border)] bg-[var(--bg)]"
          />
          <span
            aria-hidden="true"
            className="hidden lg:block absolute -bottom-[3.5px] -right-[3.5px] h-1.5 w-1.5 rounded-full border border-[var(--border)] bg-[var(--bg)]"
          />

          <div className="flex items-center gap-6 min-w-0">
            <a href="#/dashboard" className="flex items-center gap-2.5 whitespace-nowrap shrink-0">
              <BrandMark siteName={siteTitle} logoDataUrl={branding.logoDataUrl} />
              <span className="font-[var(--font-display)] text-[17px] font-bold tracking-[-0.03em] text-[var(--text)]">
                {siteTitle}
              </span>
            </a>

            <nav className="hidden md:flex items-center gap-5 text-sm font-medium">
              <a href="/" className="text-[var(--text-2)] hover:text-[var(--text)] whitespace-nowrap shrink-0 transition-colors">
                {appT('nav.scanner')}
              </a>
              <span className="text-[var(--text)] font-semibold whitespace-nowrap shrink-0">{t('title')}</span>
            </nav>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <div className="inline-flex items-center rounded-[6px] border border-[var(--border)] bg-[var(--surface-2)] p-0.5" role="group" aria-label={appT('common.language')}>
              {LOCALES.map((id) => (
                <button
                  key={id}
                  type="button"
                  aria-pressed={locale === id}
                  onClick={() => setLocale(id)}
                  className={`px-2 py-1 text-xs font-semibold rounded-[4px] transition-colors ${
                    locale === id ? 'bg-[var(--surface)] text-[var(--text)] shadow-xs' : 'text-[var(--text-2)] hover:text-[var(--text)]'
                  }`}
                >
                  {id.toUpperCase()}
                </button>
              ))}
            </div>

            <div className="inline-flex items-center rounded-[6px] border border-[var(--border)] bg-[var(--surface-2)] p-0.5" role="group" aria-label={appT('common.theme')}>
              {THEMES.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  aria-pressed={theme === item.id}
                  onClick={() => setTheme(item.id)}
                  title={appT(`common.theme.${item.id}`)}
                  className={`inline-flex h-7 w-7 items-center justify-center rounded-[4px] transition-colors ${
                    theme === item.id ? 'bg-[var(--surface)] text-[var(--accent)] shadow-xs' : 'text-[var(--text-2)] hover:text-[var(--text)]'
                  }`}
                >
                  <Icon name={item.icon} size={14} />
                  <span className="sr-only">{appT(`common.theme.${item.id}`)}</span>
                </button>
              ))}
            </div>

            {onLogout && (
              <button
                type="button"
                className="btn-base btn-secondary !min-h-[34px] !px-3 text-xs"
                onClick={onLogout}
                title={t('logout')}
                aria-label={t('logout')}
              >
                <Icon name="logout" size={14} />
                <span className="hidden sm:inline">{t('logout')}</span>
              </button>
            )}
          </div>
        </div>
      </div>
    </header>
  );
}

function Login({ configured, onDone }: { configured: boolean; onDone(): void }) {
  const t = useAdminT();
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setError(null);
    if (!configured && password !== confirm) {
      setError(t('setup.mismatch'));
      return;
    }
    setBusy(true);
    try {
      if (!configured) {
        await adminApi.setup(password);
      } else {
        await adminApi.login(password);
      }
      onDone();
    } catch (e) {
      if (e instanceof ApiError && e.status === 429) {
        setError(t('login.locked', { minutes: Math.ceil(Number(e.body.retryAfterSeconds ?? 900) / 60) }));
      } else {
        setError(configured ? t('login.invalid') : e instanceof Error ? e.message : t('login.invalid'));
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <form className="surface-card w-full max-w-md p-6 sm:p-8 space-y-5" onSubmit={submit}>
      <div className="flex items-center gap-3">
        <span className="inline-flex h-10 w-10 items-center justify-center rounded-[6px] bg-[var(--accent-soft)] text-[var(--accent)]">
          <Icon name="lock" size={20} />
        </span>
        <div>
          <h1 className="text-lg font-bold text-[var(--text)]">{configured ? t('login.title') : t('setup.title')}</h1>
          <p className="text-sm text-[var(--text-2)]">{configured ? t('login.subtitle') : t('setup.subtitle')}</p>
        </div>
      </div>

      <input
        className="input-control"
        type="password"
        autoComplete={configured ? 'current-password' : 'new-password'}
        placeholder={t('login.password')}
        aria-label={t('login.password')}
        value={password}
        onChange={(e) => setPassword(e.target.value)}
        autoFocus
        required
        minLength={configured ? 1 : 12}
        maxLength={200}
      />

      {!configured && (
        <input
          className="input-control"
          type="password"
          autoComplete="new-password"
          placeholder={t('setup.confirm')}
          aria-label={t('setup.confirm')}
          value={confirm}
          onChange={(e) => setConfirm(e.target.value)}
          required
          minLength={12}
          maxLength={200}
        />
      )}

      {error && (
        <Banner kind="bad" icon="alert">
          {error}
        </Banner>
      )}

      <button type="submit" className="btn-base btn-ink w-full" disabled={busy || !password || (!configured && password.length < 12)}>
        <span>{configured ? t('login.submit') : t('setup.submit')}</span>
        <Icon name="arrowRight" size={15} />
      </button>
    </form>
  );
}
