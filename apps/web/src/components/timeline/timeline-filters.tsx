'use client';
import { useRouter } from 'next/navigation';
import { useCallback, useTransition } from 'react';
import { Button } from '@/components/ui/button';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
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

interface TimelineFiltersProps {
  query: TimelineQuery;
  picker: PickerData | null;
}

/** Account, category, state and dates. Each change replaces the URL; nothing is hidden state. */
export function TimelineFilters({ query, picker }: TimelineFiltersProps) {
  const router = useRouter();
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
      <Select value={query.account ?? ALL} onValueChange={handleAccount}>
        <SelectTrigger aria-label="Account" className="shrink-0">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={ALL}>All accounts</SelectItem>
          {picker?.accounts.map((a) => (
            <SelectItem key={a.id} value={a.id}>
              {a.name}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <Select value={query.category ?? ALL} onValueChange={handleCategory}>
        <SelectTrigger aria-label="Category" className="shrink-0">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={ALL}>All categories</SelectItem>
          {picker?.categories.map((c) => (
            <SelectItem key={c.id} value={c.id}>
              {c.name}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <Select value={query.state ?? ALL} onValueChange={handleState}>
        <SelectTrigger aria-label="State" className="shrink-0">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={ALL}>Any state</SelectItem>
          {STATES.map((s) => (
            <SelectItem key={s.value} value={s.value}>
              {s.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <DateRangeFilter from={query.from} to={query.to} onChange={go} />
      {isFiltered(query) ? (
        <Button variant="ghost" onClick={handleClear} className="shrink-0">
          Clear
        </Button>
      ) : null}
    </div>
  );
}
