'use client';
import { useCallback, useState } from 'react';
import { AmountField } from '@/components/nett/amount-field';
import { Button } from '@/components/ui/button';

interface CashCountFormProps {
  optionId: string;
  disabled: boolean;
  onCount: (optionId: string, countedMinor: number) => void;
}

/** "How much cash do you have?" answered with an exact amount. */
export function CashCountForm({ optionId, disabled, onCount }: CashCountFormProps) {
  const [minor, setMinor] = useState<number | null>(null);
  const handleSave = useCallback(() => {
    if (minor !== null) onCount(optionId, minor);
  }, [minor, onCount, optionId]);
  return (
    <form action={handleSave} className="flex flex-col gap-3">
      <AmountField
        label="Cash you have now"
        onValueChange={setMinor}
        hint="Count notes and coins in your wallet."
      />
      <Button type="submit" disabled={disabled || minor === null}>
        Save count
      </Button>
    </form>
  );
}
