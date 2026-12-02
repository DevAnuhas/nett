'use client';
import { useRouter } from 'next/navigation';
import { useCallback, useTransition } from 'react';
import { DateRangeFilter } from '@/components/timeline/date-range-filter';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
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

export function SpendingControls({ view }: { view: ViewState }) {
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
      <ToggleGroup
        type="single"
        value={view.period}
        onValueChange={handlePeriod}
        aria-label="Period"
        spacing={0}
        className="rounded-md bg-muted p-0.5"
      >
        {PERIODS.map((p) => (
          <ToggleGroupItem key={p.value} value={p.value} className="flex-1 px-4">
            {p.label}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
      <ToggleGroup
        type="single"
        value={view.by}
        onValueChange={handleBy}
        aria-label="Group by"
        spacing={0}
        className="rounded-md bg-muted p-0.5"
      >
        {GROUPS.map((g) => (
          <ToggleGroupItem key={g.value} value={g.value} className="flex-1 px-4">
            {g.label}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
      {view.period === 'custom' ? (
        <DateRangeFilter from={view.from} to={view.to} onChange={handleRange} />
      ) : null}
    </div>
  );
}
