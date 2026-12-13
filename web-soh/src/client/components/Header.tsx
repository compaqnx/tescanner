import { useEffect, useRef, useState } from 'react';
import { PROFILES, type ProfileId } from '../../shared/profiles';
import type { Locale } from '../../shared/report';
import { usePreferences, type ThemePreference } from '../app/preferences';
import { BrandMark, Icon, type IconName } from './ui';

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
  onSelectProfile?(profile: ProfileId | 'auto'): void;
  onStartDemo?(): void;
}

export function Header({
  company,
  onLogout,
  nav,
}: {
  company?: string | null;
  onLogout?: () => void;
  nav?: HeaderNav;
}) {
  const { t, theme, setTheme, locale, setLocale, branding } = usePreferences();
  const [menuOpen, setMenuOpen] = useState(false);
  const [vehiclesOpen, setVehiclesOpen] = useState(false);
  const dropdownRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onOutside = (event: MouseEvent) => {
      if (dropdownRef.current && !dropdownRef.current.contains(event.target as Node)) {
        setVehiclesOpen(false);
      }
    };
    document.addEventListener('mousedown', onOutside);
    return () => document.removeEventListener('mousedown', onOutside);
  }, []);

  const navigate = (target: string) => {
    setMenuOpen(false);
    setVehiclesOpen(false);
    nav?.go(target);
  };

  const siteTitle = branding.siteName || t('app.name');

  return (
    <header className="sticky top-0 z-30">
      {/* Accent strip (matching screenshot top banner when workshop/company is active, or crisp 3px accent bar) */}
      {company ? (
        <div className="bg-[var(--accent)] text-[var(--accent-fg)] px-4 py-1.5 text-center text-xs font-medium tracking-tight">
          <span className="truncate">{company} · {t('app.tagline')}</span>
        </div>
      ) : (
        <div className="h-[3px] w-full bg-[var(--accent)]" />
      )}

      <div className="border-b border-[var(--border)] bg-[color-mix(in_srgb,var(--surface)_94%,transparent)] backdrop-blur-md">
        <div className="relative mx-auto flex h-16 max-w-6xl items-center justify-between gap-6 px-4 sm:px-6 lg:border-x lg:border-[var(--border)]">
          {/* Architectural grid intersection markers matching reference */}
          <span
            aria-hidden="true"
            className="hidden lg:block absolute -bottom-[3.5px] -left-[3.5px] h-1.5 w-1.5 rounded-full border border-[var(--border)] bg-[var(--bg)]"
          />
          <span
            aria-hidden="true"
            className="hidden lg:block absolute -bottom-[3.5px] -right-[3.5px] h-1.5 w-1.5 rounded-full border border-[var(--border)] bg-[var(--bg)]"
          />

          {/* Left: Brand + Inline Screenshot-Style Menu */}
          <div className="flex items-center gap-7 min-w-0">
            <button
              type="button"
              onClick={() => navigate('/')}
              className="flex items-center gap-2.5 text-left whitespace-nowrap shrink-0 group"
            >
              <BrandMark siteName={siteTitle} logoDataUrl={branding.logoDataUrl} />
              <span className="font-[var(--font-display)] text-[17px] font-bold tracking-[-0.03em] text-[var(--text)] whitespace-nowrap shrink-0">
                {siteTitle}
              </span>
            </button>

            <nav className="hidden md:flex items-center gap-5" aria-label={t('nav.account')}>
              <button
                type="button"
                onClick={() => navigate('/')}
                className={`py-1.5 text-sm font-medium whitespace-nowrap shrink-0 transition-colors ${
                  nav?.path !== '/account'
                    ? 'text-[var(--text)] font-semibold'
                    : 'text-[var(--text-2)] hover:text-[var(--text)]'
                }`}
              >
                {t('nav.scanner')}
              </button>

              {/* Vehicles dropdown matching screenshot dropdown menu style */}
              <div className="relative" ref={dropdownRef}>
                <button
                  type="button"
                  aria-expanded={vehiclesOpen}
                  onClick={() => setVehiclesOpen((v) => !v)}
                  className="inline-flex items-center gap-1 py-1.5 text-sm font-medium text-[var(--text-2)] hover:text-[var(--text)] whitespace-nowrap shrink-0 transition-colors"
                >
                  <span>{t('nav.vehicles')}</span>
                  <Icon name="chevronDown" size={14} className={`transition-transform duration-150 ${vehiclesOpen ? 'rotate-180' : ''}`} />
                </button>

                {vehiclesOpen && (
                  <div className="absolute left-0 top-full mt-2 w-72 rounded-[8px] border border-[var(--border)] bg-[var(--surface)] p-1.5 shadow-[var(--shadow)] z-40">
                    <button
                      type="button"
                      onClick={() => {
                        setVehiclesOpen(false);
                        nav?.onSelectProfile?.('auto');
                        navigate('/');
                      }}
                      className="w-full text-left rounded-[6px] px-3 py-2 text-xs hover:bg-[var(--surface-2)] transition-colors"
                    >
                      <div className="font-semibold text-[var(--text)]">{t('prepare.vehicle.auto')}</div>
                      <div className="text-[var(--text-3)] mt-0.5">Hyundai · Kia · Nissan · OBD-II</div>
                    </button>
                    {PROFILES.map((p) => (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() => {
                          setVehiclesOpen(false);
                          nav?.onSelectProfile?.(p.id);
                          navigate('/');
                        }}
                        className="w-full text-left rounded-[6px] px-3 py-2 text-xs hover:bg-[var(--surface-2)] transition-colors"
                      >
                        <div className="font-semibold text-[var(--text)]">{p.make === 'Any' ? p.name : p.make}</div>
                        <div className="text-[var(--text-3)] mt-0.5">{p.years ? `${p.name} · ${p.years}` : p.name}</div>
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {nav?.accounts && (
                <button
                  type="button"
                  onClick={() => navigate('/account')}
                  className={`py-1.5 text-sm font-medium whitespace-nowrap shrink-0 transition-colors ${
                    nav.path === '/account'
                      ? 'text-[var(--text)] font-semibold'
                      : 'text-[var(--text-2)] hover:text-[var(--text)]'
                  }`}
                >
                  {nav.signedIn ? t('nav.account') : t('account.signIn')}
                </button>
              )}

              <a
                href="/admin"
                className="py-1.5 text-sm font-medium text-[var(--text-2)] hover:text-[var(--text)] whitespace-nowrap shrink-0 transition-colors"
              >
                {t('nav.admin')}
              </a>
            </nav>
          </div>

          {/* Right: Language, Theme & Primary Action */}
          <div className="hidden sm:flex items-center gap-2 shrink-0">
            <div className="inline-flex items-center rounded-[6px] border border-[var(--border)] bg-[var(--surface-2)] p-0.5" role="group" aria-label={t('common.language')}>
              {LOCALES.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  aria-pressed={locale === item.id}
                  onClick={() => setLocale(item.id)}
                  className={`px-2 py-1 text-xs font-semibold rounded-[4px] whitespace-nowrap shrink-0 transition-colors ${
                    locale === item.id
                      ? 'bg-[var(--surface)] text-[var(--text)] shadow-xs'
                      : 'text-[var(--text-2)] hover:text-[var(--text)]'
                  }`}
                >
                  {item.label}
                </button>
              ))}
            </div>

            <div className="inline-flex items-center rounded-[6px] border border-[var(--border)] bg-[var(--surface-2)] p-0.5" role="group" aria-label={t('common.theme')}>
              {THEMES.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  aria-pressed={theme === item.id}
                  onClick={() => setTheme(item.id)}
                  title={t(item.key)}
                  className={`inline-flex h-7 w-7 items-center justify-center rounded-[4px] transition-colors ${
                    theme === item.id
                      ? 'bg-[var(--surface)] text-[var(--accent)] shadow-xs'
                      : 'text-[var(--text-2)] hover:text-[var(--text)]'
                  }`}
                >
                  <Icon name={item.icon} size={14} />
                  <span className="sr-only">{t(item.key)}</span>
                </button>
              ))}
            </div>

            {onLogout ? (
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
            ) : nav?.onStartDemo ? (
              <button
                type="button"
                onClick={nav.onStartDemo}
                className="btn-base btn-ink !min-h-[34px] !px-3.5 !text-xs"
              >
                <span>{t('hero.tryDemo')}</span>
                <Icon name="arrowRight" size={13} />
              </button>
            ) : null}
          </div>

          {/* Mobile menu button */}
          <button
            type="button"
            onClick={() => setMenuOpen((v) => !v)}
            aria-expanded={menuOpen}
            aria-label={t('common.menu')}
            className="sm:hidden inline-flex h-10 w-10 items-center justify-center rounded-[6px] border border-[var(--border)] bg-[var(--surface-2)] text-[var(--text)]"
          >
            <Icon name={menuOpen ? 'close' : 'menu'} size={18} />
          </button>
        </div>

        {/* Responsive mobile drawer */}
        {menuOpen && (
          <div className="sm:hidden border-t border-[var(--border)] bg-[var(--surface)] px-4 py-4 space-y-4">
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => navigate('/')}
                className={`btn-base ${nav?.path !== '/account' ? 'btn-primary' : 'btn-secondary'}`}
              >
                {t('nav.scanner')}
              </button>
              {nav?.accounts ? (
                <button
                  type="button"
                  onClick={() => navigate('/account')}
                  className={`btn-base ${nav.path === '/account' ? 'btn-primary' : 'btn-secondary'}`}
                >
                  {nav.signedIn ? t('nav.account') : t('account.signIn')}
                </button>
              ) : (
                <a href="/admin" className="btn-base btn-secondary">
                  {t('nav.admin')}
                </a>
              )}
            </div>

            {nav?.accounts && (
              <a href="/admin" className="btn-base btn-secondary w-full">
                {t('nav.admin')}
              </a>
            )}

            <div className="flex items-center justify-between gap-3">
              <span className="text-xs font-medium text-[var(--text-2)]">{t('common.language')}</span>
              <div className="inline-flex rounded-[6px] border border-[var(--border)] bg-[var(--surface-2)] p-0.5">
                {LOCALES.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    aria-pressed={locale === item.id}
                    onClick={() => setLocale(item.id)}
                    className={`px-3 py-1.5 text-xs font-semibold rounded-[4px] ${
                      locale === item.id ? 'bg-[var(--surface)] text-[var(--text)] shadow-xs' : 'text-[var(--text-2)]'
                    }`}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex items-center justify-between gap-3">
              <span className="text-xs font-medium text-[var(--text-2)]">{t('common.theme')}</span>
              <div className="inline-flex rounded-[6px] border border-[var(--border)] bg-[var(--surface-2)] p-0.5">
                {THEMES.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    aria-pressed={theme === item.id}
                    onClick={() => setTheme(item.id)}
                    title={t(item.key)}
                    className={`inline-flex h-8 w-9 items-center justify-center rounded-[4px] ${
                      theme === item.id ? 'bg-[var(--surface)] text-[var(--accent)] shadow-xs' : 'text-[var(--text-2)]'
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
      </div>
    </header>
  );
}
