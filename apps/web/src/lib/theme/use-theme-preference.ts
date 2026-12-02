'use client';
import { useSyncExternalStore } from 'react';
import type { ThemePreference } from './theme';
import { getServerThemePreference, getThemePreference, subscribeTheme } from './theme-store';

export function useThemePreference(): ThemePreference {
  return useSyncExternalStore(subscribeTheme, getThemePreference, getServerThemePreference);
}
