import { ErrorState } from '@/components/nett/error-state';
import { loadOwnPlaceNames, loadTransaction } from '@/lib/data/timeline';
import { formatShortDate } from '@/lib/format/dates';
import { timelineHref } from '@/lib/timeline/query';
import { rowTitle } from '@/lib/timeline/row-title';
import { rowSubtitle } from '@/lib/timeline/subtitle';
import type { TimelineQuery } from '@/lib/timeline/query';
import { TransactionDetail } from './transaction-detail';
import { TransactionSheet } from './transaction-sheet';

interface TimelineDetailProps {
  transactionId: string;
  query: TimelineQuery;
  today: string;
  timeZone: string;
}

/** The ?t= sheet: one transaction with everything that proves it. */
export async function TimelineDetail({ transactionId, query, today, timeZone }: TimelineDetailProps) {
  const [loaded, ownPlaces] = await Promise.all([loadTransaction(transactionId), loadOwnPlaceNames()]);
  const closeHref = timelineHref(query, { open: null });
  if (!loaded.ok) {
    return (
      <TransactionSheet title="Transaction" closeHref={closeHref}>
        <ErrorState error={loaded.error} compact />
      </TransactionSheet>
    );
  }
  const d = loaded.data;
  const raw = d.merchant ?? d.description;
  const title = rowTitle(d, ownPlaces);
  return (
    <TransactionSheet
      title={title}
      description={
        rowSubtitle(title, [d.counterpartLabel, formatShortDate(d.purchaseDate, today)]) ?? undefined
      }
      closeHref={closeHref}
    >
      <TransactionDetail
        detail={d}
        today={today}
        timeZone={timeZone}
        query={query}
        recordedAs={title === raw ? null : raw}
      />
    </TransactionSheet>
  );
}
