'use client';
import { Field, FieldLabel } from '@/components/ui/field';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import type { PlaceOption } from '@/lib/data/types';

interface PlaceSelectProps {
  id: string;
  label: string;
  places: readonly PlaceOption[];
  value: string | null;
  onChange: (id: string) => void;
  placeholder?: string;
}

/** A labelled select of places (accounts, categories, people). Its accessible name is the label. */
export function PlaceSelect({ id, label, places, value, onChange, placeholder }: PlaceSelectProps) {
  return (
    <Field>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      <Select value={value ?? undefined} onValueChange={onChange}>
        <SelectTrigger id={id} className="w-full">
          <SelectValue placeholder={placeholder ?? 'Choose'} />
        </SelectTrigger>
        <SelectContent>
          {places.map((p) => (
            <SelectItem key={p.id} value={p.id}>
              {p.name}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </Field>
  );
}
