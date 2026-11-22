/**
 * When a piece of evidence arrived, worded so it cannot be mistaken for the transaction's date
 * (UX review P12): a statement row shows when it was imported, without a time. Pure.
 */
import type { EvidenceView } from '@nett/server/contracts.ts';
import { formatShortDate, formatTime, todayInZone } from './dates.ts';

const VERB: Record<EvidenceView['role'], string> = {
  sms: 'received',
  statement_row: 'imported',
  receipt: 'attached',
  manual: 'added',
  agent: 'added',
};

export function evidenceWhen(
  role: EvidenceView['role'],
  createdAt: string,
  today: string,
  timeZone: string,
): string {
  const day = formatShortDate(todayInZone(new Date(createdAt), timeZone), today);
  if (role === 'statement_row') return `${VERB[role]} ${day}`;
  return `${VERB[role]} ${day}, ${formatTime(createdAt, timeZone)}`;
}
