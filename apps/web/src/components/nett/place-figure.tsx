import type { AccountSummary } from '@nett/server/contracts.ts';
import { balanceIsEstimated, balanceIsKnown } from '@/lib/format/account';
import { cn } from '@/lib/utils';
import { Amount } from './amount';
import type { AmountSize } from './amount';

/** The figure slot of a place no statement anchors (owner, 9 Dec 2026, N6; the iPhone app's words). */
export const UNKNOWN_BALANCE = 'Balance unknown';

interface PlaceFigureProps {
  account: Pick<AccountSummary, 'balances' | 'verification'>;
  /** Size of a real balance. */
  size: AmountSize;
  /** So a row can be described by its figure. */
  id?: string;
  className?: string;
}

/**
 * A place's balance (one line per currency), or "Balance unknown", muted, when nothing anchors it
 * (no statement, no starting balance). Never its SMS movement: a signed movement in the figure
 * slot read as a negative balance. The movement is UnknownBalanceNote, on a line of its own.
 */
export function PlaceFigure({ account, size, id, className }: PlaceFigureProps) {
  if (!balanceIsKnown(account)) {
    return (
      <span id={id} className={cn('text-base text-muted-foreground', className)}>
        {UNKNOWN_BALANCE}
      </span>
    );
  }
  const estimated = balanceIsEstimated(account);
  return (
    <span id={id} className={cn('flex flex-col items-end', className)}>
      {account.balances.map((balance) => (
        <Amount key={balance.currency} value={balance} estimated={estimated} size={size} />
      ))}
    </span>
  );
}
