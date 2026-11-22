import Link from 'next/link';
import type { PlanView } from '@nett/server/contracts.ts';
import { SectionHeader } from '@/components/nett/section-header';

/** Templates that split recurring bills; edited in Plan. */
export function SharedBills({ bills }: { bills: PlanView['sharedBills'] }) {
  return (
    <section aria-labelledby="shared-bills">
      <SectionHeader id="shared-bills" title="Shared bills">
        <Link
          href="/plan#shared-bills"
          className="-my-3 inline-flex min-h-11 items-center text-sm font-medium text-muted-foreground hover:text-foreground"
        >
          Edit in Plan
        </Link>
      </SectionHeader>
      {bills.length === 0 ? (
        <p className="text-muted-foreground">
          No shared bills yet. Add one in Plan and nett splits it every time it appears.
        </p>
      ) : (
        <ul className="flex flex-col divide-y rounded-lg border bg-card">
          {bills.map((bill) => (
            <li key={bill.id} className="flex flex-col gap-0.5 px-4 py-3">
              <span className="font-medium">{bill.name}</span>
              <span className="text-sm text-subtle">
                Split {bill.shares.length + 1} ways when the description contains {bill.matchPattern}. Used{' '}
                {bill.hitCount} {bill.hitCount === 1 ? 'time' : 'times'}.
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
