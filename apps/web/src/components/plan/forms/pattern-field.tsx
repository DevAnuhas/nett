'use client';
import { useCallback } from 'react';
import type { ChangeEvent } from 'react';
import { Field, FieldDescription, FieldError, FieldLabel } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { describedBy } from '@/lib/aria';

interface PatternFieldProps {
  id: string;
  label: string;
  value: string;
  placeholder: string;
  hint: string;
  /** What is wrong with it, or null. */
  problem?: string | null;
  onChange: (value: string) => void;
}

/** Part of an SMS or statement description, shown in capitals as banks write it (the server normalises it). */
export function PatternField({
  id,
  label,
  value,
  placeholder,
  hint,
  problem = null,
  onChange,
}: PatternFieldProps) {
  const handleChange = useCallback(
    (event: ChangeEvent<HTMLInputElement>) => {
      onChange(event.currentTarget.value);
    },
    [onChange],
  );
  return (
    <Field data-invalid={problem !== null}>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      <Input
        id={id}
        value={value}
        onChange={handleChange}
        placeholder={placeholder}
        autoComplete="off"
        aria-invalid={problem !== null}
        aria-describedby={describedBy(`${id}-hint`, problem !== null && `${id}-error`)}
        className="uppercase placeholder:normal-case"
      />
      <FieldDescription id={`${id}-hint`}>{hint}</FieldDescription>
      {problem === null ? null : <FieldError id={`${id}-error`}>{problem}</FieldError>}
    </Field>
  );
}
