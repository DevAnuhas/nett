'use client';
import { useCallback, useState } from 'react';
import { AmountField } from '@/components/nett/amount-field';
import { Button } from '@/components/ui/button';
import { useHydrated } from '@/lib/use-hydrated';

interface CashCountFormProps {
  disabled: boolean;
  onCount: (countedMinor: number) => void;
}

/** "How much cash do you have?" answered with an exact amount. Questions and the Cash account share it. */
export function CashCountForm({ disabled, onCount }: CashCountFormProps) {
  const hydrated = useHydrated();
  const [minor, setMinor] = useState<number | null>(null);
  const handleSave = useCallback(() => {
    if (minor !== null) onCount(minor);
  }, [minor, onCount]);
  return (
    <form action={handleSave} className="flex flex-col gap-3">
      <AmountField
        label="Cash you have"
        onValueChange={setMinor}
        hint="Count notes and coins in your wallet."
      />
      <Button type="submit" disabled={disabled || minor === null || !hydrated} aria-busy={!hydrated}>
        Save count
      </Button>
    </form>
  );
}
