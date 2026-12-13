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

export function Header({ company, onLogout, nav }: { company: string | null; onLogout?: () => void; nav?: HeaderNav }) {
  const { t, theme, setTheme, locale, setLocale } = usePreferences();
  return (
    <header className="header">
      <div className="brand">
        <div className="brand-mark">
          <Icon name="bolt" size={22} />
        </div>
        <div style={{ minWidth: 0 }}>
          <div className="brand-name">{t('app.name')}</div>
          <div className="brand-tag">{company ?? t('app.tagline')}</div>
        </div>
      </div>
      <div className="toolbar">
        {nav?.accounts && (
          <div className="segmented" role="group" aria-label={t('nav.account')}>
            <button type="button" aria-pressed={nav.path !== '/account'} onClick={() => nav.go('/')}>
              {t('nav.scanner')}
            </button>
            <button type="button" aria-pressed={nav.path === '/account'} onClick={() => nav.go('/account')}>
              {nav.signedIn ? t('nav.account') : t('account.signIn')}
            </button>
          </div>
        )}
        <div className="segmented" role="group" aria-label={t('common.language')}>
          {LOCALES.map((item) => (
            <button key={item.id} type="button" aria-pressed={locale === item.id} onClick={() => setLocale(item.id)}>
              {item.label}
            </button>
          ))}
        </div>
        <div className="segmented" role="group" aria-label={t('common.theme')}>
          {THEMES.map((item) => (
            <button key={item.id} type="button" aria-pressed={theme === item.id} onClick={() => setTheme(item.id)} title={t(item.key)}>
              <Icon name={item.icon} size={16} />
              <span className="sr-only">{t(item.key)}</span>
            </button>
          ))}
        </div>
        {onLogout && (
          <button type="button" className="btn btn-icon" onClick={onLogout} title={t('auth.logout')} aria-label={t('auth.logout')}>
            <Icon name="logout" size={18} />
          </button>
        )}
      </div>
    </header>
  );
}
