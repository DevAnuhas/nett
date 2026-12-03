import Link from 'next/link';
import type { Page, TransactionListItem } from '@nett/server/contracts.ts';
import { EmptyState } from '@/components/nett/empty-state';
import { Button } from '@/components/ui/button';
import { timelineHref } from '@/lib/timeline/query';
import type { TimelineQuery } from '@/lib/timeline/query';
import { TimelineList } from './timeline-list';

interface TimelineResultsProps {
  page: Page<TransactionListItem>;
  query: TimelineQuery;
  filtered: boolean;
  today: string;
  /** The owner's place names, for plain-words row titles (see rowTitle). */
  ownPlaces: readonly string[] | null;
}

const CLEAR_FILTERS = (
  <Button asChild variant="outline">
    <Link href="/timeline">Clear filters</Link>
  </Button>
);

const IMPORT = (
  <Button asChild>
    <Link href="/import">Import a statement</Link>
  </Button>
);

export function TimelineResults({ page, query, filtered, today, ownPlaces }: TimelineResultsProps) {
  if (page.items.length === 0) {
    return filtered ? (
      <EmptyState title="No transactions match" actions={CLEAR_FILTERS}>
        Try fewer filters, or a shorter search.
      </EmptyState>
    ) : (
      <EmptyState title="Nothing here yet" actions={IMPORT}>
        Bank SMS alerts and imported statements appear here, newest first.
      </EmptyState>
    );
  }
  return (
    <>
      <TimelineList items={page.items} query={query} today={today} ownPlaces={ownPlaces} />
      {page.nextCursor === null ? null : (
        <Button asChild variant="outline" className="self-center">
          <Link href={timelineHref(query, { cursor: page.nextCursor })}>Show older</Link>
        </Button>
      )}
    </>
  );
}
