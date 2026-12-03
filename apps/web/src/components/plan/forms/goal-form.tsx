'use client';
import { useCallback, useState } from 'react';
import type { ChangeEvent } from 'react';
import { AmountField } from '@/components/nett/amount-field';
import { Button } from '@/components/ui/button';
import { Field, FieldError, FieldLabel } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { scaledField } from '@/lib/plan/decimal';
import { parsePercent } from '@/lib/plan/format';
import { useSetPlan } from '@/lib/plan/use-set-plan';
import { ChoiceToggle } from './choice-toggle';
import { PercentField } from './percent-field';

type TargetMode = 'fixed' | 'per_unit';
const MODES: readonly { value: TargetMode; label: string }[] = [
  { value: 'fixed', label: 'A fixed amount' },
  { value: 'per_unit', label: 'Price per unit' },
];

/** A goal: a fixed target, or a moving one (price per unit x quantity), optionally only a deposit share. */
export function GoalForm() {
  const { save, pending } = useSetPlan();
  const [name, setName] = useState('');
  const [mode, setMode] = useState<TargetMode>('fixed');
  const [target, setTarget] = useState<number | null>(null);
  const [unitLabel, setUnitLabel] = useState('');
  const [unitPrice, setUnitPrice] = useState<number | null>(null);
  const [quantity, setQuantity] = useState('');
  const [deposit, setDeposit] = useState('');
  const { value: quantityMilli, refusal: quantityRefusal } = scaledField(quantity, 3);
  const depositBps = deposit.trim() === '' ? null : parsePercent(deposit);
  const ready =
    name.trim() !== '' &&
    (deposit.trim() === '' || depositBps !== null) &&
    (mode === 'fixed'
      ? target !== null
      : unitPrice !== null && quantityMilli !== null && unitLabel.trim() !== '');

  const handleName = useCallback((e: ChangeEvent<HTMLInputElement>) => {
    setName(e.currentTarget.value);
  }, []);
  const handleUnit = useCallback((e: ChangeEvent<HTMLInputElement>) => {
    setUnitLabel(e.currentTarget.value);
  }, []);
  const handleQuantity = useCallback((e: ChangeEvent<HTMLInputElement>) => {
    setQuantity(e.currentTarget.value);
  }, []);
  const handleDeposit = useCallback((e: ChangeEvent<HTMLInputElement>) => {
    setDeposit(e.currentTarget.value);
  }, []);
  const handleSave = useCallback(() => {
    if (!ready) return;
    const base = { name: name.trim(), depositBps };
    const goal =
      mode === 'fixed'
        ? { ...base, targetMode: mode, targetMinor: target ?? 0 }
        : {
            ...base,
            targetMode: mode,
            unitLabel: unitLabel.trim(),
            unitPriceMinor: unitPrice ?? 0,
            quantityMilli: quantityMilli ?? 0,
          };
    save({ section: 'goal', goal }, `Added ${base.name}`);
  }, [depositBps, mode, name, quantityMilli, ready, save, target, unitLabel, unitPrice]);

  return (
    <form action={handleSave} className="flex flex-col gap-5">
      <Field>
        <FieldLabel htmlFor="goal-name">Goal name</FieldLabel>
        <Input
          id="goal-name"
          value={name}
          onChange={handleName}
          placeholder="Land in Kandy"
          autoComplete="off"
        />
      </Field>
      <ChoiceToggle label="Target" options={MODES} value={mode} onChange={setMode} />
      {mode === 'fixed' ? (
        <AmountField label="Target amount" onValueChange={setTarget} />
      ) : (
        <div className="grid gap-4 sm:grid-cols-2">
          <Field>
            <FieldLabel htmlFor="goal-unit">Unit</FieldLabel>
            <Input
              id="goal-unit"
              value={unitLabel}
              onChange={handleUnit}
              placeholder="perch"
              autoComplete="off"
            />
          </Field>
          <Field data-invalid={quantity !== '' && quantityMilli === null}>
            <FieldLabel htmlFor="goal-quantity">How many</FieldLabel>
            <Input
              id="goal-quantity"
              value={quantity}
              onChange={handleQuantity}
              inputMode="decimal"
              placeholder="15"
            />
            {quantityRefusal === null ? null : <FieldError>{quantityRefusal}</FieldError>}
          </Field>
          <AmountField label="Price per unit" onValueChange={setUnitPrice} className="sm:col-span-2" />
        </div>
      )}
      <PercentField
        id="goal-deposit"
        label="Deposit share (optional)"
        value={deposit}
        valid={deposit.trim() === '' || depositBps !== null}
        onChange={handleDeposit}
        hint="Saving for a deposit only? Enter it, like 25. The target becomes that share of the price."
      />
      <Button type="submit" size="lg" disabled={pending || !ready} aria-busy={pending}>
        Save goal
      </Button>
    </form>
  );
}
