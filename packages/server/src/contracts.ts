/**
 * Server API contract: read models and inputs shared by the web app, the MCP server and the
 * ingest endpoint. Pinned — see docs/ARCHITECTURE.md §7. Additive changes are fine; renames or
 * shape changes need a DECISIONS.md entry and every consumer updated in the same commit.
 *
 * Conventions
 * - Amounts are Money { minor, currency } (integer minor units). Never floats.
 * - Dates are 'YYYY-MM-DD' strings; instants are ISO 8601 strings with offset.
 * - Ids are UUID strings.
 */
import type {
  AccountKind,
  Currency,
  Minor,
  Money,
  QuestionAnswer,
  QuestionKind,
  QuestionOption,
  RuleAction,
  SystemRole,
  TokenScope,
  TxnKind,
  TxnSource,
  TxnState,
  ClearState,
} from '@nett/core/types.ts';
import type { AiProfileFields, QuestionAiFields } from './contracts-ai.ts';
import type { HeldReason } from './contracts-held.ts';

// ------------------------------------------------------------------------------------------
// Accounts / places
// ------------------------------------------------------------------------------------------

export interface AccountSummary {
  id: string;
  kind: AccountKind;
  name: string;
  currency: Currency | null;
  bankCode: string | null;
  numberMasked: string | null;
  systemRole: SystemRole | null;
  isSpendable: boolean;
  icon: string | null;
  archived: boolean;
  /** Current balance = sum of all non-void lines (per currency; usually one). */
  balances: Money[];
  /** Statement-backed places only. */
  verification: AccountVerification | null;
  /** Cash places: the date (owner time zone) of the latest cash count. Null when never counted or not cash. */
  lastCountedOn: string | null;
  /** Investment places: the as-of date of the value shown (latest MMF price, or a manual asset's valued_on). Null otherwise. */
  valueAsOf: string | null;
}

export interface AccountVerification {
  /** Latest checkpoint: "Verified to the cent up to <asOf>". Null = never reconciled. */
  verifiedAsOf: string | null;
  verifiedBalance: Money | null;
  /** Lines after the checkpoint (estimated). "estimated since <estimatedSince>". */
  pendingCount: number;
  estimatedSince: string | null;
  /**
   * Whether `balances` is a real balance. True when something anchors it: a statement checkpoint,
   * an `opening` line from a first import, or a typed starting balance (a non-void opening_balance
   * transaction). False means the place is known only from SMS: `balances` is then the movement
   * since tracking began (since `estimatedSince`), not what the account holds, and Safe to spend
   * does not count it.
   */
  balanceKnown: boolean;
}

export interface CreateAccountInput {
  kind: Exclude<AccountKind, 'equity' | 'clearing'>;
  name: string;
  currency?: Currency; // required for bank/credit_card/cash/wallet/investment
  /** bank/credit_card: a bank's code; wallet: a provider's code (@nett/core/institutions.ts). */
  bankCode?: string;
  numberMasked?: string;
  isSpendable?: boolean;
  icon?: string;
  aliases?: { kind: 'card_last4' | 'account_number' | 'account_suffix' | 'payee_pattern'; value: string }[];
  /** Optional estimated starting balance (bank/cash/wallet). Replaced by the first statement. */
  startingBalanceMinor?: Minor;
}

export interface PersonBalance {
  personId: string;
  name: string;
  /** + they owe me, - I owe them. Per currency. */
  balances: Money[];
  lastActivity: string | null;
}

// ------------------------------------------------------------------------------------------
// Transactions
// ------------------------------------------------------------------------------------------

export interface LineView {
  id: string;
  accountId: string;
  accountName: string;
  accountKind: AccountKind;
  amount: Money;
  memo: string | null;
  clearState: ClearState | null;
  clearedOn: string | null;
}

