'use client';
import { useThemePreference } from '@/lib/theme/use-theme-preference';

/** Keeps data-theme in step with the OS (when following it) and with other tabs. Renders nothing. */
export function ThemeSync() {
  useThemePreference();
  return null;
}
