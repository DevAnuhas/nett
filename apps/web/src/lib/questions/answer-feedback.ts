/** What the toast says after an answer (pure, so every outcome is tested), and showing it. */
import { overrideToast, problemToast, showToast } from '@/lib/feedback/toasts';
import type { ToastAction } from '@/lib/feedback/toasts';
import { formatMoney } from '@nett/core/money.ts';
import type { AnswerQuestionResult, QuestionCard } from '@nett/server/contracts.ts';
import type { AnswerPayload } from './answers';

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

/** What undoing a rule does to what it filed. Pure. */
export function undoRuleConsequence(summary: string, hitCount: number): string {
  if (hitCount === 0) return `${summary}. It has not filed anything yet.`;
  const filed = hitCount === 1 ? 'The transaction' : `The ${hitCount} transactions`;
  return `${summary}. ${filed} it filed ${hitCount === 1 ? 'goes' : 'go'} back to Questions. This cannot be redone.`;
}

/** The toast label for a cash count: the counted amount, in the question's currency. */
export function cashCountLabel(
  question: Pick<QuestionCard, 'amount' | 'transaction'>,
  countedMinor: number,
): string {
  const currency = question.amount?.currency ?? question.transaction?.amount.currency ?? 'LKR';
  return formatMoney({ minor: countedMinor, currency });
}

function toastAction(
  feedback: AnswerFeedback,
  onUndo: (ruleId: string) => void,
  onView: (transactionId: string) => void,
): ToastAction | undefined {
  const { undoRuleId, viewTransactionId } = feedback;
  if (undoRuleId !== undefined) {
    return {
      label: 'Undo',
      onClick: () => {
        onUndo(undoRuleId);
      },
    };
  }
  if (viewTransactionId !== undefined) {
    return {
      label: 'View',
      onClick: () => {
        onView(viewTransactionId);
      },
    };
  }
  return undefined;
}

/**
 * The toast after an answer, with Undo for a new rule or View for the transaction. A toast with
 * an action stays up for ACTION_TOAST_MS (≥ 8 s, UI run 6).
 */
export function showAnswerToast(
  feedback: AnswerFeedback,
  onUndo: (ruleId: string) => void,
  onView: (transactionId: string) => void,
): void {
  showToast(feedback.message, feedback.description, toastAction(feedback, onUndo, onView));
}

/**
 * A savings move the bank feed may already have made (`bank_feed_duplicate`, D-128): its words,
 * and Move anyway, which sends the same answer with confirmNotDuplicate. False for anything else.
 */
export function offerMoveAnyway(
  error: { title: string; message: string; refusal?: string },
  payload: AnswerPayload,
  resend: (payload: AnswerPayload) => void,
): boolean {
  if (error.refusal !== 'bank_feed_duplicate' || !('optionId' in payload)) return false;
  overrideToast(error, 'Move anyway', () => {
    resend({ ...payload, confirmNotDuplicate: true });
  });
  return true;
}

/** A refused answer or undo, in the error's own words. */
export function showProblemToast(error: { title: string; message: string }): void {
  problemToast(error);
}

/** After a rule was undone from a toast's Undo. */
export function showRuleUndoneToast(revertedCount: number): void {
  showToast(undoFeedback(revertedCount));
}
