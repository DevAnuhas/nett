'use client';
import { useId } from 'react';
import type { ChangeEvent } from 'react';
import { formatMoney } from '@nett/core/money.ts';
import { Field, FieldDescription, FieldLabel } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import type { EntryDirection } from '@/lib/entries/entry-form';
import type { FastAdd } from '@/lib/entries/fast-add';

interface FastAddAmountProps {
  text: string;
  parsed: FastAdd;
  /** The chosen place's currency: the amount is read and shown in it. */
  currency: string;
  direction: EntryDirection;
  onText: (event: ChangeEvent<HTMLInputElement>) => void;
}

const EXAMPLE: Record<EntryDirection, string> = { out: '850 lunch', in: '50000 salary' };

/** One field for "850 lunch", with the exact amount it understood read back underneath. */
export function FastAddAmount({ text, parsed, currency, direction, onText }: FastAddAmountProps) {
  const readbackId = useId();
  return (
    <Field>
      <FieldLabel htmlFor="fast-add-text">Amount and what for</FieldLabel>
      <Input
        id="fast-add-text"
        value={text}
        onChange={onText}
        placeholder={EXAMPLE[direction]}
        autoComplete="off"
        enterKeyHint="done"
        aria-describedby={readbackId}
        className="nett-amount text-lg pointer-coarse:text-lg"
      />
      <FieldDescription id={readbackId} aria-live="polite">
        {parsed.minor === null
          ? `Start with the amount, like ${EXAMPLE[direction]}.`
          : `${formatMoney({ minor: parsed.minor, currency })}${parsed.description === '' ? '' : `, ${parsed.description}`}`}
      </FieldDescription>
    </Field>
  );
}
