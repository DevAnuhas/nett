'use client';
import { useRouter } from 'next/navigation';
import { useCallback, useMemo, useTransition } from 'react';
import { Button } from '@/components/ui/button';
import { Select } from '@/components/nett/select';
import type { PickerData } from '@/lib/data/types';
import { isFiltered, timelineHref } from '@/lib/timeline/query';
import type { TimelineQuery } from '@/lib/timeline/query';
import { DateRangeFilter } from './date-range-filter';

const ALL = 'all';
const STATES = [
  { value: 'estimated', label: 'Estimated' },
  { value: 'confirmed', label: 'Confirmed' },
  { value: 'needs_review', label: 'Needs a look' },
  { value: 'void', label: 'Void' },
] as const;
const STATE_OPTIONS = [{ value: ALL, label: 'Any state' }, ...STATES];

/** "All accounts" first, then each place. */
function withAll(all: string, places: readonly { id: string; name: string }[] | undefined) {
  return [{ value: ALL, label: all }, ...(places ?? []).map((p) => ({ value: p.id, label: p.name }))];
}

interface TimelineFiltersProps {
  query: TimelineQuery;
  picker: PickerData | null;
  today: string;
}

/** Account, category, state and dates. Each change replaces the URL; nothing is hidden state. */
export function TimelineFilters({ query, picker, today }: TimelineFiltersProps) {
  const router = useRouter();
  const accounts = useMemo(() => withAll('All accounts', picker?.accounts), [picker]);
  const categories = useMemo(() => withAll('All categories', picker?.categories), [picker]);
  const [, startTransition] = useTransition();
  const go = useCallback(
    (changes: Partial<TimelineQuery>) => {
      startTransition(() => {
        router.replace(timelineHref(query, changes), { scroll: false });
      });
    },
    [query, router],
  );
  const handleAccount = useCallback(
    (value: string) => {
      go({ account: value === ALL ? null : value });
    },
    [go],
  );
  const handleCategory = useCallback(
    (value: string) => {
      go({ category: value === ALL ? null : value });
    },
    [go],
  );
  const handleState = useCallback(
    (value: string) => {
      go({ state: STATES.find((s) => s.value === value)?.value ?? null });
    },
    [go],
  );
  const handleClear = useCallback(() => {
    go({ search: '', account: null, category: null, person: null, state: null, from: null, to: null });
  }, [go]);

  return (
    <div className="-mx-[var(--nett-gutter)] flex gap-2 overflow-x-auto px-[var(--nett-gutter)] pb-1 lg:mx-0 lg:flex-wrap lg:px-0">
      <Select
        label="Account"
        variant="chip"
        options={accounts}
        value={query.account ?? ALL}
        onValueChange={handleAccount}
      />
      <Select
        label="Category"
        variant="chip"
        options={categories}
        value={query.category ?? ALL}
        onValueChange={handleCategory}
      />
      <Select
        label="State"
        variant="chip"
        options={STATE_OPTIONS}
        value={query.state ?? ALL}
        onValueChange={handleState}
      />
      <DateRangeFilter from={query.from} to={query.to} today={today} onChange={go} />
      {isFiltered(query) ? (
        <Button variant="ghost" onClick={handleClear} className="shrink-0">
          Clear filters
        </Button>
      ) : null}
    </div>
  );
}
