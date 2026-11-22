import type { AccountSummary } from '@nett/server/contracts.ts';
import { balanceIsEstimated, balanceIsKnown, movementSince } from '@/lib/format/account';
import { Amount } from './amount';
import type { AmountSize } from './amount';

interface PlaceFigureProps {
  account: Pick<AccountSummary, 'balances' | 'verification'>;
  today: string;
  /** Size of a real balance. Movement is always smaller: it must not read as a balance. */
  size: AmountSize;
}

/**
 * A place's balance, or, when nothing anchors it (no statement, no starting balance), its SMS
 * movement: signed, smaller, muted, "since 3 Nov". Never a precise figure posing as a balance.
 */
export function PlaceFigure({ account, today, size }: PlaceFigureProps) {
  const v = account.verification;
  if (v === null || balanceIsKnown(account)) {
    const estimated = balanceIsEstimated(account);
    return (
      <span className="flex shrink-0 flex-col items-end">
        {account.balances.map((balance) => (
          <Amount key={balance.currency} value={balance} estimated={estimated} size={size} />
        ))}
      </span>
    );
  }
  const since = movementSince(v, today);
  if (since === null) return <span className="shrink-0 text-sm text-subtle">Nothing tracked yet</span>;
  return (
    <span className="flex shrink-0 flex-col items-end text-muted-foreground">
      {account.balances.map((balance) => (
        <Amount key={balance.currency} value={balance} sign="always" tone="neutral" size="base" />
      ))}
      <span className="text-xs text-subtle">{since}</span>
    </span>
  );
}
