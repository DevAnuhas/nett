'use client';
import { useCallback, useId, useState, useTransition } from 'react';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import type { ActionResult } from '@/lib/data/result';
import { useHydrated } from '@/lib/use-hydrated';

interface SpendingMoneySwitchProps {
  accountId: string;
  /** Read with the label, so each row's switch says which account it is. */
  accountName: string;
  checked: boolean;
  onChange: (accountId: string, isSpendable: boolean) => Promise<ActionResult<unknown>>;
}

/**
 * Whether a bank account or wallet is spending money (D-129): only those count toward Safe to
 * spend. The iPhone app's words ("Counts toward Safe to spend"). The switch moves at once and goes
 * back, with the reason (tied to it), when the change is refused. It stays enabled while it saves,
 * so keyboard focus stays on it, and takes no second change until the first is answered.
 */
export function SpendingMoneySwitch({ accountId, accountName, checked, onChange }: SpendingMoneySwitchProps) {
  const id = useId();
  const errorId = useId();
  const hydrated = useHydrated();
  const [on, setOn] = useState(checked);
  // A new setting from the server (Plan switching a savings account off, another device) wins.
  const [shown, setShown] = useState(checked);
  if (checked !== shown) {
    setShown(checked);
    setOn(checked);
  }
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const handleChange = useCallback(
    (next: boolean) => {
      // One change at a time; the switch stays enabled (and keeps keyboard focus) while it saves.
      if (pending) return;
      setOn(next);
      setError(null);
      startTransition(async () => {
        const result = await onChange(accountId, next);
        if (!result.ok) {
          setOn(!next);
          setError(result.error.message);
        }
      });
    },
    [accountId, onChange, pending],
  );
  return (
    <div className="flex flex-col gap-1">
      <div className="flex items-center justify-between gap-4">
        <Label htmlFor={id} className="cursor-pointer text-sm font-normal text-muted-foreground">
          Counts toward Safe to spend<span className="sr-only">{` for ${accountName}`}</span>
        </Label>
        <Switch
          id={id}
          size="lg"
          checked={on}
          onCheckedChange={handleChange}
          disabled={!hydrated}
          aria-busy={!hydrated || pending}
          aria-invalid={error !== null}
          aria-describedby={error === null ? undefined : errorId}
        />
      </div>
      {error === null ? null : (
        <p id={errorId} role="alert" className="text-sm font-medium text-attention">
          {error}
        </p>
      )}
    </div>
  );
}
