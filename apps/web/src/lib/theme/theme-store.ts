'use client';
/** Client store for the theme preference (useSyncExternalStore). Applies data-theme and chrome colour. */
import { DARK_QUERY, parsePreference, resolveTheme, THEME_COLORS, THEME_STORAGE_KEY } from './theme';
import type { ThemePreference } from './theme';

const listeners = new Set<() => void>();

function readStored(): ThemePreference {
  try {
    return parsePreference(localStorage.getItem(THEME_STORAGE_KEY));
  } catch {
    return 'system';
  }
}

function systemDark(): boolean {
  return globalThis.matchMedia(DARK_QUERY).matches;
}

function apply(preference: ThemePreference): void {
  const resolved = resolveTheme(preference, systemDark());
  document.documentElement.dataset.theme = resolved;
  for (const meta of document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]')) {
    meta.content = THEME_COLORS[resolved];
  }
}

function notify(): void {
  apply(readStored());
  for (const listener of listeners) listener();
}

export function subscribeTheme(listener: () => void): () => void {
  listeners.add(listener);
  const query = globalThis.matchMedia(DARK_QUERY);
  query.addEventListener('change', notify);
  globalThis.addEventListener('storage', notify);
  return () => {
    listeners.delete(listener);
    query.removeEventListener('change', notify);
    globalThis.removeEventListener('storage', notify);
  };
}

export function getThemePreference(): ThemePreference {
  return readStored();
}

export function getServerThemePreference(): ThemePreference {
  return 'system';
}

export function setThemePreference(preference: ThemePreference): void {
  try {
    if (preference === 'system') localStorage.removeItem(THEME_STORAGE_KEY);
    else localStorage.setItem(THEME_STORAGE_KEY, preference);
  } catch {
    // Storage blocked (private mode): the choice still applies for this page view.
  }
  apply(preference);
  for (const listener of listeners) listener();
}
