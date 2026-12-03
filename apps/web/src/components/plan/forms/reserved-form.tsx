'use client';
import { useCallback, useState } from 'react';
import type { Money } from '@nett/core/types.ts';
import { AmountField } from '@/components/nett/amount-field';
import { Button } from '@/components/ui/button';
import { useSetPlan } from '@/lib/plan/use-set-plan';

export function ReservedForm({ reserved }: { reserved: Money }) {
  const { save, pending } = useSetPlan();
  const [minor, setMinor] = useState<number | null>(reserved.minor);
  const handleSave = useCallback(() => {
    if (minor !== null) save({ section: 'reserved', amountMinor: minor }, 'Reserved amount saved');
  }, [minor, save]);
  return (
    <form action={handleSave} className="flex flex-col gap-5">
      <AmountField
        label="Reserved each cycle"
        defaultMinor={reserved.minor}
        onValueChange={setMinor}
        hint="Rent, school fees and other bills. Set aside on payday, before Safe to spend."
      />
      <Button type="submit" size="lg" disabled={pending || minor === null} aria-busy={pending}>
        Save reserved amount
      </Button>
    </form>
  );
}
