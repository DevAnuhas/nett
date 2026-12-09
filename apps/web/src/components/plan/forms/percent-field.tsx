'use client';
import type { ChangeEvent } from 'react';
import { Field, FieldDescription, FieldLabel } from '@/components/ui/field';
import { Input } from '@/components/ui/input';

interface PercentFieldProps {
  id: string;
  label: string;
  value: string;
  valid: boolean;
  onChange: (event: ChangeEvent<HTMLInputElement>) => void;
  hint?: string;
}

/** A percent typed as 20 or 25.5; validated by the caller (parsePercent). */
export function PercentField({ id, label, value, valid, onChange, hint }: PercentFieldProps) {
  return (
    <Field data-invalid={!valid}>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      <Input
        id={id}
        value={value}
        onChange={onChange}
        inputMode="decimal"
        aria-invalid={!valid}
        aria-describedby={hint === undefined ? undefined : `${id}-hint`}
        className="nett-amount"
      />
      {hint === undefined ? null : <FieldDescription id={`${id}-hint`}>{hint}</FieldDescription>}
    </Field>
  );
}
