import { ErrorState } from '@/components/nett/error-state';
import { loadTransaction } from '@/lib/data/timeline';
import { formatShortDate } from '@/lib/format/dates';
import { timelineHref } from '@/lib/timeline/query';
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
  const loaded = await loadTransaction(transactionId);
  const closeHref = timelineHref(query, { open: null });
  if (!loaded.ok) {
    return (
      <TransactionSheet title="Transaction" closeHref={closeHref}>
        <ErrorState error={loaded.error} compact />
      </TransactionSheet>
    );
  }
  const d = loaded.data;
  return (
    <TransactionSheet
      title={d.merchant ?? d.description}
      description={`${d.counterpartLabel}, ${formatShortDate(d.purchaseDate, today)}`}
      closeHref={closeHref}
    >
      <TransactionDetail detail={d} today={today} timeZone={timeZone} query={query} />
    </TransactionSheet>
  );
}
