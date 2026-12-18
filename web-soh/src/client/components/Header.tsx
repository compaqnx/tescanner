import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { PROFILES, type ProfileId } from '../../shared/profiles';
import type { Locale } from '../../shared/report';
import { usePreferences, type ThemePreference } from '../app/preferences';
import { BrandMark, Icon, UserAvatar, type IconName } from './ui';
import { MobileShortcutButton } from './MobileShortcutButton';
import { VehicleBrandLogo } from './VehicleBrandLogo';

export const HEADER_THEMES: Array<{ id: ThemePreference; icon: IconName; key: 'common.theme.light' | 'common.theme.dark' | 'common.theme.system' }> = [
  { id: 'light', icon: 'sun', key: 'common.theme.light' },
  { id: 'dark', icon: 'moon', key: 'common.theme.dark' },
  { id: 'system', icon: 'monitor', key: 'common.theme.system' },
];

export const HEADER_LOCALES: Array<{ id: Locale; label: string }> = [
  { id: 'en', label: 'EN' },
  { id: 'ro', label: 'RO' },
];

export interface HeaderNav {
  path: string;
  go(path: string): void;
  onGoHome?(): void;
  accounts: boolean;
  signedIn: boolean;
  accountLabel?: string | null;
  accountAvatarUrl?: string | null;
  shopEnabled?: boolean;
  autoDetectEnabled?: boolean;
  manualEstimateEnabled?: boolean;
  cartCount?: number;
  onOpenCart?(): void;
  onSelectProfile?(profile: ProfileId | 'auto'): void;
  onStartDemo?(): void;
}

type OpenMenu = 'vehicles' | 'shop' | 'account' | null;

