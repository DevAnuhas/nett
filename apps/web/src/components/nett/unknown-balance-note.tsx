import type { AccountSummary } from '@nett/server/contracts.ts';
import { balanceIsKnown, movementSince } from '@/lib/format/account';
import { cn } from '@/lib/utils';
import { Amount } from './amount';

interface UnknownBalanceNoteProps {
  account: Pick<AccountSummary, 'balances' | 'verification'>;
  today: string;
  id?: string;
  className?: string;
}

/**
 * Under the name of a place whose balance is unknown (PlaceFigure says "Balance unknown"): what
 * moved since tracking began ("−Rs 4,520.00 since 13 Nov"), signed and muted, or that nothing has.
 * The amount stays whole; "since" may wrap under it. Nothing for a known balance.
 */
export function UnknownBalanceNote({ account, today, id, className }: UnknownBalanceNoteProps) {
  const v = account.verification;
  if (v === null || balanceIsKnown(account)) return null;
  const since = movementSince(v, today);
  return (
    <p id={id} data-slot="unknown-balance-note" className={cn('text-sm text-muted-foreground', className)}>
      {since === null ? (
        'Nothing tracked yet'
      ) : (
        <>
          {account.balances.map((balance, index) => (
            <span key={balance.currency}>
              {index === 0 ? null : ', '}
              <Amount value={balance} sign="always" tone="neutral" size="sm" className="font-normal" />
            </span>
          ))}{' '}
          {since}
        </>
      )}
    </p>
  );
}
