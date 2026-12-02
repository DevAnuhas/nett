import { FileText, MessageSquare, Receipt, StickyNote } from 'lucide-react';
import type { EvidenceView } from '@nett/server/contracts.ts';
import { Amount } from '@/components/nett/amount';
import { formatShortDate, formatTime } from '@/lib/format/dates';

interface EvidenceItemProps {
  evidence: EvidenceView;
  today: string;
  timeZone: string;
}

const LABEL: Record<EvidenceView['role'], string> = {
  sms: 'Bank SMS',
  statement_row: 'Statement row',
  receipt: 'Receipt',
  manual: 'Your note',
  agent: 'From your agent',
};

const ICON = {
  sms: MessageSquare,
  statement_row: FileText,
  receipt: Receipt,
  manual: StickyNote,
  agent: StickyNote,
} as const;

/** One piece of proof for a transaction, shown as it arrived. */
export function EvidenceItem({ evidence, today, timeZone }: EvidenceItemProps) {
  const received = evidence.createdAt.slice(0, 10);
  const Icon = ICON[evidence.role];
  return (
    <li className="flex flex-col gap-2">
      <p className="flex items-center gap-2 text-sm text-subtle">
        <Icon aria-hidden="true" className="size-4" />
        <span className="font-medium text-muted-foreground">{LABEL[evidence.role]}</span>
        <span>
          {formatShortDate(received, today)}, {formatTime(evidence.createdAt, timeZone)}
        </span>
      </p>
      {evidence.sms === undefined ? null : (
        <blockquote className="rounded-lg rounded-tl-xs bg-muted px-3.5 py-3 text-sm text-pretty">
          <span className="mb-1 block text-xs font-medium text-subtle">{evidence.sms.sender}</span>
          {evidence.sms.text}
        </blockquote>
      )}
      {evidence.statementRow === undefined ? null : (
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 rounded-lg border px-3.5 py-3 text-sm">
          <dt className="text-subtle">Row</dt>
          <dd>
            {evidence.statementRow.seq}
            {evidence.statementRow.fileName === null ? '' : ` of ${evidence.statementRow.fileName}`}
          </dd>
          <dt className="text-subtle">Date</dt>
          <dd>
            {formatShortDate(evidence.statementRow.txnDate, today)}
            {evidence.statementRow.valueDate === null ||
            evidence.statementRow.valueDate === evidence.statementRow.txnDate
              ? ''
              : `, effective ${formatShortDate(evidence.statementRow.valueDate, today)}`}
          </dd>
          <dt className="text-subtle">Description</dt>
          <dd className="break-words">{evidence.statementRow.description.replaceAll(/\s+/gu, ' ')}</dd>
          <dt className="text-subtle">Amount</dt>
          <dd>
            <Amount value={evidence.statementRow.amount} sign="always" size="sm" />
          </dd>
          {evidence.statementRow.balance === null ? null : (
            <>
              <dt className="text-subtle">Balance after</dt>
              <dd>
                <Amount value={evidence.statementRow.balance} size="sm" />
              </dd>
            </>
          )}
        </dl>
      )}
      {evidence.photo === undefined ? null : (
        <a
          href={evidence.photo.url}
          target="_blank"
          rel="noreferrer"
          className="block w-32 overflow-hidden rounded-lg border bg-card"
        >
          {/* Signed, short-lived URL to a private original: next/image would cache it. */}
          {/* oxlint-disable-next-line nextjs/no-img-element -- short-lived signed URL; must not be cached or resized by the image optimizer */}
          <img src={evidence.photo.url} alt="Receipt" className="h-40 w-full object-cover" />
        </a>
      )}
      {evidence.note === undefined ? null : <p className="text-sm text-muted-foreground">{evidence.note}</p>}
    </li>
  );
}
