'use client';
import { useCallback } from 'react';
import { Segmented, SegmentedItem } from '@/components/nett/segmented';
import { parsePreference } from '@/lib/theme/theme';
import { setThemePreference } from '@/lib/theme/theme-store';
import { useThemePreference } from '@/lib/theme/use-theme-preference';

/** System / Light / Dark, as a segmented control. Stored on this device only. */
export function ThemeSwitcher({ className }: { className?: string }) {
  const preference = useThemePreference();
  const handleChange = useCallback((value: string) => {
    setThemePreference(parsePreference(value));
  }, []);
  return (
    <Segmented label="Appearance" value={preference} onValueChange={handleChange} className={className}>
      <SegmentedItem value="system">System</SegmentedItem>
      <SegmentedItem value="light">Light</SegmentedItem>
      <SegmentedItem value="dark">Dark</SegmentedItem>
    </Segmented>
  );
}
