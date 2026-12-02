/**
 * Pure notification builders (what the user sees on the lock screen) and the web push payload.
 * Bodies carry amounts and merchant names Nett derived, never SMS text or full account numbers.
 */
import { formatMoney } from '@nett/core/money.ts';
import type { Money } from '@nett/core/types.ts';
import type { ImportResult } from '../contracts.ts';
import type { NotificationInput } from '../notify.ts';
import { maskAccountNumbers } from '../notify.ts';

/** Web push payloads must stay under ~4 KB after encryption; keep ours well below. */
export const MAX_PUSH_PAYLOAD_BYTES = 3000;

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** '2026-12-12' -> '12 Dec'. */
export function shortDate(date: string): string {
  const [, month, day] = date.split('-').map(Number);
  return `${day ?? ''} ${MONTHS[(month ?? 1) - 1] ?? ''}`.trim();
}

export function questionNotification(q: { id: string; prompt: string }): NotificationInput {
  return {
    kind: 'question',
    title: 'Nett has a question',
    body: q.prompt,
    url: `/questions/${q.id}`,
    dedupeKey: `question:${q.id}`,
  };
}

/** Evening digest. Null when nothing is waiting (no notification at all). */
export function digestNotification(args: { localDate: string; open: number; urgent: number }): NotificationInput | null {
  if (args.open <= 0) return null;
  const questions = args.open === 1 ? '1 question is' : `${args.open} questions are`;
  const urgent = args.urgent > 0 ? ` ${args.urgent} need${args.urgent === 1 ? 's' : ''} you soon.` : '';
  return {
    kind: 'digest',
    title: 'Evening check-in',
    body: `${questions} waiting. About a minute to clear.${urgent}`,
    url: '/questions',
    dedupeKey: `digest:${args.localDate}`,
  };
}

export function cashCheckNotification(args: { questionId: string; weekKey: string }): NotificationInput {
  return {
    kind: 'cash_check',
    title: 'Cash check',
    body: 'How much cash do you have? Count it and enter one number.',
    url: `/questions/${args.questionId}`,
    dedupeKey: `cash_check:${args.weekKey}`,
  };
}

export function paydayNotification(args: {
  cycleId: string;
  questionId: string;
  income: Money;
  proposedSavings: Money | null;
}): NotificationInput {
  const save =
    args.proposedSavings === null || args.proposedSavings.minor <= 0
      ? 'Your new pay cycle has started.'
      : `Move ${formatMoney(args.proposedSavings)} to savings first?`;
  return {
    kind: 'payday',
    title: 'Payday',
    body: `${formatMoney(args.income)} landed. ${save}`,
    url: `/questions/${args.questionId}`,
    dedupeKey: `payday:${args.cycleId}`,
  };
}

export function fdMaturityNotification(args: {
  holdingId: string;
  name: string;
  maturityDate: string;
  principal: Money;
  daysLeft: number;
}): NotificationInput {
  const when = args.daysLeft <= 0 ? 'today' : args.daysLeft === 1 ? 'tomorrow' : `in ${args.daysLeft} days`;
  return {
    kind: 'fd_maturity',
    title: 'Fixed deposit maturing',
    body: `${args.name} (${formatMoney(args.principal)}) matures ${when}, on ${shortDate(args.maturityDate)}. Decide where it goes next.`,
    url: '/plan',
    dedupeKey: `fd:${args.holdingId}:${args.maturityDate}`,
  };
}

export function importNotification(result: ImportResult): NotificationInput | null {
  if (result.importId === null || result.status === 'duplicate_file') return null;
  const account = result.account?.name ?? 'Statement';
  if (result.status === 'reconciled') {
    return {
      kind: 'import',
      title: `${account}: reconciled to the cent`,
      body: `Verified up to ${shortDate(result.verifiedAsOf ?? result.periodEnd ?? '')}.`,
      url: `/import/${result.importId}`,
      dedupeKey: `import:${result.importId}`,
    };
  }
  const why = result.heldReason?.message ?? 'It does not add up.';
  return {
    kind: 'import',
    title: `${account}: import held`,
    body: `Nothing was applied. ${why}`,
    url: `/import/${result.importId}`,
    dedupeKey: `import:${result.importId}`,
  };
}

export interface PushPayload {
  title: string;
  body: string;
  url: string;
  tag: string;
  notificationId: string;
}

/**
 * The JSON a service worker receives. `tag` lets the OS replace a digest with the next one instead
 * of stacking them. Over-long bodies are cut so the encrypted payload stays within push limits.
 */
export function toPushPayload(row: { id: string; kind: string; title: string; body: string; url: string }): string {
  const payload: PushPayload = {
    title: maskAccountNumbers(row.title),
    body: maskAccountNumbers(row.body),
    url: row.url,
    tag: row.kind === 'question' ? `question:${row.id}` : row.kind,
    notificationId: row.id,
  };
  let text = JSON.stringify(payload);
  while (new TextEncoder().encode(text).byteLength > MAX_PUSH_PAYLOAD_BYTES && payload.body.length > 1) {
    payload.body = `${payload.body.slice(0, Math.floor(payload.body.length * 0.8))}…`;
    text = JSON.stringify(payload);
  }
  return text;
}
