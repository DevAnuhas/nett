import Link from 'next/link';
import { Amount } from '@/components/nett/amount';
import { ErrorState } from '@/components/nett/error-state';
import { SectionHeader } from '@/components/nett/section-header';
import { formatMoney } from '@nett/core/money.ts';
import { hiddenByHomeNotice, loadCycleSpending } from '@/lib/data/home';
import { getViewer } from '@/lib/data/viewer';
import { formatShortDate } from '@/lib/format/dates';
import { spendingSummary } from '@/lib/format/spending';
import { SpendingBar } from './spending-bar';

/** This cycle at a glance: the total and the few categories that matter. No chart wall. */
/**
 * `slot`: Home renders this twice, after the accounts on phones and under the questions on
 * desktop (only one shows), so its ids carry the slot and never collide.
 */
export async function SpendingSection({ slot }: { slot: 'phone' | 'desktop' }) {
  const headingId = `this-cycle-${slot}`;
  const [result, viewer] = await Promise.all([loadCycleSpending(), getViewer()]);
  if (await hiddenByHomeNotice(result)) return null;
  if (!result.ok) {
    return (
      <section aria-labelledby={headingId}>
        <SectionHeader id={headingId} title="This cycle" />
        <ErrorState error={result.error} compact />
      </section>
    );
  }
  const report = result.data;
  const { rows, more } = spendingSummary(report);
  return (
    <section aria-labelledby={headingId}>
      <SectionHeader id={headingId} title="This cycle">
        <span className="text-sm text-subtle">Since {formatShortDate(report.from, viewer.today)}</span>
      </SectionHeader>
      <div className="rounded-lg border bg-card p-4 md:p-5 pointer-fine:md:p-4">
        <div className="flex items-baseline justify-between gap-3">
          <span className="text-muted-foreground">Spent</span>
          <Amount value={report.total} size="xl" />
        </div>
        {rows.length === 0 ? (
          <p className="mt-3 text-sm text-subtle">
            Nothing spent yet. Purchases appear here as your SMS alerts arrive.
          </p>
        ) : (
          <ul className="mt-4 flex flex-col gap-4 pointer-fine:mt-3 pointer-fine:gap-1">
            {rows.map((row) => (
              <li key={row.key}>
                <Link
                  href={`/timeline?category=${row.key}`}
                  className="-mx-2 flex min-h-11 flex-col justify-center gap-1.5 rounded-md px-2 py-1.5 transition-colors hover:bg-muted pointer-fine:min-h-9"
                >
                  <span className="flex items-baseline justify-between gap-3">
                    <span className="truncate font-medium">{row.label}</span>
                    <Amount value={row.total} />
                  </span>
                  {row.cap === null ? null : (
                    <>
                      <SpendingBar fill={row.cap.fill} over={row.cap.over} />
                      <span
                        className={
                          row.cap.over ? 'text-sm font-medium text-attention' : 'text-sm text-subtle'
                        }
                      >
                        {row.cap.over ? 'Over the ' : 'Of a '}
                        {formatMoney(row.cap.limit)} cap
                      </span>
                    </>
                  )}
                </Link>
              </li>
            ))}
          </ul>
        )}
        {more > 0 ? (
          <Link
            href="/timeline"
            className="mt-3 inline-flex min-h-11 items-center text-sm font-medium text-muted-foreground hover:text-foreground pointer-fine:mt-1 pointer-fine:min-h-8"
          >
            {more} more {more === 1 ? 'category' : 'categories'} in the timeline
          </Link>
        ) : null}
      </div>
    </section>
  );
}
