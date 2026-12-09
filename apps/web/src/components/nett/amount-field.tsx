'use client';
import { useCallback, useId, useState } from 'react';
import type { ChangeEvent } from 'react';
import type { Currency, Minor } from '@nett/core/types.ts';
import { Field, FieldDescription, FieldError, FieldLabel } from '@/components/ui/field';
import { InputGroup, InputGroupAddon, InputGroupInput, InputGroupText } from '@/components/ui/input-group';
import { formatPlain } from '@nett/core/money.ts';
import { describedBy } from '@/lib/aria';
import { parseAmountInput } from '@/lib/format/amount-input';

interface AmountFieldProps {
  label: string;
  currency?: Currency;
  /** Form field carrying the exact minor units. */
  name?: string;
  defaultText?: string;
  /** Prefill from exact minor units (formatted without a symbol). */
  defaultMinor?: number | null;
  onValueChange?: (minor: Minor | null) => void;
  hint?: string;
  /** What an empty field means ("Varies", "No budget"); '0.00' by default. */
  placeholder?: string;
  required?: boolean;
  autoFocus?: boolean;
  className?: string;
}

const PREFIX: Record<string, string> = { LKR: 'Rs', USD: '$', EUR: '€', GBP: '£' };

/** Amount input: decimal keypad, currency prefix, validated on blur, submits minor units. */
export function AmountField({
  label,
  currency = 'LKR',
  name,
  defaultText = '',
  defaultMinor = null,
  onValueChange,
  hint,
  placeholder = '0.00',
  required,
  autoFocus,
  className,
}: AmountFieldProps) {
  const id = useId();
  const hintId = `${id}-hint`;
  const errorId = `${id}-error`;
  const [text, setText] = useState(defaultMinor === null ? defaultText : formatPlain(defaultMinor, currency));
  const [error, setError] = useState<string | null>(null);
  const parsed = parseAmountInput(text, currency);

  const handleChange = useCallback(
    (event: ChangeEvent<HTMLInputElement>) => {
      const next = event.currentTarget.value;
      setText(next);
      const result = parseAmountInput(next, currency);
      if (result.ok) {
        setError(null);
        onValueChange?.(result.minor);
      } else {
        onValueChange?.(null);
      }
    },
    [currency, onValueChange],
  );

  const handleBlur = useCallback(() => {
    const result = parseAmountInput(text, currency);
    setError(result.ok ? null : result.error);
  }, [currency, text]);

  return (
    <Field data-invalid={error !== null} className={className}>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      <InputGroup>
        <InputGroupAddon>
          <InputGroupText>{PREFIX[currency] ?? currency}</InputGroupText>
        </InputGroupAddon>
        <InputGroupInput
          id={id}
          value={text}
          onChange={handleChange}
          onBlur={handleBlur}
          inputMode="decimal"
          autoComplete="off"
          placeholder={placeholder}
          required={required}
          // oxlint-disable-next-line jsx-a11y/no-autofocus -- forwarded; set only where entering the amount is the sheet's single purpose
          autoFocus={autoFocus}
          aria-invalid={error !== null}
          aria-describedby={describedBy(hint !== undefined && hintId, error !== null && errorId)}
          className="nett-amount text-lg font-medium pointer-coarse:text-lg"
        />
      </InputGroup>
      {hint === undefined ? null : <FieldDescription id={hintId}>{hint}</FieldDescription>}
      {error === null ? null : <FieldError id={errorId}>{error}</FieldError>}
      {name === undefined ? null : (
        <input
          type="hidden"
          name={name}
          value={parsed.ok && parsed.minor !== null ? String(parsed.minor) : ''}
        />
      )}
    </Field>
  );
}
