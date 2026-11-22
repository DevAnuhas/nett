'use client';
import { useCallback, useState } from 'react';
import type { ChangeEvent } from 'react';
import type { PlanView } from '@nett/server/contracts.ts';
import { AmountField } from '@/components/nett/amount-field';
import { PlaceSelect } from '@/components/people/place-select';
import { Button } from '@/components/ui/button';
import type { PlaceOption } from '@/lib/data/types';
import { formatBps, parsePercent } from '@/lib/plan/format';
import { useSetPlan } from '@/lib/plan/use-set-plan';
import { ChoiceToggle } from './choice-toggle';
import { PercentField } from './percent-field';

type Mode = PlanView['savings']['mode'];
const MODES: readonly { value: Mode; label: string }[] = [
  { value: 'none', label: 'None' },
  { value: 'fixed', label: 'Fixed amount' },
  { value: 'percent', label: 'Percent' },
];

function valueFor(mode: Mode, fixed: number | null, bps: number | null): number | null {
  if (mode === 'none') return 0;
  return mode === 'fixed' ? fixed : bps;
}

/** What moves to savings on payday, and between which accounts. */
export function SavingsForm({
  savings,
  accounts,
}: {
  savings: PlanView['savings'];
  accounts: PlaceOption[];
}) {
  const { save, pending } = useSetPlan();
  const [mode, setMode] = useState<Mode>(savings.mode);
  const [fixed, setFixed] = useState<number | null>(savings.mode === 'fixed' ? savings.value : null);
  const [percent, setPercent] = useState(
    savings.mode === 'percent' ? formatBps(savings.value).replace('%', '') : '20',
  );
  const [from, setFrom] = useState(savings.fromAccountId);
  const [to, setTo] = useState(savings.toAccountId);
  const bps = parsePercent(percent);
  const value = valueFor(mode, fixed, bps);

  const handlePercent = useCallback((event: ChangeEvent<HTMLInputElement>) => {
    setPercent(event.currentTarget.value);
  }, []);
  const handleSave = useCallback(() => {
    if (value === null) return;
    save(
      { section: 'savings', mode, value, fromAccountId: from ?? undefined, toAccountId: to ?? undefined },
      'Savings plan saved',
    );
  }, [from, mode, save, to, value]);

  return (
    <form action={handleSave} className="flex flex-col gap-5">
      <ChoiceToggle label="Savings on payday" options={MODES} value={mode} onChange={setMode} />
      {mode === 'fixed' ? (
        <AmountField label="Amount each payday" defaultMinor={fixed} onValueChange={setFixed} />
      ) : null}
      {mode === 'percent' ? (
        <PercentField
          id="savings-percent"
          label="Percent of each payday"
          value={percent}
          valid={bps !== null}
          onChange={handlePercent}
        />
      ) : null}
      {mode === 'none' ? null : (
        <div className="grid gap-4 sm:grid-cols-2">
          <PlaceSelect
            id="savings-from"
            label="Move from"
            places={accounts}
            value={from}
            onChange={setFrom}
          />
          <PlaceSelect id="savings-to" label="Move to" places={accounts} value={to} onChange={setTo} />
        </div>
      )}
      <Button type="submit" size="lg" disabled={pending || value === null} aria-busy={pending}>
        Save savings plan
      </Button>
    </form>
  );
}
