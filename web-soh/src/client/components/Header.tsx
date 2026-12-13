import { useState } from 'react';
import type { Locale } from '../../shared/report';
import { usePreferences, type ThemePreference } from '../app/preferences';
import { Icon, type IconName } from './ui';

const THEMES: Array<{ id: ThemePreference; icon: IconName; key: 'common.theme.light' | 'common.theme.dark' | 'common.theme.system' }> = [
  { id: 'light', icon: 'sun', key: 'common.theme.light' },
  { id: 'dark', icon: 'moon', key: 'common.theme.dark' },
  { id: 'system', icon: 'monitor', key: 'common.theme.system' },
];

const LOCALES: Array<{ id: Locale; label: string }> = [
  { id: 'en', label: 'EN' },
  { id: 'ro', label: 'RO' },
];

export interface HeaderNav {
  path: string;
  go(path: string): void;
  accounts: boolean;
  signedIn: boolean;
}

export function Header({ onLogout, nav }: { company?: string | null; onLogout?: () => void; nav?: HeaderNav }) {
  const { t, theme, setTheme, locale, setLocale } = usePreferences();
  const [menuOpen, setMenuOpen] = useState(false);

  const navigate = (target: string) => {
    setMenuOpen(false);
    nav?.go(target);
  };

  return (
    <header className="sticky top-0 z-30 border-b border-[var(--border)] bg-[color-mix(in_srgb,var(--surface)_92%,transparent)] backdrop-blur-md">
      <div className="mx-auto flex h-16 max-w-6xl items-center justify-between gap-8 px-4 sm:px-6">
        {/* Zone 1: Single-line Brand Wordmark */}
        <button
          type="button"
          onClick={() => navigate('/')}
          className="flex items-center gap-2.5 text-left whitespace-nowrap shrink-0 group"
        >
          <span className="inline-flex h-9 w-9 items-center justify-center rounded-xl bg-[var(--accent)] text-white shadow-sm transition-transform duration-150 group-hover:scale-[1.03]">
            <Icon name="bolt" size={19} />
          </span>
          <span className="font-[var(--font-display)] text-base sm:text-lg font-bold tracking-tight text-[var(--text)] whitespace-nowrap shrink-0">
            {t('app.name')}
          </span>
        </button>

        {/* Zone 2: Clean single-line navigation links */}
        {nav?.accounts && (
          <nav className="hidden md:flex items-center gap-6" aria-label={t('nav.account')}>
            <button
              type="button"
              onClick={() => navigate('/')}
              className={`relative py-1 text-sm font-medium whitespace-nowrap shrink-0 transition-colors ${
                nav.path !== '/account'
                  ? 'text-[var(--text)] after:absolute after:inset-x-0 after:-bottom-[19px] after:h-0.5 after:bg-[var(--accent)]'
                  : 'text-[var(--text-2)] hover:text-[var(--text)]'
              }`}
            >
              {t('nav.scanner')}
            </button>
            <button
              type="button"
              onClick={() => navigate('/account')}
              className={`relative py-1 text-sm font-medium whitespace-nowrap shrink-0 transition-colors ${
                nav.path === '/account'
                  ? 'text-[var(--text)] after:absolute after:inset-x-0 after:-bottom-[19px] after:h-0.5 after:bg-[var(--accent)]'
                  : 'text-[var(--text-2)] hover:text-[var(--text)]'
              }`}
            >
              {nav.signedIn ? t('nav.account') : t('account.signIn')}
            </button>
          </nav>
        )}

        {/* Zone 3: Compact controls & primary action */}
        <div className="hidden sm:flex items-center gap-2.5 shrink-0">
          <div className="inline-flex items-center rounded-lg border border-[var(--border)] bg-[var(--surface-2)] p-0.5" role="group" aria-label={t('common.language')}>
            {LOCALES.map((item) => (
              <button
                key={item.id}
                type="button"
                aria-pressed={locale === item.id}
                onClick={() => setLocale(item.id)}
                className={`px-2.5 py-1 text-xs font-semibold rounded-md whitespace-nowrap shrink-0 transition-colors ${
                  locale === item.id
                    ? 'bg-[var(--surface)] text-[var(--text)] shadow-sm'
                    : 'text-[var(--text-2)] hover:text-[var(--text)]'
                }`}
              >
                {item.label}
              </button>
            ))}
          </div>

          <div className="inline-flex items-center rounded-lg border border-[var(--border)] bg-[var(--surface-2)] p-0.5" role="group" aria-label={t('common.theme')}>
            {THEMES.map((item) => (
              <button
                key={item.id}
                type="button"
                aria-pressed={theme === item.id}
                onClick={() => setTheme(item.id)}
                title={t(item.key)}
                className={`inline-flex h-7 w-7 items-center justify-center rounded-md transition-colors ${
                  theme === item.id
                    ? 'bg-[var(--surface)] text-[var(--accent)] shadow-sm'
                    : 'text-[var(--text-2)] hover:text-[var(--text)]'
                }`}
              >
                <Icon name={item.icon} size={14} />
                <span className="sr-only">{t(item.key)}</span>
              </button>
            ))}
          </div>

          {onLogout && (
            <button
              type="button"
              onClick={onLogout}
              title={t('auth.logout')}
              aria-label={t('auth.logout')}
              className="btn-base btn-secondary !min-h-[34px] !px-3 !text-xs"
            >
              <Icon name="logout" size={14} />
              <span className="hidden lg:inline">{t('auth.logout')}</span>
            </button>
          )}
        </div>

        {/* Mobile menu button */}
        <button
          type="button"
          onClick={() => setMenuOpen((v) => !v)}
          aria-expanded={menuOpen}
          aria-label={t('common.menu')}
          className="sm:hidden inline-flex h-10 w-10 items-center justify-center rounded-lg border border-[var(--border)] bg-[var(--surface-2)] text-[var(--text)]"
        >
          <Icon name={menuOpen ? 'close' : 'menu'} size={19} />
        </button>
      </div>

      {/* Responsive mobile drawer */}
      {menuOpen && (
        <div className="sm:hidden border-t border-[var(--border)] bg-[var(--surface)] px-4 py-4 space-y-4">
          {nav?.accounts && (
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => navigate('/')}
                className={`btn-base ${nav.path !== '/account' ? 'btn-primary' : 'btn-secondary'}`}
              >
                {t('nav.scanner')}
              </button>
              <button
                type="button"
                onClick={() => navigate('/account')}
                className={`btn-base ${nav.path === '/account' ? 'btn-primary' : 'btn-secondary'}`}
              >
                {nav.signedIn ? t('nav.account') : t('account.signIn')}
              </button>
            </div>
          )}

          <div className="flex items-center justify-between gap-3">
            <span className="text-xs font-medium text-[var(--text-2)]">{t('common.language')}</span>
            <div className="inline-flex rounded-lg border border-[var(--border)] bg-[var(--surface-2)] p-0.5">
              {LOCALES.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  aria-pressed={locale === item.id}
                  onClick={() => setLocale(item.id)}
                  className={`px-3 py-1.5 text-xs font-semibold rounded-md ${
                    locale === item.id ? 'bg-[var(--surface)] text-[var(--text)] shadow-sm' : 'text-[var(--text-2)]'
                  }`}
                >
                  {item.label}
                </button>
              ))}
            </div>
          </div>

          <div className="flex items-center justify-between gap-3">
            <span className="text-xs font-medium text-[var(--text-2)]">{t('common.theme')}</span>
            <div className="inline-flex rounded-lg border border-[var(--border)] bg-[var(--surface-2)] p-0.5">
              {THEMES.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  aria-pressed={theme === item.id}
                  onClick={() => setTheme(item.id)}
                  title={t(item.key)}
                  className={`inline-flex h-8 w-9 items-center justify-center rounded-md ${
                    theme === item.id ? 'bg-[var(--surface)] text-[var(--accent)] shadow-sm' : 'text-[var(--text-2)]'
                  }`}
                >
                  <Icon name={item.icon} size={15} />
                  <span className="sr-only">{t(item.key)}</span>
                </button>
              ))}
            </div>
          </div>

          {onLogout && (
            <button
              type="button"
              onClick={() => {
                setMenuOpen(false);
                onLogout();
              }}
              className="btn-base btn-secondary w-full"
            >
              <Icon name="logout" size={16} />
              {t('auth.logout')}
            </button>
          )}
        </div>
      )}
    </header>
  );
}
