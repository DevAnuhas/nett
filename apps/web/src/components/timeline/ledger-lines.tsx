import type { LineView } from '@nett/server/contracts.ts';
import { Amount } from '@/components/nett/amount';
import { StateGlyph } from '@/components/nett/state-glyph';
import { balanceLabel, lineBalance } from '@/lib/timeline/lines';
import { cn } from '@/lib/utils';

const KIND: Record<LineView['accountKind'], string> = {
  bank: 'Bank account',
  credit_card: 'Card',
  cash: 'Cash',
  wallet: 'Wallet',
  investment: 'Investment',
  person: 'Person',
  income: 'Income',
  expense: 'Category',
  equity: 'Equity',
  clearing: 'Clearing',
};

/** The double entry behind the transaction: every line, and proof they sum to zero. */
export function LedgerLines({ lines }: { lines: readonly LineView[] }) {
  const balance = lineBalance(lines);
  return (
    <div className="flex flex-col">
      <ul className="flex flex-col divide-y">
        {lines.map((line) => (
          <li key={line.id} className="flex items-baseline justify-between gap-3 py-2.5">
            <span className="flex min-w-0 flex-col">
              <span className="truncate">{line.accountName}</span>
              <span className="text-sm text-subtle">
                {KIND[line.accountKind]}
                {line.clearState === 'pending' ? ', waiting for the statement' : ''}
                {line.clearState === 'cleared' ? ', cleared' : ''}
              </span>
            </span>
            <Amount
              value={line.amount}
              sign="always"
              tone="neutral"
              estimated={line.clearState === 'pending'}
            />
          </li>
        ))}
      </ul>
      <p
        className={cn(
          'flex items-center gap-2 border-t-2 border-double pt-3 text-sm font-medium',
          balance.balanced ? 'border-foreground' : 'border-attention text-attention',
        )}
      >
        <StateGlyph kind={balance.balanced ? 'verified' : 'mismatch'} size={16} />
        {balanceLabel(balance)}
      </p>
    </div>
  );
}