export function PreferencesControls() {
  const { t, theme, setTheme, locale, setLocale } = usePreferences();

  return (
    <div className="space-y-3">
      <div className="space-y-1.5">
        <div className="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-3)]">
          {t('common.language')}
        </div>
        <div className="grid grid-cols-2 gap-1 rounded-[6px] border border-[var(--border)] bg-[var(--surface-2)] p-0.5" role="group" aria-label={t('common.language')}>
          {HEADER_LOCALES.map((item) => (
            <button
              key={item.id}
              type="button"
              aria-pressed={locale === item.id}
              onClick={() => setLocale(item.id)}
              className={`py-1.5 text-xs font-semibold rounded-[4px] transition-colors ${
                locale === item.id
                  ? 'bg-[var(--surface)] text-[var(--text)] shadow-xs'
                  : 'text-[var(--text-2)] hover:text-[var(--text)]'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>
      </div>

      <div className="h-px bg-[var(--border)]" />

      <div className="space-y-1.5">
        <div className="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-3)]">
          {t('common.theme')}
        </div>
        <div className="grid grid-cols-3 gap-1 rounded-[6px] border border-[var(--border)] bg-[var(--surface-2)] p-0.5" role="group" aria-label={t('common.theme')}>
          {HEADER_THEMES.map((item) => (
            <button
              key={item.id}
              type="button"
              aria-pressed={theme === item.id}
              onClick={() => setTheme(item.id)}
              className={`inline-flex items-center justify-center gap-1 py-1.5 px-1.5 text-[11px] font-semibold rounded-[4px] transition-colors ${
                theme === item.id
                  ? 'bg-[var(--surface)] text-[var(--accent)] shadow-xs'
                  : 'text-[var(--text-2)] hover:text-[var(--text)]'
              }`}
            >
              <Icon name={item.icon} size={13} />
              <span className="truncate">{t(item.key)}</span>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

export function PreferencesDropdown({ align = 'right' }: { align?: 'left' | 'right' }) {
  const { t, theme, locale } = usePreferences();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onOutside = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onOutside);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onOutside);
      document.removeEventListener('keydown', onKey);
    };
  }, []);

  const currentTheme = HEADER_THEMES.find((item) => item.id === theme) ?? HEADER_THEMES[2];

  return (
    <div className="relative" ref={ref}>
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className="inline-flex h-9 items-center gap-1.5 rounded-[6px] border border-[var(--border)] bg-[var(--surface)] px-3 text-xs font-semibold text-[var(--text)] hover:border-[var(--border-strong)] whitespace-nowrap shrink-0 transition-colors"
      >
        <Icon name="globe" size={14} className="text-[var(--text-2)]" />
        <span>{t('nav.preferences')}</span>
        <span className="text-[var(--text-3)]" aria-hidden="true">·</span>
        <span className="mono">{locale.toUpperCase()}</span>
        <Icon name={currentTheme.icon} size={13} className="text-[var(--accent)]" />
        <Icon name="chevronDown" size={13} className={`text-[var(--text-2)] transition-transform duration-150 ${open ? 'rotate-180' : ''}`} />
      </button>

      {open && (
        <div
          className={`absolute top-full mt-2 w-60 rounded-[8px] border border-[var(--border)] bg-[var(--surface)] p-3 shadow-[var(--shadow)] z-40 ${
            align === 'right' ? 'right-0' : 'left-0'
          }`}
        >
          <PreferencesControls />
        </div>
      )}
    </div>
  );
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
  const [mobileOpen, setMobileOpen] = useState(false);
  const [mobileVehiclesOpen, setMobileVehiclesOpen] = useState(false);
  const [openMenu, setOpenMenu] = useState<OpenMenu>(null);
  const navAreaRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onOutside = (event: MouseEvent) => {
      if (navAreaRef.current && !navAreaRef.current.contains(event.target as Node)) {
        setOpenMenu(null);
      }
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setOpenMenu(null);
        setMobileOpen(false);
      }
    };
    document.addEventListener('mousedown', onOutside);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onOutside);
      document.removeEventListener('keydown', onKey);
    };
  }, []);

  useEffect(() => {
    if (!mobileOpen) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prevOverflow;
    };
  }, [mobileOpen]);

  const navigate = (target: string) => {
    setMobileOpen(false);
    setOpenMenu(null);
    nav?.go(target);
  };

  const navigateHome = () => {
    setMobileOpen(false);
    setOpenMenu(null);
    if (nav?.onGoHome) {
      nav.onGoHome();
    } else {
      nav?.go('/');
    }
  };

  const siteTitle = branding.siteName || t('app.name');
  const cartCount = nav?.cartCount ?? 0;
  const shopEnabled = nav?.shopEnabled !== false;
  const autoDetectEnabled = nav?.autoDetectEnabled !== false;
  const manualEstimateEnabled = nav?.manualEstimateEnabled !== false;
  const showAccountDropdown = Boolean(nav?.accounts || onLogout);

  const mobileDrawer =
    mobileOpen && typeof document !== 'undefined'
      ? createPortal(
          <div
            className="fixed inset-0 z-[80] flex xl:hidden"
            role="dialog"
            aria-modal="true"
            aria-label={t('common.menu')}
          >
            <div
              className="fixed inset-0 bg-black/50 backdrop-blur-[2px] transition-opacity"
              onClick={() => setMobileOpen(false)}
              aria-hidden="true"
            />
            <div className="relative z-10 ml-auto flex h-full w-full max-w-xs flex-col bg-[var(--surface)] border-l border-[var(--border)] p-5 shadow-2xl space-y-5 overflow-y-auto">
              <div className="flex items-center justify-between pb-3 border-b border-[var(--border)]">
                <button
                  type="button"
                  onClick={navigateHome}
                  className="flex items-center gap-2 min-w-0 text-left cursor-pointer hover:opacity-85 transition-opacity"
                >
                  <BrandMark siteName={siteTitle} logoDataUrl={branding.logoDataUrl} />
                  <span className="font-[var(--font-display)] text-base font-bold text-[var(--text)] truncate">{siteTitle}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setMobileOpen(false)}
                  aria-label={t('common.close')}
                  className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-[6px] border border-[var(--border)] bg-[var(--surface-2)] text-[var(--text)]"
                >
                  <Icon name="close" size={18} />
                </button>
              </div>

              <div className="space-y-1.5">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-3)]">
                  {t('nav.scanner')}
                </div>
                <button
                  type="button"
                  onClick={navigateHome}
                  className={`w-full flex items-center justify-between rounded-[6px] px-3 py-2.5 text-sm font-semibold transition-colors ${
                    nav?.path === '/' ? 'bg-[var(--accent-soft)] text-[var(--accent)]' : 'text-[var(--text)] hover:bg-[var(--surface-2)]'
                  }`}
                >
                  <span>{t('nav.scanner')}</span>
                  <Icon name="arrowRight" size={15} />
                </button>

                {manualEstimateEnabled && (
                  <button
                    type="button"
                    onClick={() => navigate('/estimate')}
                    className={`w-full flex items-center justify-between rounded-[6px] px-3 py-2.5 text-sm font-semibold transition-colors ${
                      nav?.path === '/estimate' ? 'bg-[var(--accent-soft)] text-[var(--accent)]' : 'text-[var(--text)] hover:bg-[var(--surface-2)]'
                    }`}
                  >
                    <span>{t('nav.estimate')}</span>
                    <Icon name="arrowRight" size={15} />
                  </button>
                )}

                <button
                  type="button"
                  aria-expanded={mobileVehiclesOpen}
                  onClick={() => setMobileVehiclesOpen((v) => !v)}
                  className="w-full flex items-center justify-between rounded-[6px] px-3 py-2.5 text-sm font-semibold text-[var(--text)] hover:bg-[var(--surface-2)] transition-colors"
                >
                  <span>{t('nav.vehicles')}</span>
                  <Icon name="chevronDown" size={15} className={`transition-transform duration-150 ${mobileVehiclesOpen ? 'rotate-180' : ''}`} />
                </button>
                {mobileVehiclesOpen && (
                  <div className="pl-2 space-y-1 border-l border-[var(--border)] ml-3">
                    {autoDetectEnabled && (
                      <button
                        type="button"
                        onClick={() => {
                          nav?.onSelectProfile?.('auto');
                          navigate('/');
                        }}
                        className="w-full flex items-center gap-2.5 text-left rounded-[6px] px-2.5 py-1.5 text-xs font-medium text-[var(--text)] hover:bg-[var(--surface-2)]"
                      >
                        <VehicleBrandLogo id="auto" size="sm" />
                        <span className="truncate">{t('prepare.vehicle.auto')}</span>
                      </button>
                    )}
                    {PROFILES.map((p) => (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() => {
                          nav?.onSelectProfile?.(p.id);
                          navigate('/');
                        }}
                        className="w-full flex items-center gap-2.5 text-left rounded-[6px] px-2.5 py-1.5 text-xs text-[var(--text-2)] hover:bg-[var(--surface-2)] hover:text-[var(--text)]"
                      >
                        <VehicleBrandLogo id={p.id} size="sm" />
                        <span className="min-w-0 truncate">
                          <span className="font-semibold text-[var(--text)]">{p.make === 'Any' ? p.name : p.make}</span>
                          {p.years ? ` · ${p.years}` : ''}
                        </span>
                      </button>
                    ))}
                  </div>
                )}

                <button
                  type="button"
                  onClick={() => navigate('/how-it-works')}
                  className={`w-full flex items-center justify-between rounded-[6px] px-3 py-2.5 text-sm font-semibold transition-colors ${
                    nav?.path === '/how-it-works' ? 'bg-[var(--accent-soft)] text-[var(--accent)]' : 'text-[var(--text)] hover:bg-[var(--surface-2)]'
                  }`}
                >
                  <span>{t('hero.howItWorks')}</span>
                  <Icon name="arrowRight" size={15} />
                </button>

                <button
                  type="button"
                  onClick={() => navigate('/academy')}
                  className={`w-full flex items-center justify-between rounded-[6px] px-3 py-2.5 text-sm font-semibold transition-colors ${
                    nav?.path === '/academy' ? 'bg-[var(--accent-soft)] text-[var(--accent)]' : 'text-[var(--text)] hover:bg-[var(--surface-2)]'
                  }`}
                >
                  <span>{t('nav.academy')}</span>
                  <Icon name="arrowRight" size={15} />
                </button>

                <button
                  type="button"
                  onClick={() => navigate('/faq')}
                  className={`w-full flex items-center justify-between rounded-[6px] px-3 py-2.5 text-sm font-semibold transition-colors ${
                    nav?.path === '/faq' ? 'bg-[var(--accent-soft)] text-[var(--accent)]' : 'text-[var(--text)] hover:bg-[var(--surface-2)]'
                  }`}
                >
                  <span>{t('faq.navLabel')}</span>
                  <Icon name="arrowRight" size={15} />
                </button>

                {nav?.onStartDemo && (
                  <button
                    type="button"
                    onClick={() => {
                      setMobileOpen(false);
                      nav.onStartDemo?.();
                    }}
                    className="btn-base btn-ink w-full mt-2"
                  >
                    <span>{t('hero.tryDemo')}</span>
                    <Icon name="arrowRight" size={15} />
                  </button>
                )}
              </div>

              {shopEnabled && nav && (
                <div className="space-y-1.5 pt-2 border-t border-[var(--border)]">
                  <div className="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-3)]">
                    {t('nav.shop')}
                  </div>
                  <button
                    type="button"
                    onClick={() => navigate('/shop')}
                    className={`w-full flex items-center justify-between rounded-[6px] px-3 py-2.5 text-sm font-semibold transition-colors ${
                      nav.path === '/shop' ? 'bg-[var(--accent-soft)] text-[var(--accent)]' : 'text-[var(--text)] hover:bg-[var(--surface-2)]'
                    }`}
                  >
                    <span className="flex items-center gap-2.5">
                      <Icon name="package" size={16} className="text-[var(--text-2)]" />
                      <span>{t('shop.browse')}</span>
                    </span>
                    <Icon name="arrowRight" size={15} />
                  </button>
                  {nav.onOpenCart && (
                    <button
                      type="button"
                      onClick={() => {
                        setMobileOpen(false);
                        nav.onOpenCart?.();
                      }}
                      className="w-full flex items-center justify-between rounded-[6px] px-3 py-2.5 text-sm font-semibold text-[var(--text)] hover:bg-[var(--surface-2)] transition-colors"
                    >
                      <span className="flex items-center gap-2.5">
                        <Icon name="bag" size={16} className="text-[var(--text-2)]" />
                        <span>{t('shop.openBag')}</span>
                      </span>
                      {cartCount > 0 && (
                        <span className="mono inline-flex h-5 min-w-[20px] items-center justify-center rounded-[4px] bg-[var(--accent)] px-1 text-xs font-bold text-[var(--accent-fg)]">
                          {cartCount}
                        </span>
                      )}
                    </button>
                  )}
                </div>
              )}

              {showAccountDropdown && (
                <div className="space-y-1.5 pt-2 border-t border-[var(--border)]">
                  <div className="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-3)]">
                    {t('nav.account')}
                  </div>
                  {(nav?.signedIn || nav?.accountLabel) && (
                    <div className="flex items-center gap-2.5 px-3 py-1">
                      <UserAvatar src={nav.accountAvatarUrl} name={nav.accountLabel} size="sm" />
                      <div className="min-w-0 text-xs font-medium text-[var(--text-2)] truncate">
                        {nav.accountLabel || t('nav.account')}
                      </div>
                    </div>
                  )}
                  {nav?.accounts && (
                    <button
                      type="button"
                      onClick={() => navigate('/account')}
                      className={`w-full flex items-center justify-between rounded-[6px] px-3 py-2.5 text-sm font-semibold transition-colors ${
                        nav.path === '/account' ? 'bg-[var(--accent-soft)] text-[var(--accent)]' : 'text-[var(--text)] hover:bg-[var(--surface-2)]'
                      }`}
                    >
                      <span className="flex items-center gap-2.5">
                        <Icon name="user" size={16} className="text-[var(--text-2)]" />
                        <span>{nav.signedIn ? t('nav.account') : t('account.signIn')}</span>
                      </span>
                      <Icon name="arrowRight" size={15} />
                    </button>
                  )}
                  {onLogout && (
                    <button
                      type="button"
                      onClick={() => {
                        setMobileOpen(false);
                        onLogout();
                      }}
                      className="w-full flex items-center gap-2.5 rounded-[6px] px-3 py-2.5 text-sm font-semibold text-[var(--bad)] hover:bg-[var(--bad-soft)] text-left transition-colors"
                    >
                      <Icon name="logout" size={16} />
                      <span>{t('auth.logout')}</span>
                    </button>
                  )}
                </div>
              )}

              <div className="space-y-3 pt-2 border-t border-[var(--border)]">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-3)]">
                  {t('nav.preferences')}
                </div>
                <div className="flex items-center justify-between gap-3">
                  <span className="text-xs font-medium text-[var(--text-2)]">{t('common.language')}</span>
                  <div className="inline-flex rounded-[6px] border border-[var(--border)] bg-[var(--surface-2)] p-0.5">
                    {HEADER_LOCALES.map((item) => (
                      <button
                        key={item.id}
                        type="button"
                        aria-pressed={locale === item.id}
                        onClick={() => setLocale(item.id)}
                        className={`px-3 py-1 text-xs font-semibold rounded-[4px] ${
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
                    {HEADER_THEMES.map((item) => (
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
              </div>
            </div>
          </div>,
          document.body,
        )
      : null;

  return (
    <header className="sticky top-0 z-30" ref={navAreaRef}>
      {company ? (
        <div className="bg-[var(--accent)] text-[var(--accent-fg)] px-4 py-1.5 text-center text-xs font-medium tracking-tight">
          <span className="truncate">{company} · {t('app.tagline')}</span>
        </div>
      ) : (
        <div className="h-[3px] w-full bg-[var(--accent)]" />
      )}

      <div className="border-b border-[var(--border)] bg-[color-mix(in_srgb,var(--surface)_94%,transparent)] backdrop-blur-md">
        <div className="relative mx-auto flex h-16 max-w-6xl items-center justify-between gap-4 px-4 sm:px-6 lg:border-x lg:border-[var(--border)]">
          <span
            aria-hidden="true"
            className="hidden xl:block absolute -bottom-[3.5px] -left-[3.5px] h-1.5 w-1.5 rounded-full border border-[var(--border)] bg-[var(--bg)]"
          />
          <span
            aria-hidden="true"
            className="hidden xl:block absolute -bottom-[3.5px] -right-[3.5px] h-1.5 w-1.5 rounded-full border border-[var(--border)] bg-[var(--bg)]"
          />

          {/* Zone 1 & 2: Brand + Inline Nav (Desktop >= 1280px so items never squeeze or collide) */}
          <div className="flex items-center gap-6 min-w-0 flex-1">
            <button
              type="button"
              onClick={navigateHome}
              className="flex items-center gap-2.5 text-left whitespace-nowrap shrink-0 min-w-0 max-w-[230px] cursor-pointer hover:opacity-85 transition-opacity"
            >
              <BrandMark siteName={siteTitle} logoDataUrl={branding.logoDataUrl} />
              <span className="font-[var(--font-display)] text-[17px] font-bold tracking-[-0.03em] text-[var(--text)] truncate">
                {siteTitle}
              </span>
            </button>

            <nav className="hidden xl:flex items-center gap-5 shrink-0" aria-label={t('nav.scanner')}>
              {/* Vehicles dropdown */}
              <div className="relative">
                <button
                  type="button"
                  aria-expanded={openMenu === 'vehicles'}
                  onClick={() => setOpenMenu((m) => (m === 'vehicles' ? null : 'vehicles'))}
                  className="inline-flex items-center gap-1 py-1.5 text-sm font-medium text-[var(--text-2)] hover:text-[var(--text)] whitespace-nowrap shrink-0 transition-colors"
                >
                  <span>{t('nav.vehicles')}</span>
                  <Icon name="chevronDown" size={14} className={`transition-transform duration-150 ${openMenu === 'vehicles' ? 'rotate-180' : ''}`} />
                </button>

                {openMenu === 'vehicles' && (
                  <div className="absolute left-0 top-full mt-2 w-80 rounded-[8px] border border-[var(--border)] bg-[var(--surface)] p-1.5 shadow-[var(--shadow)] z-40">
                    {autoDetectEnabled && (
                      <button
                        type="button"
                        onClick={() => {
                          setOpenMenu(null);
                          nav?.onSelectProfile?.('auto');
                          navigate('/');
                        }}
                        className="w-full flex items-center gap-2.5 text-left rounded-[6px] px-2.5 py-2 text-xs hover:bg-[var(--surface-2)] transition-colors"
                      >
                        <VehicleBrandLogo id="auto" size="sm" />
                        <div className="min-w-0 flex-1">
                          <div className="font-semibold text-[var(--text)] truncate">{t('prepare.vehicle.auto')}</div>
                          <div className="text-[var(--text-3)] mt-0.5 truncate">Hyundai · Kia · VW · Mercedes · Nissan · OBD-II</div>
                        </div>
                      </button>
                    )}
                    {PROFILES.map((p) => (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() => {
                          setOpenMenu(null);
                          nav?.onSelectProfile?.(p.id);
                          navigate('/');
                        }}
                        className="w-full flex items-center gap-2.5 text-left rounded-[6px] px-2.5 py-2 text-xs hover:bg-[var(--surface-2)] transition-colors"
                      >
                        <VehicleBrandLogo id={p.id} size="sm" />
                        <div className="min-w-0 flex-1">
                          <div className="font-semibold text-[var(--text)] truncate">{p.make === 'Any' ? p.name : p.make}</div>
                          <div className="text-[var(--text-3)] mt-0.5 truncate">{p.years ? `${p.name} · ${p.years}` : p.name}</div>
                        </div>
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {manualEstimateEnabled && (
                <button
                  type="button"
                  onClick={() => navigate('/estimate')}
                  className={`py-1.5 text-sm whitespace-nowrap shrink-0 transition-colors ${
                    nav?.path === '/estimate'
                      ? 'text-[var(--text)] font-semibold'
                      : 'text-[var(--text-2)] font-medium hover:text-[var(--text)]'
                  }`}
                >
                  {t('nav.estimate')}
                </button>
              )}

              <button
                type="button"
                onClick={() => navigate('/how-it-works')}
                className={`py-1.5 text-sm whitespace-nowrap shrink-0 transition-colors ${
                  nav?.path === '/how-it-works'
                    ? 'text-[var(--text)] font-semibold'
                    : 'text-[var(--text-2)] font-medium hover:text-[var(--text)]'
                }`}
              >
                {t('hero.howItWorks')}
              </button>

              <button
                type="button"
                onClick={() => navigate('/academy')}
                className={`py-1.5 text-sm whitespace-nowrap shrink-0 transition-colors ${
                  nav?.path === '/academy'
                    ? 'text-[var(--text)] font-semibold'
                    : 'text-[var(--text-2)] font-medium hover:text-[var(--text)]'
                }`}
              >
                {t('nav.academy')}
              </button>

              <button
                type="button"
                onClick={() => navigate('/faq')}
                className={`py-1.5 text-sm whitespace-nowrap shrink-0 transition-colors ${
                  nav?.path === '/faq'
                    ? 'text-[var(--text)] font-semibold'
                    : 'text-[var(--text-2)] font-medium hover:text-[var(--text)]'
                }`}
              >
                {t('nav.faq')}
              </button>
            </nav>
          </div>

          {/* Zone 3: Grouped Shop+Bag Dropdown + Grouped Adjust Dropdown + Grouped Account/Sign-out Dropdown (Desktop >= 1280px) */}
          <div className="hidden xl:flex items-center gap-2 shrink-0">
            {shopEnabled && nav && (
              <div className="relative">
                <button
                  type="button"
                  aria-expanded={openMenu === 'shop'}
                  onClick={() => setOpenMenu((m) => (m === 'shop' ? null : 'shop'))}
                  className={`inline-flex h-9 items-center gap-1.5 rounded-[6px] border px-3 text-xs font-semibold whitespace-nowrap shrink-0 transition-colors ${
                    nav.path === '/shop'
                      ? 'border-[var(--text)] bg-[var(--surface-2)] text-[var(--text)]'
                      : 'border-[var(--border)] bg-[var(--surface)] text-[var(--text)] hover:border-[var(--border-strong)]'
                  }`}
                >
                  <Icon name="bag" size={14} className="text-[var(--text-2)]" />
                  <span>{t('nav.shop')}</span>
                  {cartCount > 0 && (
                    <span className="mono inline-flex h-4 min-w-[16px] items-center justify-center rounded-[4px] bg-[var(--accent)] px-1 text-[11px] font-bold text-[var(--accent-fg)]">
                      {cartCount}
                    </span>
                  )}
                  <Icon name="chevronDown" size={13} className={`text-[var(--text-2)] transition-transform duration-150 ${openMenu === 'shop' ? 'rotate-180' : ''}`} />
                </button>

                {openMenu === 'shop' && (
                  <div className="absolute right-0 top-full mt-2 w-56 rounded-[8px] border border-[var(--border)] bg-[var(--surface)] p-1.5 shadow-[var(--shadow)] z-40">
                    <button
                      type="button"
                      onClick={() => navigate('/shop')}
                      className="w-full flex items-center gap-2.5 rounded-[6px] px-3 py-2 text-xs font-medium text-[var(--text)] hover:bg-[var(--surface-2)] text-left transition-colors"
                    >
                      <Icon name="package" size={14} className="text-[var(--text-2)]" />
                      <span>{t('shop.browse')}</span>
                    </button>
                    {nav.onOpenCart && (
                      <button
                        type="button"
                        onClick={() => {
                          setOpenMenu(null);
                          nav.onOpenCart?.();
                        }}
                        className="w-full flex items-center justify-between gap-2 rounded-[6px] px-3 py-2 text-xs font-medium text-[var(--text)] hover:bg-[var(--surface-2)] text-left transition-colors"
                      >
                        <span className="flex items-center gap-2.5">
                          <Icon name="bag" size={14} className="text-[var(--text-2)]" />
                          <span>{t('shop.openBag')}</span>
                        </span>
                        <span className="mono text-[11px] font-semibold text-[var(--text-2)]">{cartCount}</span>
                      </button>
                    )}
                  </div>
                )}
              </div>
            )}

            <div className="relative">
              <button
                type="button"
                aria-expanded={openMenu === 'account'}
                onClick={() => setOpenMenu((m) => (m === 'account' ? null : 'account'))}
                className={`inline-flex h-9 items-center gap-1.5 rounded-[6px] border px-3 text-xs font-semibold whitespace-nowrap shrink-0 transition-colors ${
                  nav?.path === '/account'
                    ? 'border-[var(--text)] bg-[var(--surface-2)] text-[var(--text)]'
                    : 'border-[var(--border)] bg-[var(--surface)] text-[var(--text)] hover:border-[var(--border-strong)]'
                }`}
              >
                {nav?.signedIn ? (
                  <UserAvatar src={nav.accountAvatarUrl} name={nav.accountLabel} size="xs" />
                ) : (
                  <Icon name="user" size={14} className="text-[var(--text-2)]" />
                )}
                <span className="max-w-[130px] truncate">
                  {nav?.signedIn
                    ? nav.accountLabel || t('nav.account')
                    : nav?.accounts
                      ? t('account.signIn')
                      : nav?.accountLabel || t('nav.account')}
                </span>
                <span className="text-[var(--text-3)]" aria-hidden="true">·</span>
                <span className="mono">{locale.toUpperCase()}</span>
                <Icon name="chevronDown" size={13} className={`text-[var(--text-2)] transition-transform duration-150 ${openMenu === 'account' ? 'rotate-180' : ''}`} />
              </button>

              {openMenu === 'account' && (
                <div className="absolute right-0 top-full mt-2 w-64 rounded-[8px] border border-[var(--border)] bg-[var(--surface)] p-2 shadow-[var(--shadow)] z-40 space-y-2">
                  {(nav?.signedIn || nav?.accountLabel) && (
                    <div className="flex items-center gap-2.5 px-2 py-1.5 border-b border-[var(--border)]">
                      <UserAvatar src={nav.accountAvatarUrl} name={nav.accountLabel} size="sm" />
                      <div className="min-w-0 text-xs font-medium text-[var(--text)] truncate">
                        {nav.accountLabel || t('nav.account')}
                      </div>
                    </div>
                  )}

                  {nav?.accounts && (
                    <button
                      type="button"
                      onClick={() => navigate('/account')}
                      className="w-full flex items-center gap-2.5 rounded-[6px] px-2.5 py-2 text-xs font-medium text-[var(--text)] hover:bg-[var(--surface-2)] text-left transition-colors"
                    >
                      <Icon name="user" size={14} className="text-[var(--text-2)]" />
                      <span>{nav.signedIn ? t('nav.account') : t('account.signIn')}</span>
                    </button>
                  )}

                  {nav?.accounts && <div className="h-px bg-[var(--border)]" />}

                  <div className="px-1 py-0.5">
                    <div className="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-3)] mb-2">
                      {t('nav.preferences')}
                    </div>
                    <PreferencesControls />
                  </div>

                  {onLogout && (
                    <>
                      <div className="h-px bg-[var(--border)]" />
                      <button
                        type="button"
                        onClick={() => {
                          setOpenMenu(null);
                          onLogout();
                        }}
                        className="w-full flex items-center gap-2.5 rounded-[6px] px-2.5 py-2 text-xs font-semibold text-[var(--bad)] hover:bg-[var(--bad-soft)] text-left transition-colors"
                      >
                        <Icon name="logout" size={14} />
                        <span>{t('auth.logout')}</span>
                      </button>
                    </>
                  )}
                </div>
              )}
            </div>

            {nav?.onStartDemo && (
              <button
                type="button"
                onClick={nav.onStartDemo}
                className="btn-base btn-ink !min-h-[36px] !px-3.5 !text-xs"
              >
                <span>{t('hero.tryDemo')}</span>
                <Icon name="arrowRight" size={13} />
              </button>
            )}
          </div>

          {/* Mobile & Compact Desktop (< 1280px): Home Screen Shortcut + Cart + Menu */}
          <div className="xl:hidden flex items-center gap-1.5 sm:gap-2 shrink-0">
            <MobileShortcutButton />
            {shopEnabled && nav?.onOpenCart && (
              <button
                type="button"
                onClick={() => {
                  setMobileOpen(false);
                  nav.onOpenCart?.();
                }}
                aria-label={t('shop.bag')}
                className="inline-flex h-10 items-center gap-1.5 rounded-[6px] border border-[var(--border)] bg-[var(--surface-2)] px-2.5 text-xs font-semibold text-[var(--text)]"
              >
                <Icon name="bag" size={16} />
                {cartCount > 0 && <span className="mono">{cartCount}</span>}
              </button>
            )}
            <button
              type="button"
              onClick={() => setMobileOpen((v) => !v)}
              aria-expanded={mobileOpen}
              aria-label={t('common.menu')}
              className="inline-flex h-10 w-10 items-center justify-center rounded-[6px] border border-[var(--border)] bg-[var(--surface-2)] text-[var(--text)]"
            >
              <Icon name={mobileOpen ? 'close' : 'menu'} size={18} />
            </button>
          </div>
        </div>
      </div>

      {mobileDrawer}
    </header>
  );
}
