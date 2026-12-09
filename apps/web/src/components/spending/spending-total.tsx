import type { Money } from '@nett/core/types.ts';
import { Amount } from '@/components/nett/amount';
import { NameAmountRow } from '@/components/nett/name-amount-row';

interface SpendingTotalProps {
  label: string;
  /** "25 Nov – 2 Dec". */
  period: string;
  total: Money;
}

/**
 * What was spent in the period, large. An eight-digit total at this size outgrows a 320 px phone
 * beside its label, so it moves under the label instead of running off the screen.
 */
export function SpendingTotal({ label, period, total }: SpendingTotalProps) {
  return (
    <NameAmountRow className="border-b pb-4">
      <div className="flex flex-col">
        <span className="text-muted-foreground">{label}</span>
        <span className="text-sm text-subtle">{period}</span>
      </div>
      <Amount value={total} size="3xl" />
    </NameAmountRow>
  );
}