export interface TransactionListItem {
  id: string;
  kind: TxnKind;
  state: TxnState;
  source: TxnSource;
  purchaseDate: string;
  postedDate: string | null;
  occurredAt: string | null;
  description: string;
  merchant: string | null;
  /** The money-side place shown in lists (bank/card/cash/wallet), if any. */
  account: { id: string; name: string } | null;
  /** Signed amount on that place (- out, + in); for nominal-only txns, the total. */
  amount: Money;
  /** Category / person / transfer target summary, e.g. 'Groceries', 'Kamal owes me', 'To Sampath'. */
  counterpartLabel: string;
  projectId: string | null;
  confidence: number;
  hasOpenQuestion: boolean;
  original: Money | null; // FX estimate as stated in the SMS
}

export interface TransactionFilter {
  accountId?: string;
  categoryId?: string;
  personId?: string;
  projectId?: string;
  state?: TxnState[];
  kind?: TxnKind[];
  from?: string;
  to?: string;
  search?: string; // description/merchant contains (case-insensitive)
  minAbsMinor?: Minor;
  limit?: number; // default 50, max 200
  cursor?: string; // opaque
}

export interface Page<T> {
  items: T[];
  nextCursor: string | null;
}

export interface EvidenceView {
  id: string;
  role: 'sms' | 'statement_row' | 'receipt' | 'manual' | 'agent';
  sms?: { sender: string; text: string; receivedAt: string };
  statementRow?: {
    importId: string;
    fileName: string | null;
    seq: number;
    txnDate: string;
    valueDate: string | null;
    description: string;
    amount: Money;
    balance: Money | null;
  };
  photo?: { url: string; mimeType: string }; // short-lived signed URL
  note?: string;
  createdAt: string;
}

export interface TransactionDetail extends TransactionListItem {
  lines: LineView[];
  evidence: EvidenceView[];
  links: {
    kind: 'refund_of' | 'fee_of' | 'settles' | 'duplicate_of';
    direction: 'from' | 'to';
    transactionId: string;
    description: string;
  }[];
  events: { kind: 'declined' | 'cancelled'; at: string | null; accountName: string | null; text: string }[];
  rule: { id: string; summary: string } | null;
  reviewReason: string | null;
  voidReason: string | null;
  note: string | null;
  fxRatePpm: number | null;
  questionId: string | null;
}

export interface AddTransactionInput {
  /** Fast add: '850 lunch' style. amount is positive; direction tells which way. */
  amount: Money;
  direction: 'out' | 'in';
  description: string;
  date?: string; // default today (owner time zone)
  accountId?: string; // default: cash wallet for 'out'; required for 'in'
  categoryId?: string; // out; default uncategorised -> question
  incomeAccountId?: string; // in
  personId?: string; // money to/from a person (lends, repayments)
  split?: { categoryId: string; shares: { personId: string; weight: number }[]; myWeight: number };
  projectId?: string;
  merchant?: string;
  note?: string;
  source?: 'manual' | 'agent';
  /**
   * The person saw the bank feed payments a `bank_feed_duplicate` refusal named and says this is a
   * different payment, so it is added all the same (D-128). Never sent before that refusal was shown.
   */
  confirmNotDuplicate?: boolean;
}

export interface EditTransactionInput {
  transactionId: string;
  /** Replace the non-money side (category/person/split/transfer target). */
  classify?: RuleAction;
  projectId?: string | null;
  description?: string;
  note?: string | null;
  saveAsRule?: boolean;
}

// ------------------------------------------------------------------------------------------
// SMS ingest
// ------------------------------------------------------------------------------------------

export interface IngestSmsInput {
  text: string;
  sender: string;
  receivedAt: string;
  via: 'shortcut' | 'web' | 'seed' | 'test';
  deviceId?: string;
  /**
   * The phone's id for this one message (D-133): a UUID, reused only when it retries the same
   * message. With one, only the same id within 31 days is a duplicate, so identical texts with
   * different ids are separate messages. Without one, the same text within ±15 minutes is.
   */
  deliveryId?: string;
}

