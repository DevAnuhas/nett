'use client';
import { useId } from 'react';
import type { ChangeEvent } from 'react';
import { Field, FieldError, FieldLabel } from '@/components/ui/field';
import { Input } from '@/components/ui/input';

interface EmailFieldProps {
  value: string;
  onChange: (event: ChangeEvent<HTMLInputElement>) => void;
  /** Why the address was refused, or null: shown, announced, and read with the field. */
  error: string | null;
}

/** Sign-in's email address, with passkey autofill, and why it was refused, tied to it. */
export function EmailField({ value, onChange, error }: EmailFieldProps) {
  const errorId = useId();
  return (
    <Field data-invalid={error !== null}>
      <FieldLabel htmlFor="email">Email</FieldLabel>
      <Input
        id="email"
        name="email"
        type="email"
        inputMode="email"
        autoComplete="username webauthn"
        placeholder="you@example.com"
        value={value}
        onChange={onChange}
        required
        aria-invalid={error !== null}
        aria-describedby={error === null ? undefined : errorId}
      />
      {error === null ? null : <FieldError id={errorId}>{error}</FieldError>}
    </Field>
  );
}
