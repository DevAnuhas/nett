import type { CashCountResult } from '@nett/server/contracts.ts';
import { Amount } from '@/components/nett/amount';
import { MoneyProse } from '@/components/nett/money-prose';
import { StateGlyph } from '@/components/nett/state-glyph';
import { cashCountSummary } from '@/lib/cash/summary';
import { cn } from '@/lib/utils';

/** Expected vs counted vs gap, after a count is saved. The title line is announced. */
export function CashCountOutcome({ result }: { result: CashCountResult }) {
  const summary = cashCountSummary(result);
  const match = summary.tone === 'match';
  return (
    <div className="flex flex-col gap-4">
      <div
        className={cn(
          'flex flex-col gap-1 rounded-lg border p-4',
          match ? 'border-mint bg-mint-tint/50' : 'border-attention/40 bg-attention-tint',
        )}
      >
        <output className="flex items-center gap-2 font-semibold">
          <StateGlyph kind={match ? 'verified' : 'estimated'} size={20} />
          <span>
            <MoneyProse text={summary.title} />
          </span>
        </output>
        <p className="text-sm text-muted-foreground">{summary.detail}</p>
      </div>
      <dl className="flex flex-col gap-2">
        <div className="flex items-baseline justify-between gap-4">
          <dt className="text-muted-foreground">Nett expected</dt>
          <dd>
            <Amount value={result.expected} />
          </dd>
        </div>
        <div className="flex items-baseline justify-between gap-4">
          <dt className="text-muted-foreground">You counted</dt>
          <dd>
            <Amount value={result.counted} />
          </dd>
        </div>
        <div className="flex items-baseline justify-between gap-4 border-t pt-2 font-medium">
          <dt>Gap</dt>
          <dd>
            <Amount value={summary.gap} />
          </dd>
        </div>
      </dl>
    </div>
  );
}