/** Deliberately minimal: the device token is write-only and must learn nothing about the ledger. */
export interface IngestSmsResult {
  status: 'accepted' | 'duplicate' | 'dropped';
  /** Server-internal; not returned to devices. */
  detail?: {
    originalId?: string;
    outcome?:
      | 'estimated'
      | 'event'
      | 'joined'
      | 'ignored'
      | 'unrouted'
      | 'failed'
      | 'otp'
      | 'sender_not_allowed'
      | 'before_start';
    transactionId?: string;
    questionIds?: string[];
  };
}

// ------------------------------------------------------------------------------------------
// Statement import
// ------------------------------------------------------------------------------------------

export interface ImportStatementInput {
  fileName: string;
  bytes: Uint8Array;
  mimeType: string;
  /** Optional hint when the file does not name the account clearly. */
  accountId?: string;
  via: 'web' | 'mcp' | 'seed' | 'test';
}

export interface SelfCheckResult {
  ok: boolean;
  rowsChecked: number;
  failure?:
    | {
        kind: 'row_balance';
        seq: number;
        txnDate: string;
        description: string;
        expected: Money;
        printed: Money;
        difference: Money;
      }
    | { kind: 'closing'; expected: Money; printed: Money; difference: Money };
}

export interface ImportSummary {
  rows: number;
  skippedDuplicates: number; // rows already imported by an overlapping statement
  beforeStart: number; // rows dated before the first day Nett counts (profiles.track_from), left out
  matchedEstimates: number; // SMS/manual estimates confirmed
  created: number; // rows with no estimate (missed SMS, fees, interest, tax)
  feesSplit: number; // folded fees split onto fee lines
  feeLines: number; // rows that are fees in their own right
  transfersPaired: number;
  refundsLinked: number;
  fxReplaced: number; // foreign-currency estimates replaced by the LKR amount
  flaggedNeverPosted: number;
  questionsRaised: number;
  openingAdjusted: boolean; // first import: opening balance created
}

export interface ImportResult {
  importId: string | null; // null only for duplicate_file when nothing new was stored
  status: 'reconciled' | 'held' | 'failed' | 'duplicate_file';
  account: { id: string; name: string } | null;
  bankCode: string | null;
  format: string | null;
  periodStart: string | null;
  periodEnd: string | null;
  opening: Money | null;
  closing: Money | null;
  ledgerClosing: Money | null;
  difference: Money | null; // closing - ledgerClosing; zero when reconciled
  selfCheck: SelfCheckResult | null;
  heldReason: HeldReason | null;
  summary: ImportSummary | null;
  /** On success: 'Verified to the cent up to <date>'. */
  verifiedAsOf: string | null;
  createdAt: string;
  previousImportId?: string; // duplicate_file: the earlier import of the same bytes
}

// ------------------------------------------------------------------------------------------
// Questions and rules
// ------------------------------------------------------------------------------------------

/** A question as every client shows it, without the AI fields phase B adds (QuestionCard has them). */
export interface QuestionCardBase {
  id: string;
  kind: QuestionKind;
  prompt: string;
  detail: string | null;
  options: QuestionOption[];
  bestOptionId: string;
  amount: Money | null;
  urgent: boolean;
  transaction: TransactionListItem | null;
  createdAt: string;
}

/**
 * A question card, with its AI fields (docs/ai.md §10.1, contracts-ai.ts QuestionAiFields): where the
 * pre-selected option came from, and the question's remembered split ready to confirm (or null).
 */
export type QuestionCard = QuestionCardBase & QuestionAiFields;

export interface AnswerQuestionInput {
  questionId: string;
  answer: QuestionAnswer;
}

export interface AnswerQuestionResult {
  questionId: string;
  transactionId: string | null;
  /** "Saved as a rule" + Undo. */
  rule: { id: string; summary: string } | null;
  /** Other open questions this answer resolved (same rule applied to them). */
  autoResolvedQuestionIds: string[];
}

