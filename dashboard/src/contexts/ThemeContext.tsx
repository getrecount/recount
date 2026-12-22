import { createContext, useContext, useEffect, useState } from 'react';

import { getPortalTeamSlug } from '@/config';

const STORAGE_KEY = 'recount_theme';

export type ThemePreference = 'light' | 'dark' | 'system';
type ResolvedTheme = 'light' | 'dark';

const PREFERENCE_ORDER: ThemePreference[] = ['light', 'dark', 'system'];

function getSystemTheme(): ResolvedTheme {
  return window.matchMedia('(prefers-color-scheme: dark)').matches
    ? 'dark'
    : 'light';
}

type ThemeContextValue = {
  theme: ResolvedTheme;
  themePreference: ThemePreference;
  setThemePreference: (pref: ThemePreference) => void;
  cycleThemePreference: () => void;
  setForcedTheme: (theme: ResolvedTheme | null) => void;
};

const ThemeContext = createContext<ThemeContextValue | null>(null);

export function useTheme(): ThemeContextValue {
  const ctx = useContext(ThemeContext);
  if (!ctx) {
    throw new Error('useTheme must be used within ThemeProvider');
  }
  return ctx;
}

// Overrides the visitor's preference while mounted (portals have one look).
// Null leaves the preference in charge.
export function useForcedTheme(theme: ResolvedTheme | null): void {
  const { setForcedTheme } = useTheme();
  useEffect(() => {
    setForcedTheme(theme);
    return () => setForcedTheme(null);
  }, [setForcedTheme, theme]);
}

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const [themePreference, setThemePreferenceState] = useState<ThemePreference>(
    () =>
      (localStorage.getItem(STORAGE_KEY) as ThemePreference | null) ?? 'system'
  );
  const [systemTheme, setSystemTheme] = useState<ResolvedTheme>(getSystemTheme);
  const [forcedTheme, setForcedTheme] = useState<ResolvedTheme | null>(null);

  useEffect(() => {
    const mql = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = () => setSystemTheme(getSystemTheme());
    mql.addEventListener('change', onChange);
    return () => mql.removeEventListener('change', onChange);
  }, []);

  // Portals start light until branding forces their look; the visitor's
  // dark theme flashed black before a light brand. index.html matches.
  const visitorTheme: ResolvedTheme = getPortalTeamSlug()
    ? 'light'
    : themePreference === 'system'
      ? systemTheme
      : themePreference;
  const theme: ResolvedTheme = forcedTheme ?? visitorTheme;

  useEffect(() => {
    document.documentElement.classList.toggle('light', theme === 'light');
  }, [theme]);

  const setThemePreference = (pref: ThemePreference) => {
    setThemePreferenceState(pref);
    localStorage.setItem(STORAGE_KEY, pref);
  };

  const cycleThemePreference = () => {
    const next =
      PREFERENCE_ORDER[
        (PREFERENCE_ORDER.indexOf(themePreference) + 1) %
          PREFERENCE_ORDER.length
      ];
    setThemePreference(next);
  };

  return (
    <ThemeContext.Provider
      value={{
        theme,
        themePreference,
        setThemePreference,
        cycleThemePreference,
        setForcedTheme
      }}
    >
      {children}
    </ThemeContext.Provider>
  );
}
