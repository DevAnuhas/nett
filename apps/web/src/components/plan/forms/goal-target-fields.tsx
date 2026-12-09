'use client';
import { useCallback, useId } from 'react';
import type { ChangeEvent } from 'react';
import { AmountField } from '@/components/nett/amount-field';
import { Field, FieldError, FieldLabel } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { QUANTITY, scaledField } from '@/lib/plan/decimal';
import type { GoalFields } from '@/lib/plan/edit';
import { ChoiceToggle } from './choice-toggle';

type TargetMode = GoalFields['mode'];
const MODES: readonly { value: TargetMode; label: string }[] = [
  { value: 'fixed', label: 'A fixed amount' },
  { value: 'per_unit', label: 'Price per unit' },
];

interface GoalTargetFieldsProps {
  fields: GoalFields;
  /** The goal's own currency when editing; the base currency for a new goal. */
  currency?: string;
  onPatch: (change: Partial<GoalFields>) => void;
}

/** "Target": a fixed amount, or a unit, how many and the price per unit (the target moves with it). */
export function GoalTargetFields({ fields, currency, onPatch }: GoalTargetFieldsProps) {
  const { refusal } = scaledField(fields.quantity, QUANTITY);
  const quantityErrorId = useId();
  const handleMode = useCallback(
    (mode: TargetMode) => {
      onPatch({ mode });
    },
    [onPatch],
  );
  const handleTarget = useCallback(
    (targetMinor: number | null) => {
      onPatch({ targetMinor });
    },
    [onPatch],
  );
  const handleUnit = useCallback(
    (event: ChangeEvent<HTMLInputElement>) => {
      onPatch({ unitLabel: event.currentTarget.value });
    },
    [onPatch],
  );
  const handleQuantity = useCallback(
    (event: ChangeEvent<HTMLInputElement>) => {
      onPatch({ quantity: event.currentTarget.value });
    },
    [onPatch],
  );
  const handlePrice = useCallback(
    (unitPriceMinor: number | null) => {
      onPatch({ unitPriceMinor });
    },
    [onPatch],
  );
  return (
    <>
      <ChoiceToggle label="Target" options={MODES} value={fields.mode} onChange={handleMode} />
      {fields.mode === 'fixed' ? (
        <AmountField
          label="Target amount"
          currency={currency}
          defaultMinor={fields.targetMinor}
          onValueChange={handleTarget}
        />
      ) : (
        <div className="grid gap-4 sm:grid-cols-2">
          <Field>
            <FieldLabel htmlFor="goal-unit">Unit</FieldLabel>
            <Input
              id="goal-unit"
              value={fields.unitLabel}
              onChange={handleUnit}
              placeholder="perch"
              maxLength={20}
              autoComplete="off"
            />
          </Field>
          {/* Marked wrong only with the reason, read with the field. */}
          <Field data-invalid={refusal !== null}>
            <FieldLabel htmlFor="goal-quantity">How many</FieldLabel>
            <Input
              id="goal-quantity"
              value={fields.quantity}
              onChange={handleQuantity}
              inputMode="decimal"
              placeholder="15"
              aria-invalid={refusal !== null}
              aria-describedby={refusal === null ? undefined : quantityErrorId}
            />
            {refusal === null ? null : <FieldError id={quantityErrorId}>{refusal}</FieldError>}
          </Field>
          <AmountField
            label="Price per unit"
            currency={currency}
            defaultMinor={fields.unitPriceMinor}
            onValueChange={handlePrice}
            className="sm:col-span-2"
          />
        </div>
      )}
    </>
  );
}
