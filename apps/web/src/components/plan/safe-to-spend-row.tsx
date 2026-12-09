import type { SafeToSpend } from '@nett/server/contracts.ts';
import { Amount } from '@/components/nett/amount';
import { MoneyProse } from '@/components/nett/money-prose';
import { safeToSpendCard } from '@/lib/home/subline';

/**
 * Plan's read-only Safe to spend row (D-129): today's figure and the one line that says how the
 * income, savings, set-asides and bills below make it; before the first payday, only that line.
 */
export function SafeToSpendRow({ safe, today }: { safe: SafeToSpend; today: string }) {
  const card = safeToSpendCard(safe, today);
  return (
    <div className="flex flex-col gap-0.5 p-4">
      {/* Two flex items, so a narrow screen wraps a long amount flush left. */}
      <span className="flex flex-wrap items-baseline gap-x-2 font-medium">
        <span>Safe to spend today</span>
        {card.kind === 'figure' ? <Amount whole value={card.today} /> : null}
      </span>
      {card.kind === 'figure' && card.overBy !== null ? (
        <span className="text-sm font-medium text-attention">
          <Amount value={card.overBy} tone="attention" /> over today’s share
        </span>
      ) : null}
      <span className="text-sm break-words text-muted-foreground">
        <MoneyProse text={card.kind === 'figure' ? card.subline.detail : card.line} />
      </span>
    </div>
  );
}
