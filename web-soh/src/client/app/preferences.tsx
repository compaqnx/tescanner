import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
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
  applyAutoLocale(locale: Locale): void;
  t: Translate;
  theme: ThemePreference;
  setTheme(theme: ThemePreference): void;
  branding: Branding;
  setBranding(next: Partial<Branding>): void;
}

const PreferencesContext = createContext<Preferences | null>(null);

export function resolveInitialLocale(params: {
  savedLang?: string | null;
  navigatorLanguage?: string | null;
  navigatorLanguages?: readonly string[] | null;
  timeZone?: string | null;
}): Locale {
  if (params.savedLang === 'en' || params.savedLang === 'ro') return params.savedLang;
  if (params.navigatorLanguage && params.navigatorLanguage.toLowerCase().startsWith('ro')) return 'ro';
  if (params.navigatorLanguages?.some((l) => typeof l === 'string' && l.toLowerCase().startsWith('ro'))) {
    return 'ro';
  }
  if (params.timeZone && params.timeZone.trim() === 'Europe/Bucharest') return 'ro';
  return 'en';
}

export function hasManualLocale(): boolean {
  try {
    const saved = localStorage.getItem('lang');
    return saved === 'en' || saved === 'ro';
  } catch {
    return false;
  }
}

function initialLocale(): Locale {
  let savedLang: string | null = null;
  let timeZone: string | null = null;
  try {
    savedLang = localStorage.getItem('lang');
  } catch {
    savedLang = null;
  }
  try {
    timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone || null;
  } catch {
    timeZone = null;
  }
  return resolveInitialLocale({
    savedLang,
    navigatorLanguage: typeof navigator !== 'undefined' ? navigator.language : null,
    navigatorLanguages: typeof navigator !== 'undefined' ? navigator.languages : null,
    timeZone,
  });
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
  const barColor = dark ? '#111114' : '#ffffff';
  const metas = document.querySelectorAll('meta[name="theme-color"]');
  if (metas.length > 0) {
    metas[0]!.removeAttribute('media');
    metas[0]!.setAttribute('content', barColor);
    for (let i = 1; i < metas.length; i += 1) {
      metas[i]!.remove();
    }
  }
  const iosBar = document.querySelector('meta[name="apple-mobile-web-app-status-bar-style"]');
  if (iosBar) iosBar.setAttribute('content', dark ? 'black' : 'default');
  applyBrandingCss(brandColor, dark);
}

export function PreferencesProvider({ children }: { children: ReactNode }) {
  const [locale, setLocaleState] = useState<Locale>(initialLocale);
  const hasManualLocaleRef = useRef<boolean>(hasManualLocale());
  const [theme, setThemeState] = useState<ThemePreference>(initialTheme);
  const [branding, setBrandingState] = useState<Branding>(readCachedBranding);

  const setLocale = useCallback((next: Locale) => {
    hasManualLocaleRef.current = true;
    try {
      localStorage.setItem('lang', next);
    } catch {
      // ignore storage errors
    }
    setLocaleState(next);
  }, []);

  const applyAutoLocale = useCallback((next: Locale) => {
    if (hasManualLocaleRef.current) return;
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
    () => ({ locale, setLocale, applyAutoLocale, t: translator(locale), theme, setTheme, branding, setBranding }),
    [locale, setLocale, applyAutoLocale, theme, setTheme, branding, setBranding],
  );
  return <PreferencesContext.Provider value={value}>{children}</PreferencesContext.Provider>;
}

export function usePreferences(): Preferences {
  const context = useContext(PreferencesContext);
  if (!context) throw new Error('usePreferences outside PreferencesProvider');
  return context;
}

export const useT = (): Translate => usePreferences().t;
