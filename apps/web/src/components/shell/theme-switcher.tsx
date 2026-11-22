'use client';
import { useCallback } from 'react';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { parsePreference } from '@/lib/theme/theme';
import { setThemePreference } from '@/lib/theme/theme-store';
import { useThemePreference } from '@/lib/theme/use-theme-preference';

/** System / Light / Dark, as a segmented control. Stored on this device only. */
export function ThemeSwitcher({ className }: { className?: string }) {
  const preference = useThemePreference();
  const handleChange = useCallback((value: string) => {
    // Radix sends '' when the active item is pressed again; keep the current choice then.
    if (value !== '') setThemePreference(parsePreference(value));
  }, []);
  return (
    <ToggleGroup
      type="single"
      value={preference}
      onValueChange={handleChange}
      aria-label="Appearance"
      spacing={0}
      className={className ?? 'w-full rounded-md bg-muted p-0.5'}
    >
      <ToggleGroupItem value="system" className="flex-1">
        System
      </ToggleGroupItem>
      <ToggleGroupItem value="light" className="flex-1">
        Light
      </ToggleGroupItem>
      <ToggleGroupItem value="dark" className="flex-1">
        Dark
      </ToggleGroupItem>
    </ToggleGroup>
  );
}
