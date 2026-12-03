'use client';
import { useRouter } from 'next/navigation';
import { useCallback, useTransition } from 'react';
import { DateRangeFilter } from '@/components/timeline/date-range-filter';
import { Segmented, SegmentedItem } from '@/components/nett/segmented';
import { spendingHref } from '@/lib/spending/query';
import type { GroupBy, Period, SpendingView } from '@/lib/spending/query';

const PERIODS: { value: Period; label: string }[] = [
  { value: 'cycle', label: 'This cycle' },
  { value: 'month', label: 'This month' },
  { value: 'custom', label: 'Dates' },
];
const GROUPS: { value: GroupBy; label: string }[] = [
  { value: 'category', label: 'Category' },
  { value: 'merchant', label: 'Merchant' },
  { value: 'project', label: 'Project' },
];

type ViewState = Pick<SpendingView, 'period' | 'by' | 'from' | 'to'>;

export function SpendingControls({ view, today }: { view: ViewState; today: string }) {
  const router = useRouter();
  const [, startTransition] = useTransition();
  const go = useCallback(
    (next: ViewState) => {
      startTransition(() => {
        router.replace(spendingHref(next), { scroll: false });
      });
    },
    [router],
  );
  const handlePeriod = useCallback(
    (value: string) => {
      const period = PERIODS.find((p) => p.value === value)?.value;
      if (period !== undefined) go({ ...view, period });
    },
    [go, view],
  );
  const handleBy = useCallback(
    (value: string) => {
      const by = GROUPS.find((g) => g.value === value)?.value;
      if (by !== undefined) go({ ...view, by });
    },
    [go, view],
  );
  const handleRange = useCallback(
    (range: { from: string | null; to: string | null }) => {
      go({ ...view, period: range.from === null || range.to === null ? 'cycle' : 'custom', ...range });
    },
    [go, view],
  );
  return (
    <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center">
      <Segmented label="Period" value={view.period} onValueChange={handlePeriod} className="sm:w-fit">
        {PERIODS.map((p) => (
          <SegmentedItem key={p.value} value={p.value} className="sm:px-4">
            {p.label}
          </SegmentedItem>
        ))}
      </Segmented>
      <Segmented label="Group by" value={view.by} onValueChange={handleBy} className="sm:w-fit">
        {GROUPS.map((g) => (
          <SegmentedItem key={g.value} value={g.value} className="sm:px-4">
            {g.label}
          </SegmentedItem>
        ))}
      </Segmented>
      {view.period === 'custom' ? (
        <DateRangeFilter from={view.from} to={view.to} today={today} onChange={handleRange} />
      ) : null}
    </div>
  );
}
