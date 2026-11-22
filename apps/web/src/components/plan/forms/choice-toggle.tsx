'use client';
import { useCallback } from 'react';
import { Segmented, SegmentedItem } from '@/components/nett/segmented';

interface ChoiceToggleProps<T extends string> {
  label: string;
  options: readonly { value: T; label: string }[];
  value: T;
  onChange: (value: T) => void;
}

/** Segmented single choice over typed values: maps the picked string back to its option. */
export function ChoiceToggle<T extends string>({ label, options, value, onChange }: ChoiceToggleProps<T>) {
  const handleChange = useCallback(
    (next: string) => {
      const picked = options.find((o) => o.value === next);
      if (picked !== undefined) onChange(picked.value);
    },
    [onChange, options],
  );
  return (
    <Segmented label={label} value={value} onValueChange={handleChange}>
      {options.map((o) => (
        <SegmentedItem key={o.value} value={o.value}>
          {o.label}
        </SegmentedItem>
      ))}
    </Segmented>
  );
}
