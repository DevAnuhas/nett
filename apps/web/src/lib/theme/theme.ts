/**
 * Theme preference: 'system' (default), 'light' or 'dark', stored per device in localStorage.
 * The pre-paint script below is generated from the same constants, so the server-rendered
 * page, the script and the client store can never disagree about keys or colours.
 */

export type ThemePreference = 'system' | 'light' | 'dark';
export type ResolvedTheme = 'light' | 'dark';

export const THEME_STORAGE_KEY = 'nett-theme';
export const DARK_QUERY = '(prefers-color-scheme: dark)';
/** Matches --nett-canvas per theme (tokens.css); used for the browser chrome colour. */
export const THEME_COLORS: Record<ResolvedTheme, string> = { light: '#f4f7f5', dark: '#0a130e' };

export function parsePreference(value: string | null | undefined): ThemePreference {
  return value === 'light' || value === 'dark' ? value : 'system';
}

export function resolveTheme(preference: ThemePreference, systemDark: boolean): ResolvedTheme {
  if (preference === 'system') return systemDark ? 'dark' : 'light';
  return preference;
}

/** Runs in <head> before first paint: sets data-theme and never throws. */
export const THEME_SCRIPT = `(function(){var d=document.documentElement;try{var p=localStorage.getItem(${JSON.stringify(
  THEME_STORAGE_KEY,
)});var dark=p==="dark"||(p!=="light"&&window.matchMedia(${JSON.stringify(DARK_QUERY)}).matches);d.dataset.theme=dark?"dark":"light";}catch(e){d.dataset.theme="light";}})();`;
