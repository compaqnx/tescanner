import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import {
  applyBrandingCss,
  cacheBranding,
  DEFAULT_BRANDING,
  normalizeHexColor,
  readCachedBranding,
  type Branding,
} from '../../shared/branding';
import { translator, type Translate } from '../../shared/i18n';
import type { Locale } from '../../shared/report';

export type ThemePreference = 'system' | 'light' | 'dark';

interface Preferences {
  locale: Locale;
  setLocale(locale: Locale): void;
  t: Translate;
  theme: ThemePreference;
  setTheme(theme: ThemePreference): void;
  branding: Branding;
  setBranding(next: Partial<Branding>): void;
}

const PreferencesContext = createContext<Preferences | null>(null);

function initialLocale(): Locale {
  const saved = localStorage.getItem('lang');
  if (saved === 'en' || saved === 'ro') return saved;
  return navigator.language.toLowerCase().startsWith('ro') ? 'ro' : 'en';
}

function initialTheme(): ThemePreference {
  const saved = localStorage.getItem('theme');
  return saved === 'light' || saved === 'dark' ? saved : 'system';
}

function isDarkMode(theme: ThemePreference): boolean {
  return theme === 'dark' || (theme === 'system' && window.matchMedia('(prefers-color-scheme: dark)').matches);
}

function applyTheme(theme: ThemePreference, brandColor: string): void {
  const dark = isDarkMode(theme);
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  document.documentElement.classList.toggle('dark', dark);
  applyBrandingCss(brandColor, dark);
}

export function PreferencesProvider({ children }: { children: ReactNode }) {
  const [locale, setLocaleState] = useState<Locale>(initialLocale);
  const [theme, setThemeState] = useState<ThemePreference>(initialTheme);
  const [branding, setBrandingState] = useState<Branding>(readCachedBranding);

  const setLocale = useCallback((next: Locale) => {
    localStorage.setItem('lang', next);
    setLocaleState(next);
  }, []);
  const setTheme = useCallback((next: ThemePreference) => {
    localStorage.setItem('theme', next);
    setThemeState(next);
  }, []);
  const setBranding = useCallback((patch: Partial<Branding>) => {
    setBrandingState((prev) => {
      const next: Branding = {
        siteName: patch.siteName !== undefined ? patch.siteName.trim() || DEFAULT_BRANDING.siteName : prev.siteName,
        brandColor: patch.brandColor !== undefined ? normalizeHexColor(patch.brandColor) : prev.brandColor,
        logoDataUrl: patch.logoDataUrl !== undefined ? patch.logoDataUrl : prev.logoDataUrl,
      };
      cacheBranding(next);
      return next;
    });
  }, []);

  useEffect(() => {
    document.documentElement.lang = locale;
  }, [locale]);

  useEffect(() => {
    applyTheme(theme, branding.brandColor);
    if (theme !== 'system') return;
    const media = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = () => applyTheme('system', branding.brandColor);
    media.addEventListener('change', onChange);
    return () => media.removeEventListener('change', onChange);
  }, [theme, branding.brandColor]);

  const value = useMemo(
    () => ({ locale, setLocale, t: translator(locale), theme, setTheme, branding, setBranding }),
    [locale, setLocale, theme, setTheme, branding, setBranding],
  );
  return <PreferencesContext.Provider value={value}>{children}</PreferencesContext.Provider>;
}

export function usePreferences(): Preferences {
  const context = useContext(PreferencesContext);
  if (!context) throw new Error('usePreferences outside PreferencesProvider');
  return context;
}

export const useT = (): Translate => usePreferences().t;
