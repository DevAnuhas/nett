/** The payday savings question and its notification (ARCHITECTURE.md §5.8, §6.1, §8.4). */
import { formatMoney } from '../money.ts';
import type { Money, QuestionDraft } from '../types.ts';
import { daysBetween } from './dates.ts';
import { formatDayMonth } from './format.ts';
import { questionUrl } from '../links.ts';

export interface SavingsQuestionInput {
  cycleId: string;
  incomeTransactionId: string;
  income: Money;
  incomeDate: string;
  savings: Money;
  from: { id: string; name: string };
  to: { id: string; name: string };
}

/** One open question per cycle (dedupe key), best guess first: move the proposed amount. */
export function savingsTransferQuestion(input: SavingsQuestionInput): QuestionDraft {
  const savings = formatMoney(input.savings);
  return {
    kind: 'savings_transfer',
    prompt: `Payday: ${formatMoney(input.income)} on ${formatDayMonth(input.incomeDate)}. Move ${savings} to ${input.to.name} first?`,
    detail: `From ${input.from.name} to ${input.to.name}. It is recorded as an estimate until the statements show it.`,
    options: [
      {
        id: 'a',
        label: `Move ${savings}`,
        hint: `${input.from.name} → ${input.to.name}`,
        action: { type: 'confirm_savings', amountMinor: input.savings.minor },
        rulable: false,
      },
      { id: 'b', label: 'Not this time', action: { type: 'skip_savings' }, rulable: false },
      { id: 'other', label: 'Something else', action: { type: 'something_else' }, rulable: false },
    ],
    bestOptionId: 'a',
    subject: { kind: 'existing', transactionId: input.incomeTransactionId },
    amount: input.savings,
    urgent: false,
    dedupeKey: savingsQuestionKey(input.cycleId),
    context: {
      cycleId: input.cycleId,
      incomeTransactionId: input.incomeTransactionId,
      fromAccountId: input.from.id,
      toAccountId: input.to.id,
    },
  };
}

export function savingsQuestionKey(cycleId: string): string {
  return `cycle:${cycleId}:savings_transfer`;
}

export interface PaydayNotification {
  kind: 'payday';
  title: string;
  /** Amounts only: no SMS text, no account names or numbers. */
  body: string;
  url: string;
  dedupeKey: string;
}

export function paydayNotification(
  input: Pick<SavingsQuestionInput, 'cycleId' | 'income' | 'savings'> & { questionId: string | null },
): PaydayNotification {
  return {
    kind: 'payday',
    title: 'Payday',
    body: `${formatMoney(input.income)} landed. Move ${formatMoney(input.savings)} to savings first?`,
    url: input.questionId === null ? '/plan' : questionUrl(input.questionId),
    dedupeKey: `payday:${input.cycleId}`,
  };
}

/**
 * Where today sits relative to a cycle: before it ('future'), inside it ('current'), after its end
 * while the next payday is merely late ('overdue', up to `graceDays`), or long past ('stale', Safe
 * to spend shows no number and says there is no recent payday, D-129).
 */
export function cycleStatus(
  cycle: { startsOn: string; endsOn: string },
  today: string,
  graceDays: number,
): 'future' | 'current' | 'overdue' | 'stale' {
  if (daysBetween(cycle.startsOn, today) < 0) return 'future';
  const late = daysBetween(cycle.endsOn, today);
  if (late <= 0) return 'current';
  return late <= graceDays ? 'overdue' : 'stale';
}
