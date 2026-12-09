/**
 * Question groups (contracts-5 §A; ARCHITECTURE.md §6.4). Pinned shapes, split out of contracts.ts
 * only to keep that file under the line limit; contracts.ts exports every name.
 */
import type { Money, QuestionAnswer, QuestionKind, QuestionOption } from '@nett/core/types.ts';
import type { QuestionAiFields } from './contracts-ai.ts';
import type { QuestionCard, TransactionListItem } from './contracts.ts';

/** Open classify questions one answer and one rule file together (contracts-5 §A, ARCHITECTURE §6.4). */
export interface QuestionGroup {
  key: string; // questionGroupKey; `#<kind>#<currency>` appended only when one key splits into groups
  label: string; // display name, e.g. 'SAMPLE CAFE' (merchant, else the pattern)
  kind: QuestionKind; // every member has this kind
  count: number; // open questions in the group (>= 2)
  total: Money; // sum of member amounts (absolute), one currency
  firstDate: string; // YYYY-MM-DD, earliest member purchase date
  lastDate: string; // YYYY-MM-DD, latest
  options: QuestionOption[]; // from the representative member
  bestOptionId: string;
  /** Classification and memory for this one payment. Applying a preview does not file the group. */
  ai?: QuestionAiFields;
  representativeQuestionId: string; // the member whose options are shown (most recent)
  sample: TransactionListItem[]; // up to 3 members, newest first (evidence)
  /** Web display hint for a published asset. */
  logoId?: string;
}

export interface ReviewProgress {
  taught: number; // distinct group keys resolved in the current backlog
  total: number; // taught + open groups
}

/**
 * A bank SMS Nett kept without adding a payment, because a bank feed posting may already be the
 * same movement (D-128). It carries the parsed facts, never the message text.
 */
export interface HeldBankMessage {
  originalId: string;
  accountId: string | null;
  receivedAt: string; // ISO instant
  /** Signed, negative is money out; null for a message held before its facts were kept. */
  amount: Money | null;
  date: string | null; // YYYY-MM-DD in the owner's time zone
  reason: 'bank_feed_overlap';
  message: string; // what happened and what to do, for people
}

export interface ReviewQueue {
  groups: QuestionGroup[]; // count >= 2, sorted by total desc (then count desc, key)
  singles: QuestionCard[]; // every other open question, existing order
  progress: ReviewProgress | null; // null when there are no open groups
  /** Bank messages held in the last 31 days, newest first. Present only when there are any. */
  heldMessages?: HeldBankMessage[];
}

export interface AnswerGroupInput {
  groupKey: string;
  answer: QuestionAnswer; // must be an answer a rule can be derived from
  // With an optionId answer: the representativeQuestionId the client read the option from. Option
  // ids are positions in one question's list; the answer is resolved against this question.
  questionId?: string;
}

export interface AnswerGroupResult {
  groupKey: string;
  rule: { id: string; summary: string }; // always saved: a group answer teaches
  resolvedQuestionIds: string[];
  transactionIds: string[];
}
