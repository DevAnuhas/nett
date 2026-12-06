import Link from 'next/link';
import type { TransactionDetail as Detail } from '@nett/server/contracts.ts';
import { Amount } from '@/components/nett/amount';
import { Chip } from '@/components/nett/chip';
import { Button } from '@/components/ui/button';
import { formatRate, stateLine } from '@/lib/timeline/describe';
import { timelineHref } from '@/lib/timeline/query';
import type { TimelineQuery } from '@/lib/timeline/query';
import { DetailSection } from './detail-section';
import { EvidenceItem } from './evidence-item';
import { LedgerLines } from './ledger-lines';

interface TransactionDetailProps {
  detail: Detail;
  today: string;
  timeZone: string;
  /** The list behind the sheet, so related transactions open in place. */
  query: TimelineQuery;
  /** The text as stored, when the title is plain words in its place (a bare bank reference). */
  recordedAs: string | null;
}

const LINK_TEXT: Record<Detail['links'][number]['kind'], string> = {
  refund_of: 'Refund of',
  fee_of: 'Fee for',
  settles: 'Settles',
  duplicate_of: 'Duplicate of',
};

/** Amount and state, then the proof: evidence, ledger lines, the rule that filed it, links. */
export function TransactionDetail({ detail, today, timeZone, query, recordedAs }: TransactionDetailProps) {
  const state = stateLine(detail);
  return (
    <div className="flex flex-col gap-7">
      <div className="flex flex-col gap-3">
        <Amount
          value={detail.amount}
          sign="always"
          size="3xl"
          estimated={detail.state === 'estimated'}
          voided={detail.state === 'void'}
        />
        {detail.original === null ? null : (
          <p className="text-sm text-muted-foreground">
            Charged as <Amount value={detail.original} size="sm" />
            {detail.fxRatePpm === null
              ? ''
              : ` at ${formatRate(detail.fxRatePpm, detail.original.currency, detail.amount.currency)}`}
          </p>
        )}
        <div className="flex flex-wrap gap-2">
          <Chip kind={state.kind}>{state.text}</Chip>
          {detail.rule === null ? null : <Chip>Filed by a rule</Chip>}
        </div>
        {detail.questionId === null ? null : (
          <Button asChild className="self-start">
            <Link href="/questions">Answer the question</Link>
          </Button>
        )}
        {recordedAs === null ? null : (
          <p className="text-sm text-muted-foreground wrap-anywhere">
            Recorded as <span className="font-medium text-foreground">{recordedAs}</span>
          </p>
        )}
        {detail.note === null ? null : <p className="text-muted-foreground">{detail.note}</p>}
      </div>
      <DetailSection title="Evidence">
        {detail.evidence.length === 0 ? (
          <p className="text-sm text-subtle">No evidence attached yet.</p>
        ) : (
          <ul className="flex flex-col gap-5">
            {detail.evidence.map((e) => (
              <EvidenceItem key={e.id} evidence={e} today={today} timeZone={timeZone} />
            ))}
          </ul>
        )}
      </DetailSection>
      <DetailSection title="Ledger lines">
        <LedgerLines lines={detail.lines} />
      </DetailSection>
      {detail.rule === null ? null : (
        <DetailSection title="Rule">
          <p className="text-sm">{detail.rule.summary}</p>
        </DetailSection>
      )}
      {detail.links.length === 0 && detail.events.length === 0 ? null : (
        <DetailSection title="Related">
          <ul className="flex flex-col gap-2 text-sm">
            {detail.links.map((link) => (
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
            {detail.events.map((event) => (
              <li key={`${event.kind}-${event.at ?? ''}`} className="text-muted-foreground">
                {event.kind === 'declined' ? 'Declined' : 'Cancelled'}
                {event.accountName === null ? '' : ` on ${event.accountName}`}: {event.text}
              </li>
            ))}
          </ul>
        </DetailSection>
      )}
    </div>
  );
}