/** Question groups (contracts-5 §A) live in contracts-groups.ts; the pinned names are exported here. */
export type * from './contracts-groups.ts';
export type * from './contracts-workspace.ts';
export type * from './contracts-held.ts';
export type * from './contracts-account.ts';
export type * from './contracts-undo.ts';
export type * from './contracts-ai.ts';
export type * from './contracts-ai-model.ts';

export interface RuleView {
  id: string;
  summary: string; // 'Description contains "K PERERA" on ComBank -> Rent'
  accountId: string | null;
  matchField: 'description' | 'merchant';
  matchOp: 'contains' | 'starts_with' | 'equals';
  pattern: string;
  direction: 'debit' | 'credit' | 'any';
  action: RuleAction;
  hitCount: number;
  lastHitAt: string | null;
  active: boolean;
  createdVia: 'answer' | 'manual' | 'agent' | 'seed';
  createdAt: string;
  undoneAt: string | null;
}

export interface AddRuleInput {
  accountId?: string | null;
  matchField: 'description' | 'merchant';
  matchOp: 'contains' | 'starts_with' | 'equals';
  pattern: string;
  direction?: 'debit' | 'credit' | 'any';
  amountMinMinor?: Minor;
  amountMaxMinor?: Minor;
  action: RuleAction;
  /** Also apply to existing transactions that are still uncategorised / need review. Default true. */
  applyToExisting?: boolean;
  createdVia?: 'manual' | 'agent';
}

export interface UndoRuleResult {
  ruleId: string;
  /** Transactions the rule had filed that went back to review (each gets a question again). */
  revertedTransactionIds: string[];
}

// ------------------------------------------------------------------------------------------
// Cash, people, shared bills, receipts
// ------------------------------------------------------------------------------------------

export interface RecordCashCountInput {
  countedMinor: Minor;
  accountId?: string; // default cash wallet
}

export interface CashCountResult {
  countId: string;
  expected: Money;
  counted: Money;
  /** expected - counted. Positive = untracked spending, posted as one 'Cash, untracked' line. */
  gap: Money;
  transactionId: string | null;
}

export interface SettlePersonInput {
  personId: string;
  amount: Money; // positive
  direction: 'they_paid_me' | 'i_paid_them';
  accountId: string; // bank/cash/wallet where the money moved
  date?: string;
  note?: string;
  /**
   * The person saw the bank feed payments a `bank_feed_duplicate` refusal named and says this is a
   * different payment, so it is recorded all the same (D-128, D-134). Never sent before that
   * refusal was shown; without a likely duplicate it changes nothing.
   */
  confirmNotDuplicate?: boolean;
}

export interface SharedBillTemplateInput {
  id?: string;
  name: string;
  matchPattern: string;
  accountId?: string | null;
  myCategoryId: string;
  myWeight: number;
  shares: { personId: string; weight: number }[];
  active?: boolean;
}

export interface AttachReceiptInput {
  bytes: Uint8Array;
  mimeType: string;
  fileName?: string;
  /** Agent-extracted fields. Nett never reads images itself. */
  extracted?: {
    merchant?: string;
    date?: string;
    total?: Money;
    categoryId?: string;
    items?: { label: string; amount?: Money }[];
    note?: string;
  };
  /** Attach to an existing transaction instead of creating one. */
  transactionId?: string;
  /** Paying account if known; otherwise 'Unassigned payment' until the SMS/statement line joins it. */
  accountId?: string;
  via: 'web' | 'mcp';
  /**
   * The person saw the bank feed payments a `bank_feed_duplicate` refusal named and says this is a
   * different payment, so it is recorded all the same (D-128, D-134). Never sent before that
   * refusal was shown; without a likely duplicate it changes nothing.
   */
  confirmNotDuplicate?: boolean;
}

export interface AttachReceiptResult {
  originalId: string;
  transactionId: string;
  created: boolean; // false = attached to an existing transaction
  joined: boolean; // true = matched an existing card/bank line
}

// ------------------------------------------------------------------------------------------
// Planning
// ------------------------------------------------------------------------------------------

