/** Groups timeline rows by day, newest first, keeping the server's order within a day. Pure. */
import type { TransactionListItem } from '@nett/server/contracts.ts';

export interface DayGroup {
  date: string;
  items: TransactionListItem[];
}

export function groupByDay(items: readonly TransactionListItem[]): DayGroup[] {
  const groups = new Map<string, TransactionListItem[]>();
  for (const item of items) {
    const list = groups.get(item.purchaseDate);
    if (list === undefined) groups.set(item.purchaseDate, [item]);
    else list.push(item);
  }
  return [...groups.entries()]
    .toSorted(([a], [b]) => b.localeCompare(a))
    .map(([date, list]) => ({ date, items: list }));
}
