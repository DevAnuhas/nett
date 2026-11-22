'use client';
import { useCallback } from 'react';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';

interface ChoiceToggleProps<T extends string> {
  label: string;
  options: readonly { value: T; label: string }[];
  value: T;
  onChange: (value: T) => void;
}

/** Segmented single choice. Ignores Radix's empty value when the active item is pressed again. */
export function ChoiceToggle<T extends string>({ label, options, value, onChange }: ChoiceToggleProps<T>) {
  const handleChange = useCallback(
    (next: string) => {
      const picked = options.find((o) => o.value === next);
      if (picked !== undefined) onChange(picked.value);
    },
    [onChange, options],
  );
  return (
    <ToggleGroup
      type="single"
      value={value}
      onValueChange={handleChange}
      aria-label={label}
      spacing={0}
      className="w-full rounded-md bg-muted p-0.5"
    >
      {options.map((o) => (
        <ToggleGroupItem key={o.value} value={o.value} className="flex-1">
          {o.label}
        </ToggleGroupItem>
      ))}
    </ToggleGroup>
  );
}
