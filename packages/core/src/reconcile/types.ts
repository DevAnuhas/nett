/**
 * Plain-data inputs and outputs of the reconciliation planners. The server loads these from the
 * database (RLS-scoped), calls a planner, and writes the returned plan in one transaction.
 */
import type {
  AccountKind,
  Currency,
  Minor,
  Money,
  QuestionDraft,
  RatePpm,
  TxnDraft,
  TxnKind,
  TxnSource,
  TxnState,
} from '../types.ts';
import type { OptionPool } from '../questions/choices.ts';
import type { QuestionEnv } from '../questions/drafts.ts';
import type { ClassifyContext } from '../rules/classify.ts';

export interface PlaceInfo {
  id: string;
  name: string;
  kind: AccountKind;
  currency: Currency;
  bankCode: string | null;
}

/** One line of an existing transaction. */
export interface ExistingLine {
  lineId: string;
  accountId: string;
  accountKind: AccountKind;
  amount: Minor;
  currency: Currency;
  /** clear_state; null for places that are not statement-backed. */
  clearState: 'pending' | 'cleared' | 'opening' | null;
}

/** A pending (not yet statement-cleared) line of a live estimate: what statement rows match. */
export interface PendingLine {
  lineId: string;
  transactionId: string;
  /** The place the line is on: the statement place, or Unassigned payment. */
  accountId: string;
  onUnassigned: boolean;
  amount: Minor;
  currency: Currency;
  purchaseDate: string;
  createdAt: string;
  merchant: string | null;
  description: string;
  kind: TxnKind;
  state: TxnState;
  source: TxnSource;
  /** Foreign-currency estimate as stated (FX estimates match within tolerance). */
  original: Money | null;
  /** Every line of the transaction (for rescaling and counter lines). */
  lines: readonly ExistingLine[];
  /** Its classification side is still Uncategorised / Unidentified (a question is open). */
  unclassified?: boolean;
  /** The account leg already has a booked feed observation, separate from a statement. */
  feedBooked?: boolean;
  /** Exact booking date when the feed supplied it. It is independent of the purchase date. */
  feedBookedOn?: string | null;
}

/** A clearing line (In transit / Unidentified) whose other side is another own place: pairable. */
export interface ClearingLine {
  lineId: string;
  transactionId: string;
  amount: Minor;
  currency: Currency;
  date: string;
  /** The own place on the other side of the transaction. */
  otherPlaceId: string;
  /** Open questions on the transaction (auto-resolved when paired). */
  openQuestionIds: readonly string[];
}

/** A recent transaction on the place (refund originals, fee_of targets). */
export interface RecentTxn {
  transactionId: string;
  date: string;
  /** Signed amount on the place. */
  amount: Minor;
  merchant: string | null;
  description: string;
  kind: TxnKind;
  /** Non-money lines (category/person/...) with their amounts. */
  counter: readonly { accountId: string; amount: Minor }[];
  /** Already refunded through refund_of links (positive). */
  refundedMinor: Minor;
}

export interface OwnPlaceRef {
  id: string;
  name: string;
  kind: AccountKind;
  /** account_number / account_suffix / payee_pattern aliases. */
  aliases: readonly {
    kind: 'card_last4' | 'account_number' | 'account_suffix' | 'payee_pattern';
    value: string;
  }[];
}

export interface PersonRef {
  id: string;
  name: string;
  payeePatterns: readonly string[];
  /** + they owe me, - I owe them (place currency). */
  owedMinor: Minor;
}

export interface IncomeProfileRef {
  accountId: string;
  name: string;
  payerPattern: string | null;
  expectedMinor: Minor | null;
  /** income_profiles.expected_day (1-31), null when not set. */
  expectedDay: number | null;
}

export interface LearnedFeePattern {
  remainderMinor: Minor;
  decision: 'split_fee' | 'no_fee';
}

/** Context shared by both planners. */
export interface PlanContext {
  env: QuestionEnv;
  pool: OptionPool;
  classify: ClassifyContext;
  people: readonly PersonRef[];
  incomeProfiles: readonly IncomeProfileRef[];
  ownPlaces: readonly OwnPlaceRef[];
  /** Fee patterns: the plug-in's known ones and the user's learned answers for this bank. */
  fees: {
    dispenseUnitMinor: Minor | null;
    knownRemaindersMinor: readonly Minor[];
    learned: readonly LearnedFeePattern[];
  };
}

/** Points at a transaction created by this plan (index into `created`) or an existing one. */
export type TxnRef = { kind: 'new'; index: number } | { kind: 'existing'; transactionId: string };

export interface PlannedQuestion {
  draft: QuestionDraft;
  /** Context entries that are transaction ids only known once the plan is written. */
  contextRefs?: Record<string, TxnRef>;
}

export type LinkKind = 'refund_of' | 'fee_of' | 'settles' | 'duplicate_of';

/** A transaction the plan creates. */
export interface PlannedTxn {
  draft: TxnDraft;
  /** Statement row it comes from (null for SMS / opening plug). */
  rowSeq: number | null;
  questions: PlannedQuestion[];
  /** Rules that applied (hit counts) and the template, if any. */
  appliedRuleIds: string[];
  templateId: string | null;
}

/** A learned FX rate (place currency per 1 original unit, x 1e6). */
export interface LearnedRate {
  accountId: string;
  from: Currency;
  to: Currency;
  ratePpm: RatePpm;
  observedOn: string;
}
