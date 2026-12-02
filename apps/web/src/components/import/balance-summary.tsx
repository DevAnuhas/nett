import type { Money } from '@nett/core/types.ts';
import { Amount } from '@/components/nett/amount';
import { Chip } from '@/components/nett/chip';

interface BalanceSummaryProps {
  opening: Money;
  closing: Money;
  verifiedLabel: string | null;
}

/** Opening to closing, closed off with a double rule: the bookkeeper's mark for a final total. */
export function BalanceSummary({ opening, closing, verifiedLabel }: BalanceSummaryProps) {
  return (
    <dl className="flex flex-col gap-3 rounded-lg border bg-card p-4 md:p-5">
      <div className="flex items-baseline justify-between gap-3">
        <dt className="text-muted-foreground">Opening balance</dt>
        <dd>
          <Amount value={opening} size="lg" />
        </dd>
      </div>
      <div className="flex items-baseline justify-between gap-3">
        <dt className="text-muted-foreground">Closing balance</dt>
        <dd className="nett-double-rule">
          <Amount value={closing} size="xl" />
        </dd>
      </div>
      {verifiedLabel === null ? null : (
        <dd className="pt-1">
          <Chip kind="verified">{verifiedLabel}</Chip>
        </dd>
      )}
    </dl>
  );
}