export interface SafeToSpend {
  /** The hero number. Never negative; see overBy. */
  today: Money;
  overBy: Money | null;
  cycle: {
    id: string | null;
    startsOn: string;
    endsOn: string;
    daysLeft: number; // including today
    income: Money | null;
    savings: { proposed: Money; status: 'none' | 'proposed' | 'confirmed' | 'skipped' } | null;
    reserved: Money;
    spentPersonal: Money; // excludes project-tagged spending, transfers, asset moves
    spentToday: Money;
    remaining: Money; // pool - spent
  } | null;
  /** True when there is no cycle yet (no income seen): number is based on spendable balance. */
  provisional: boolean;
  spendableBalance: Money;
  explanation: string; // one plain sentence
}

export interface SpendingQuery {
  from?: string; // default: current cycle start (or month start)
  to?: string;
  groupBy?: 'category' | 'merchant' | 'project' | 'day';
  includeProjects?: boolean; // default false for personal view
}

export interface SpendingReport {
  from: string;
  to: string;
  currency: Currency;
  total: Money;
  groups: {
    key: string;
    label: string;
    total: Money;
    count: number;
    cap: Money | null;
    capUsedBps: number | null;
  }[];
}

export interface PlanView {
  savings: {
    mode: 'none' | 'fixed' | 'percent';
    value: number;
    fromAccountId: string | null;
    toAccountId: string | null;
  };
  reserved: Money;
  defaultCycleDays: number;
  incomeProfiles: {
    accountId: string;
    name: string;
    isSalary: boolean;
    payerPattern: string | null;
    expected: Money | null;
    expectedDay: number | null;
  }[];
  caps: { categoryId: string; name: string; cap: Money; spent: Money }[];
  sharedBills: (SharedBillTemplateInput & { id: string; hitCount: number })[];
  projects: { id: string; name: string; status: string; budget: Money | null; spent: Money }[];
}

export type SetPlanInput =
  | {
      section: 'savings';
      mode: 'none' | 'fixed' | 'percent';
      value: number;
      fromAccountId?: string;
      toAccountId?: string;
    }
  | { section: 'reserved'; amountMinor: Minor }
  | {
      section: 'income';
      accountId?: string;
      name?: string;
      isSalary: boolean;
      payerPattern?: string | null;
      expectedMinor?: Minor | null;
      expectedDay?: number | null;
    }
  | { section: 'cap'; categoryId: string; capMinor: Minor | null } // null removes the cap
  | { section: 'shared_bill'; template: SharedBillTemplateInput }
  | { section: 'goal'; goal: GoalInput }
  | { section: 'holding'; holding: HoldingInput }
  | {
      section: 'holding_price';
      holdingId: string;
      priceMicro: number;
      asOf: string;
      source?: 'manual' | 'agent' | 'fetched';
    }
  | {
      section: 'project';
      project: {
        id?: string;
        name: string;
        budgetMinor?: Minor | null;
        status?: 'active' | 'done' | 'archived';
      };
    }
  | {
      section: 'savings_decision';
      cycleId: string;
      decision: 'confirm' | 'skip';
      amountMinor?: Minor;
      /** Move it even if the bank feed may already have it, once the person said so (D-128). */
      confirmNotDuplicate?: boolean;
    };

export interface GoalInput {
  id?: string;
  name: string;
  currency?: Currency;
  targetMode: 'fixed' | 'per_unit';
  targetMinor?: Minor;
  unitLabel?: string;
  unitPriceMinor?: Minor;
  quantityMilli?: number;
  depositBps?: number | null;
  fundingAccountIds?: string[];
  fundingHoldingIds?: string[];
  targetDate?: string | null;
  archived?: boolean;
}

