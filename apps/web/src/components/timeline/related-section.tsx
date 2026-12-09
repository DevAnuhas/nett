import Link from 'next/link';
import type { TransactionDetail } from '@nett/server/contracts.ts';
import { MoneyProse } from '@/components/nett/money-prose';
import { timelineHref } from '@/lib/timeline/query';
import type { TimelineQuery } from '@/lib/timeline/query';
import { DetailSection } from './detail-section';

const LINK_TEXT: Record<TransactionDetail['links'][number]['kind'], string> = {
  refund_of: 'Refund of',
  fee_of: 'Fee for',
  settles: 'Settles',
  duplicate_of: 'Duplicate of',
};

export interface RelatedSectionProps {
  links: TransactionDetail['links'];
  events: TransactionDetail['events'];
  /** The list behind the sheet, so related transactions open in place. */
  query: TimelineQuery;
}

/**
 * The transactions linked to this one (a refund, a fee, a settlement), which open in place, and what
 * happened around it: "Declined on ComBank Credit Card: Declined at SAMPLE STORE for Rs 4,500.00",
 * its amounts kept whole.
 */
export function RelatedSection({ links, events, query }: RelatedSectionProps) {
  if (links.length === 0 && events.length === 0) return null;
  return (
    <DetailSection title="Related">
      <ul className="flex flex-col gap-2 text-sm">
        {links.map((link) => (
          <li key={`${link.kind}-${link.transactionId}`}>
            <Link
              href={timelineHref(query, { open: link.transactionId })}
              scroll={false}
              className="underline decoration-border-strong underline-offset-4 hover:decoration-foreground"
            >
              {LINK_TEXT[link.kind]} {link.description}
            </Link>
          </li>
        ))}
        {events.map((event) => (
          <li key={`${event.kind}-${event.at ?? ''}`} className="text-muted-foreground">
            {event.kind === 'declined' ? 'Declined' : 'Cancelled'}
            {event.accountName === null ? '' : ` on ${event.accountName}`}: <MoneyProse text={event.text} />
          </li>
        ))}
      </ul>
    </DetailSection>
  );
}
