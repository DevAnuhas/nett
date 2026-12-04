'use client';
import { useCallback } from 'react';
import type { ChangeEvent } from 'react';
import { Field, FieldLabel } from '@/components/ui/field';
import { Input } from '@/components/ui/input';

interface PlanNameFieldProps {
  id: string;
  label: string;
  value: string;
  placeholder: string;
  onChange: (value: string) => void;
}

/** The name of what a Plan form adds or edits: up to 80 characters, as the server keeps. */
export function PlanNameField({ id, label, value, placeholder, onChange }: PlanNameFieldProps) {
  const handleChange = useCallback(
    (event: ChangeEvent<HTMLInputElement>) => {
      onChange(event.currentTarget.value);
    },
    [onChange],
  );
  return (
    <Field>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      <Input
        id={id}
        value={value}
        onChange={handleChange}
        placeholder={placeholder}
        maxLength={80}
        autoComplete="off"
      />
    </Field>
  );
}