export interface GoalView {
  id: string;
  name: string;
  target: Money; // after deposit share
  fullPrice: Money; // before deposit share
  saved: Money;
  progressBps: number;
  monthlySavingRate: Money; // observed over the last 3 cycles (or plan savings if no history)
  projectedDate: string | null; // null when rate <= 0
  targetDate: string | null;
  onTrack: boolean | null;
  explanation: string; // 'At Rs 45,000.00 a month you reach it in Aug 2028.'
  unitLabel: string | null;
  unitPrice: Money | null;
  quantityMilli: number | null;
  depositBps: number | null;
}

export interface HoldingInput {
  id?: string;
  accountId?: string; // investment place; created if omitted
  kind: 'mmf' | 'fixed_deposit' | 'manual_asset';
  name: string;
  currency?: Currency;
  unitsMicro?: number;
  principalMinor?: Minor;
  rateBps?: number;
  startDate?: string;
  maturityDate?: string;
  reminderDays?: number;
  manualValueMinor?: Minor;
  valuedOn?: string;
  closed?: boolean;
}

export interface HoldingView {
  id: string;
  accountId: string;
  kind: 'mmf' | 'fixed_deposit' | 'manual_asset';
  name: string;
  value: Money; // market/accrued value today
  costBasis: Money; // sum of ledger lines on the investment place
  gain: Money;
  priceAsOf: string | null;
  priceStale: boolean; // mmf price older than 7 days
  maturityDate: string | null;
  daysToMaturity: number | null;
  detail: string; // '1,234.567890 units x Rs 35.4567 (28 Nov)'
}

// ------------------------------------------------------------------------------------------
// Access: devices, agent tokens, OAuth grants, audit, push
// ------------------------------------------------------------------------------------------

export interface DeviceView {
  id: string;
  name: string;
  tokenPrefix: string;
  createdAt: string;
  lastUsedAt: string | null;
  revokedAt: string | null;
  smsCount: number;
}
export interface CreatedSecret<T> {
  item: T;
  /** Shown once. Never stored in plain text. */ token: string;
}

export interface AgentTokenView {
  id: string;
  name: string;
  scope: TokenScope;
  tokenPrefix: string;
  createdAt: string;
  lastUsedAt: string | null;
  expiresAt: string | null;
  revokedAt: string | null;
}
export interface OAuthGrantView {
  id: string;
  clientId: string;
  clientName: string | null;
  scope: TokenScope;
  createdAt: string;
  lastUsedAt: string | null;
  revokedAt: string | null;
}

export interface AuditEntryView {
  id: number;
  at: string;
  actorType: 'web' | 'device' | 'agent_token' | 'oauth' | 'system';
  actorLabel: string | null;
  action: string;
  targetType: string | null;
  targetId: string | null;
  outcome: 'ok' | 'denied' | 'error';
}

/** The four onboarding steps, one flag each. */
export interface SetupSteps {
  accountsDone: boolean;
  shortcutDone: boolean;
  firstImportDone: boolean;
  agentDone: boolean;
}

/** The profile; phase B1 adds the AI switch and consent (AiProfileFields, docs/ai.md §8). */
export interface ProfileView extends AiProfileFields {
  userId: string;
  email: string | null;
  displayName: string | null;
  baseCurrency: Currency;
  timeZone: string;
  pushThresholdMajor: number;
  digestHour: number;
  cashCheckWeekday: number;
  /**
   * Setup steps. The four flags: the owner continued past the step or its thing exists (D-034),
   * for progress and check marks. `continued`: only the steps left with Continue, which is where
   * /onboarding resumes, so adding a second account does not jump ahead.
   */
  onboarding: SetupSteps & { dismissed: boolean; continued: SetupSteps };
  isDemo: boolean;
  trackFrom: string | null; // YYYY-MM-DD: the first day Nett counts (null: everything counts)
}

export interface ImportStatusView {
  trackFrom: string | null; // the first day Nett counts: statement rows and SMS before it are left out
  imports: ImportResult[];
  accounts: {
    id: string;
    name: string;
    verifiedAsOf: string | null;
    estimatedSince: string | null;
    pendingCount: number;
  }[];
}

export type * from './contracts-capture.ts';
