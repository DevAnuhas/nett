import type { TransactionListItem } from '@nett/server/contracts.ts';
import { List } from '@/components/nett/list';
import { dayHeading } from '@/lib/format/dates';
import { groupByDay } from '@/lib/timeline/group';
import { timelineHref } from '@/lib/timeline/query';
import { rowTitle } from '@/lib/timeline/row-title';
import { placePart } from '@/lib/timeline/subtitle';
import type { TimelineQuery } from '@/lib/timeline/query';
import { TransactionRow } from './transaction-row';

interface TimelineListProps {
  items: readonly TransactionListItem[];
  query: TimelineQuery;
  today: string;
  ownPlaces: readonly string[] | null;
}

/** Day by day, newest first. */
export function TimelineList({ items, query, today, ownPlaces }: TimelineListProps) {
  return (
    <div className="flex flex-col gap-6">
      {groupByDay(items).map((group) => (
        <section key={group.date} aria-labelledby={`day-${group.date}`} className="flex flex-col gap-2">
          <h2 id={`day-${group.date}`} className="px-1 text-sm font-medium text-muted-foreground">
            {dayHeading(group.date, today)}
          </h2>
          <List aria-labelledby={`day-${group.date}`}>
            {group.items.map((item) => (
              <TransactionRow
                key={item.id}
                item={item}
                title={rowTitle(item, ownPlaces)}
                place={placePart(item.account, query.account)}
                href={timelineHref(query, { open: item.id })}
              />
            ))}
          </List>
        </section>
      ))}
    </div>
  );
}
