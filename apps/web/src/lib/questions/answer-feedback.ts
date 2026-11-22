/** What the toast says after an answer. Pure, so every outcome is tested. */
import { formatMoney } from '@nett/core/money.ts';
import type { AnswerQuestionResult, QuestionCard } from '@nett/server/contracts.ts';

export interface AnswerFeedback {
  message: string;
  description?: string;
  /** Offer Undo for this rule. */
  undoRuleId?: string;
  /** Offer View for this transaction. */
  viewTransactionId?: string;
}

export function answerFeedback(result: AnswerQuestionResult, label: string): AnswerFeedback {
  const others = result.autoResolvedQuestionIds.length;
  const alsoFiled =
    others === 0 ? '' : ` Also answered ${others} similar ${others === 1 ? 'question' : 'questions'}.`;
  if (result.rule !== null) {
    return {
      message: 'Saved as a rule',
      description: `${result.rule.summary}.${alsoFiled}`,
      undoRuleId: result.rule.id,
    };
  }
  return {
    message: `Answered: ${label}`,
    description: alsoFiled === '' ? undefined : alsoFiled.trim(),
    viewTransactionId: result.transactionId ?? undefined,
  };
}

export function undoFeedback(revertedCount: number): string {
  if (revertedCount === 0) return 'Rule removed';
  return `Rule removed. ${revertedCount} ${revertedCount === 1 ? 'transaction is' : 'transactions are'} back in Questions.`;
}

/** The toast label for a cash count: the counted amount, in the question's currency. */
export function cashCountLabel(
  question: Pick<QuestionCard, 'amount' | 'transaction'>,
  countedMinor: number,
): string {
  const currency = question.amount?.currency ?? question.transaction?.amount.currency ?? 'LKR';
  return formatMoney({ minor: countedMinor, currency });
}
