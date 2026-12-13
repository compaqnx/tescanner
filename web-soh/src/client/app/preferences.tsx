import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { translator, type Translate } from '../../shared/i18n';
import type { Locale } from '../../shared/report';

export type ThemePreference = 'system' | 'light' | 'dark';

interface Preferences {
  locale: Locale;
  setLocale(locale: Locale): void;
  t: Translate;
  theme: ThemePreference;
  setTheme(theme: ThemePreference): void;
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

function applyTheme(theme: ThemePreference): void {
  const dark = theme === 'dark' || (theme === 'system' && window.matchMedia('(prefers-color-scheme: dark)').matches);
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  document.documentElement.classList.toggle('dark', dark);
}

export function PreferencesProvider({ children }: { children: ReactNode }) {
  const [locale, setLocaleState] = useState<Locale>(initialLocale);
  const [theme, setThemeState] = useState<ThemePreference>(initialTheme);

  const setLocale = useCallback((next: Locale) => {
    localStorage.setItem('lang', next);
    setLocaleState(next);
  }, []);
  const setTheme = useCallback((next: ThemePreference) => {
    localStorage.setItem('theme', next);
    setThemeState(next);
  }, []);

  useEffect(() => {
    document.documentElement.lang = locale;
  }, [locale]);

  useEffect(() => {
    applyTheme(theme);
    if (theme !== 'system') return;
    const media = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = () => applyTheme('system');
    media.addEventListener('change', onChange);
    return () => media.removeEventListener('change', onChange);
  }, [theme]);

  const value = useMemo(
    () => ({ locale, setLocale, t: translator(locale), theme, setTheme }),
    [locale, setLocale, theme, setTheme],
  );
  return <PreferencesContext.Provider value={value}>{children}</PreferencesContext.Provider>;
}

export function usePreferences(): Preferences {
  const context = useContext(PreferencesContext);
  if (!context) throw new Error('usePreferences outside PreferencesProvider');
  return context;
}

export const useT = (): Translate => usePreferences().t;
