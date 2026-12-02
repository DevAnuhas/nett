'use client';
import type { ChangeEvent } from 'react';
import { formatMoney } from '@nett/core/money.ts';
import { Field, FieldDescription, FieldLabel } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import type { FastAdd } from '@/lib/entries/fast-add';

interface FastAddAmountProps {
  text: string;
  parsed: FastAdd;
  onText: (event: ChangeEvent<HTMLInputElement>) => void;
}

/** One field for "850 lunch", with the exact amount it understood read back underneath. */
export function FastAddAmount({ text, parsed, onText }: FastAddAmountProps) {
  return (
    <Field>
      <FieldLabel htmlFor="fast-add-text">Amount and what for</FieldLabel>
      <Input
        id="fast-add-text"
        value={text}
        onChange={onText}
        placeholder="850 lunch"
        autoComplete="off"
        enterKeyHint="done"
        className="nett-amount text-lg pointer-coarse:text-lg"
      />
      <FieldDescription aria-live="polite">
        {parsed.minor === null
          ? 'Start with the amount, like 850 lunch.'
          : `${formatMoney({ minor: parsed.minor, currency: 'LKR' })}${parsed.description === '' ? '' : `, ${parsed.description}`}`}
      </FieldDescription>
    </Field>
  );
}
