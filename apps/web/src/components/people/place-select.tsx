'use client';
import { useMemo } from 'react';
import { Select } from '@/components/nett/select';
import type { PlaceOption } from '@/lib/data/types';

interface PlaceSelectProps {
  label: string;
  places: readonly PlaceOption[];
  value: string | null;
  onChange: (id: string) => void;
  placeholder?: string;
}

/** A labelled choice of places (accounts, categories, people): [combobox] named by the label. */
export function PlaceSelect({ label, places, value, onChange, placeholder }: PlaceSelectProps) {
  const options = useMemo(() => places.map((p) => ({ value: p.id, label: p.name })), [places]);
  return (
    <Select
      label={label}
      options={options}
      value={value}
      onValueChange={onChange}
      placeholder={placeholder}
    />
  );
}
