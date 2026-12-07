/** Inputs and the plan of a statement import (ARCHITECTURE.md §5.2). */
import type { Minor, ParsedStatement, RatePpm, RowClass, TxnDraft } from '../types.ts';
import type { ClassifyingAction } from '../rules/classify.ts';
import type { MatchMode } from './matching.ts';
import type { SelfCheck, SelfCheckFailure } from './selfcheck.ts';
import type {
  ClearingLine,
  LearnedRate,
  LinkKind,
  PendingLine,
  PlaceInfo,
  PlanContext,
  PlannedQuestion,
  PlannedTxn,
  RecentTxn,
  TxnRef,
} from './types.ts';

export interface ImportPlanInput {
  place: PlaceInfo;
  statement: ParsedStatement;
  /** parser.classifyRow for each row, in file order. */
  rowClasses: readonly RowClass[];
  /** Row fingerprints (rowFingerprints), in file order. */
  fingerprints: readonly string[];
  /** Fingerprints of this file already stored for the place (overlapping exports). */
  existingFingerprints: ReadonlySet<string>;
  ledger: {
    /** The place has cleared or opening lines (it has been reconciled before). */
    hasReconciled: boolean;
    /** Σ cleared + opening lines on the place. */
    clearedTotal: Minor;
    latestCheckpoint: { asOf: string; balance: Minor } | null;
  };
  /** Pending lines of live estimates on the place and on Unassigned payment. */
  pending: readonly PendingLine[];
  /** Estimated starting balances the user typed for the place (voided by the first import). */
  startingBalanceTxnIds: readonly string[];
  /** Pairable clearing lines whose other side is another own place. */
  clearing: readonly ClearingLine[];
  /** Transactions on the place in the 60 days before and during the period. */
  recent: readonly RecentTxn[];
  /** textKey(wallet name) -> wallet place id, for every wallet the rows name. */
  wallets: ReadonlyMap<string, string>;
  /** Transactions whose never_posted question was already answered (never flagged again). */
  neverPostedAnswered: ReadonlySet<string>;
  context: PlanContext;
}

export type ImportHold =
  | { kind: 'self_check_failed'; message: string; failure: SelfCheckFailure | null }
  | {
      kind: 'opening_mismatch';
      message: string;
      statementOpening: Minor;
      ledgerVerifiedBalance: Minor;
      ledgerVerifiedAsOf: string | null;
      difference: Minor;
    }
  | { kind: 'older_than_verified'; message: string; verifiedAsOf: string; lastRowDate: string }
  | { kind: 'currency_mismatch'; message: string };

export interface ImportCounts {
  rows: number;
  skippedDuplicates: number;
  matchedEstimates: number;
  created: number;
  feesSplit: number;
  feeLines: number;
  transfersPaired: number;
  refundsLinked: number;
  fxReplaced: number;
  flaggedNeverPosted: number;
  questionsRaised: number;
  openingAdjusted: boolean;
}

export type RowOutcome = 'matched' | 'created' | 'paired' | 'joined';

export interface PlannedMatch {
  rowSeq: number;
  lineId: string;
  transactionId: string;
  outcome: 'matched' | 'joined';
  mode: MatchMode;
  /** The line moves from Unassigned payment to the place. */
  moveToPlace: boolean;
  /** New amounts for lines of the transaction (FX or mismatch replacement), the matched line included. */
  lineAmounts: { lineId: string; amount: Minor }[];
  fxRatePpm: RatePpm | null;
  question: PlannedQuestion | null;
  postedDate: string;
  /**
   * The row names the payee/merchant better than the SMS did: when the estimate is still
   * unclassified and the user's rules / templates / history recognise the row, file it.
   */
  classification: MatchClassification | null;
  /** The estimate is still Uncategorised / Unidentified (its question is open). */
  unclassified: boolean;
  /**
   * The row names a person (payee alias) who owes less than this money in: settle what they owe,
   * keep the rest on Unidentified and ask person_overpaid (§5.5, D-025).
   */
  personCredit: { personId: string; settledMinor: Minor; question: PlannedQuestion } | null;
}

export interface MatchClassification {
  action: ClassifyingAction;
  classifiedVia: 'rule' | 'template' | 'history' | 'unknown' | 'builtin';
  ruleId: string | null;
  appliedRuleIds: string[];
  templateId: string | null;
  projectId: string | null;
  confidence: number;
}

export interface PlannedPairing {
  rowSeq: number;
  lineId: string;
  transactionId: string;
  resolveQuestionIds: string[];
  postedDate: string;
}

export interface OpeningPlan {
  clearedOn: string;
  /** Pending estimate lines before the period folded into the opening balance. */
  foldLineIds: string[];
  foldTxnIds: string[];
  /** Typed starting balances replaced by the statement. */
  voidTxnIds: string[];
  /** Opening-balance transaction (its place line gets clear_state 'opening'); null when zero. */
  plug: TxnDraft | null;
}

export interface PlannedLink {
  kind: LinkKind;
  from: TxnRef;
  to: TxnRef;
}

export interface ReconciledPlan {
  status: 'reconciled';
  selfCheck: SelfCheck;
  rows: { seq: number; fingerprint: string; outcome: RowOutcome }[];
  matches: PlannedMatch[];
  pairings: PlannedPairing[];
  created: PlannedTxn[];
  links: PlannedLink[];
  opening: OpeningPlan | null;
  neverPosted: { transactionId: string; question: PlannedQuestion }[];
  learnedRates: LearnedRate[];
  checkpoint: { asOf: string; balance: Minor };
  /** Σ cleared + opening lines on the place after writing the plan; must equal the closing balance. */
  expectedClearedTotal: Minor;
  counts: ImportCounts;
}

export interface HeldPlan {
  status: 'held';
  selfCheck: SelfCheck;
  hold: ImportHold;
  counts: ImportCounts;
}

export type ImportPlan = ReconciledPlan | HeldPlan;
