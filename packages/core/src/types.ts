/**
 * Nett domain contract. Mirrors supabase/migrations/*_init.sql. Pinned: change only with
 * a matching migration and a note in docs/DECISIONS.md.
 *
 * Runtime-agnostic (Node + Deno): no imports from node:*, no DOM.
 * Relative imports always carry the `.ts` extension (Deno requirement).
 */

// ------------------------------------------------------------------------------------------
// Money
// ------------------------------------------------------------------------------------------

/** ISO 4217 code, upper-case. */
export type Currency = string;

/** Integer minor units (cents). Always a safe integer; never a float. */
export type Minor = number;

export interface Money {
  readonly minor: Minor;
  readonly currency: Currency;
}

/** Exchange rate as integer parts-per-million: target-currency major units per 1 source unit x 1e6. */
export type RatePpm = number;

// ------------------------------------------------------------------------------------------
// Enums (mirror Postgres enums one-to-one)
// ------------------------------------------------------------------------------------------

export const ACCOUNT_KINDS = [
  'bank',
  'credit_card',
  'cash',
  'wallet',
  'investment',
  'person',
  'income',
  'expense',
  'equity',
  'clearing',
] as const;
export type AccountKind = (typeof ACCOUNT_KINDS)[number];

/** Places whose lines must match the place currency and which carry a balance the user owns. */
export const ASSET_KINDS = [
  'bank',
  'credit_card',
  'cash',
  'wallet',
  'investment',
] as const satisfies readonly AccountKind[];
/** Places reconciled against bank statements. */
export const STATEMENT_KINDS = ['bank', 'credit_card'] as const satisfies readonly AccountKind[];

export const SYSTEM_ROLES = [
  'cash_wallet',
  'opening_balances',
  'asset_sales',
  'in_transit',
  'unassigned_payment',
  'unidentified',
  'fx_clearing',
  'uncategorised',
  'bank_fees',
  'tax',
  'cash_untracked',
  'interest',
  'other_income',
] as const;
export type SystemRole = (typeof SYSTEM_ROLES)[number];

export const TXN_STATES = ['estimated', 'confirmed', 'needs_review', 'void'] as const;
export type TxnState = (typeof TXN_STATES)[number];

export const TXN_KINDS = [
  'purchase',
  'refund',
  'transfer',
  'atm_withdrawal',
  'cash_deposit',
  'income',
  'interest',
  'fee',
  'tax',
  'shared_bill',
  'settlement',
  'cash_gap',
  'opening_balance',
  'asset_sale',
  'investment',
  'adjustment',
  'other',
] as const;
export type TxnKind = (typeof TXN_KINDS)[number];

export const TXN_SOURCES = ['sms', 'statement', 'manual', 'agent', 'photo', 'system'] as const;
export type TxnSource = (typeof TXN_SOURCES)[number];

export const CLEAR_STATES = ['pending', 'cleared', 'opening'] as const;
export type ClearState = (typeof CLEAR_STATES)[number];

export const ACTOR_TYPES = ['web', 'device', 'agent_token', 'oauth', 'system'] as const;
export type ActorType = (typeof ACTOR_TYPES)[number];

export type TokenScope = 'read' | 'read_write';

/** Machine codes for transactions.review_reason. */
export const REVIEW_REASONS = [
  'never_posted', // estimate not seen on a statement within the posting window
  'cancel_ambiguous', // cancellation SMS matched 0 or >1 open authorisations
  'amount_mismatch', // statement amount differs from estimate beyond tolerance (non-FX)
  'possible_duplicate',
  'unrouted', // identifier did not match any account
] as const;
export type ReviewReason = (typeof REVIEW_REASONS)[number];

// ------------------------------------------------------------------------------------------
// Bank parser plug-ins (see packages/core/src/parsers/README.md)
// ------------------------------------------------------------------------------------------

/** Identifier the SMS/statement uses to name the account. */
export type AccountRef =
  | { kind: 'card_last4'; value: string } // ComBank "#1234"
  | { kind: 'account_suffix'; value: string } // Sampath "AC **0001" -> '0001'
  | { kind: 'account_number'; value: string }; // ComBank credit "8000000001", statements

export interface SmsInput {
  text: string;
  sender: string;
  /** When the phone received it (ISO 8601 with offset). Used when the SMS has no date. */
  receivedAt: string;
  /** Owner's IANA time zone for interpreting local SMS timestamps. */
  timeZone: string;
}

/** Where a figure sits in a raw text: [start, end), in UTF-16 code units. */
export interface TextSpan {
  start: number;
  end: number;
}

/**
 * What a bank's alert says in its opening when the rest of it does not read exactly (D-139): the
 * amount, the account, which way the money went, and the day it stamps, if one reads. Never booked
 * as is: the message is held and asked.
 */
export interface SmsOpening {
  amount: Money;
  /** The account the text names, or null when it names none (the question offers every one). */
  account: AccountRef | null;
  direction: 'out' | 'in';
  /** The day to ask with: the alert's stamp, unless it is too far ahead of the arrival to be one. */
  occurredAt: string | null;
  /** The stamp as printed, too far ahead or not: what tells two held texts apart on a retry. */
  stamp: string | null;
  /** Where the opening's figure ('LKR 500.00') sits in the raw text: the one part left unmasked. */
  figure: TextSpan | null;
}

export type ParsedSms =
  | {
      type: 'card_purchase';
      account: AccountRef;
      merchantRaw: string; // descriptor as printed, e.g. 'SAMPLE CAFE COLOMBO 05 LK'
      merchant: string; // normalised key, e.g. 'SAMPLE CAFE'
      country?: string; // 'LK', 'US', ...
      amount: Money; // in the currency the SMS states (may be foreign)
      occurredAt: string; // ISO 8601 with offset
      channel: 'pos' | 'ecom' | 'card';
    }
  | {
      type: 'atm_withdrawal';
      account: AccountRef;
      location: string;
      amount: Money; // as stated; may include a folded fee (Sampath)
      occurredAt: string;
      feeFolded: boolean; // bank folds the ATM fee into this amount
    }
  | {
      type: 'account_credit';
      account: AccountRef;
      amount: Money;
      occurredAt: string; // SMS time on the receive date
      channel: string; // e.g. 'DIGITAL BANKING DIVISION'
    }
  | {
      type: 'transfer_out';
      account: AccountRef;
      amount: Money;
      occurredAt: string;
      reference?: string;
    }
  | {
      type: 'declined';
      account: AccountRef | null; // ComBank declines do not name the card
      merchantRaw: string;
      merchant: string;
      amount: Money;
      occurredAt: string;
      reason?: string;
    }
  | {
      type: 'cancelled';
      account: AccountRef;
      merchantPrefix: string; // name as printed; void the latest open auth whose merchant starts with it
    }
  | { type: 'otp' } // must be dropped, never stored
  | { type: 'unrecognised' };

/** What an SMS parser reports when the text is a bank alert (everything but OTP / unrecognised). */
export type SmsAlertType = Exclude<ParsedSms['type'], 'otp' | 'unrecognised'>;

/**
 * Content signatures of each alert type a bank's SMS parser reads: regular-expression sources,
 * matched against the message text (never the sender), written in the subset ICU and JavaScript
 * agree on (parsers/shortcut.ts). The iPhone Shortcut sends a text only when one of them matches.
 */
export type SmsAlertSignatures = Readonly<Partial<Record<SmsAlertType, readonly string[]>>>;

export interface StatementRow {
  seq: number;
  txnDate: string; // YYYY-MM-DD (bank transaction/posting date)
  valueDate: string | null; // YYYY-MM-DD effective date when given
  description: string;
  amount: Minor; // signed: + in, - out
  balance: Minor | null; // running balance as printed
}

export interface ParsedStatement {
  bankCode: string;
  format: string; // e.g. 'combank-csv-v1'
  account: AccountRef; // usually account_number
  currency: Currency;
  periodStart: string; // YYYY-MM-DD
  periodEnd: string; // YYYY-MM-DD
  opening: Minor; // derived from first row when the file has no opening field
  closing: Minor; // derived from last row balance when the file has no closing field
  openingDerived: boolean;
  closingDerived: boolean;
  rows: StatementRow[];
}

export type StatementParseResult =
  | { ok: true; statement: ParsedStatement }
  | { ok: false; error: string; detail?: string };

/** A folded-fee convention the bank is known to use. */
export interface KnownFeePattern {
  kind: 'atm_folded';
  /** Notes are dispensed in multiples of this (minor units). remainder = amount mod unit. */
  dispenseUnitMinor: Minor;
  /** Remainders known to be fees for this bank (minor units). Others ask once. */
  knownFeeRemaindersMinor: Minor[];
}

/** How the bank describes a statement row, used by classification before rules. */
export type RowClass =
  | { kind: 'card_purchase'; merchant: string; channel: 'pos' | 'ecom' | 'card' }
  | { kind: 'atm_withdrawal'; location: string }
  | { kind: 'cash_deposit'; location: string }
  | { kind: 'fee'; label: string; relatedPayee?: string } // e.g. 'IB CEFT CHGS <payee>'
  | { kind: 'interest'; label: string }
  | { kind: 'tax'; label: string; credit: boolean } // credit = tax refund/credit
  | { kind: 'reversal'; merchant: string } // PUR REV / eCom/REV / REV mmdd PP / RETURN SAV
  | { kind: 'wallet'; wallet: string; merchant: string } // PAYPAL *X, PP*1234CODE
  | { kind: 'transfer'; counterparty: string } // bare payee / numeric ref / CEFT
  | { kind: 'unknown' };

export interface BankParser {
  /** Stable id, also stored in accounts.bank_code. */
  readonly bankCode: string;
  readonly displayName: string;
  readonly parserVersion: string;
  /** SMS sender ids this bank uses (server allow-list). */
  readonly smsSenders: readonly string[];
  /** One entry per alert type `parseSms` can return, each with at least one content signature. */
  readonly smsAlertSignatures: SmsAlertSignatures;
  readonly feePatterns: readonly KnownFeePattern[];
  /** Typical days between purchase and posting; informs matching windows. */
  readonly postingWindowDays: { before: number; after: number };

  parseSms: (input: SmsInput) => ParsedSms;
  /** The opening of a text `parseSms` reads as unrecognised, when it opens like this bank's alert. */
  readSmsOpening?: (input: SmsInput) => SmsOpening | null;
  /** The card a cancellation names when `parseSms` cannot read it whole: to ask which purchase. */
  readUnreadCancel?: (input: SmsInput) => AccountRef | null;
  /** True when this plug-in recognises the file (cheap check on name + first bytes). */
  sniffStatement: (fileName: string, bytes: Uint8Array) => boolean;
  parseStatement: (fileName: string, bytes: Uint8Array) => StatementParseResult;
  classifyRow: (row: StatementRow) => RowClass;
}

// ------------------------------------------------------------------------------------------
// Ledger drafts (pure core output, persisted by packages/server)
// ------------------------------------------------------------------------------------------

/** Reference to a place: a concrete id, or a system role/person/category resolved at write time. */
export type PlaceRef = { by: 'id'; accountId: string } | { by: 'role'; role: SystemRole };

export interface LineDraft {
  place: PlaceRef;
  amount: Minor; // + into the place, - out of it
  currency: Currency;
  memo?: string;
  /** Statement row this line is cleared by (bank/credit_card lines only). */
  statementRowSeq?: number;
}

/** What filed a payment's current classification, used to build trusted merchant history. */
export type ClassifiedVia =
  | 'answer'
  | 'entry'
  | 'edit'
  | 'rule'
  | 'template'
  | 'history'
  | 'ai'
  | 'builtin'
  | 'agent'
  | 'unknown';

export interface TxnDraft {
  kind: TxnKind;
  state: TxnState;
  source: TxnSource;
  purchaseDate: string;
  postedDate?: string | null;
  occurredAt?: string | null;
  description: string;
  merchant?: string | null;
  confidence: number; // 0..100
  classifiedVia?: ClassifiedVia;
  projectId?: string | null;
  ruleId?: string | null;
  original?: Money | null; // foreign-currency estimate as stated
  fxRatePpm?: RatePpm | null;
  reviewReason?: ReviewReason | null;
  note?: string | null;
  lines: LineDraft[]; // must balance per currency (assertBalanced)
}

// ------------------------------------------------------------------------------------------
// Rules
// ------------------------------------------------------------------------------------------

export type RuleAction =
  | { type: 'categorize'; categoryId: string }
  | { type: 'person'; personId: string } // whole amount to/from a person
  // Split weights (myWeight and each share's): non-negative integers, at least one above zero (`allocate`).
  | { type: 'split'; categoryId: string; shares: { personId: string; weight: number }[]; myWeight: number }
  | { type: 'transfer'; toAccountId: string } // own-account transfer
  | { type: 'income'; incomeAccountId: string }
  | { type: 'tag'; projectId: string }; // additive: combine with another rule

export interface Rule {
  id: string;
  accountId: string | null;
  matchField: 'description' | 'merchant';
  matchOp: 'contains' | 'starts_with' | 'equals';
  pattern: string; // normalised upper-case
  direction: 'debit' | 'credit' | 'any';
  amountMinMinor: Minor | null;
  amountMaxMinor: Minor | null;
  action: RuleAction;
  active: boolean;
  createdAt: string;
}

// ------------------------------------------------------------------------------------------
// Questions
// ------------------------------------------------------------------------------------------

export const QUESTION_KINDS = [
  'categorize', // what was this spend/income?
  'transfer_or_spend', // unclear outgoing/incoming transfer
  'cancel_ambiguous', // which authorisation was cancelled?
  'fee_pattern', // new folded-fee remainder: fee or cash?
  'never_posted', // estimate never appeared on the statement
  'route_account', // unknown card/account identifier
  'amount_mismatch', // statement amount differs from the estimate
  'cash_count', // weekly: how much cash do you have?
  'savings_transfer', // payday: move savings first?
  'person_overpaid', // incoming from a person exceeds what they owe
  'sms_unsure', // a bank SMS a learned wording could not read surely: which way, which account (D-132)
] as const;
export type QuestionKind = (typeof QUESTION_KINDS)[number];

/** Deterministic effect of choosing an option. Applied by packages/server review use-cases. */
export type OptionAction =
  | { type: 'categorize'; categoryId: string }
  | { type: 'person'; personId: string }
  | { type: 'split'; categoryId: string; shares: { personId: string; weight: number }[]; myWeight: number }
  | { type: 'transfer'; toAccountId: string }
  | { type: 'income'; incomeAccountId: string }
  | { type: 'asset_sale' } // money in from a one-off sale: Asset sales, kind asset_sale, never income
  | { type: 'void'; reason: string }
  | { type: 'keep' } // leave as is (e.g. still pending)
  | { type: 'void_transaction'; transactionId: string } // cancel_ambiguous: void this one
  | { type: 'route_account'; accountId: string }
  | { type: 'new_account'; kind: 'bank' | 'credit_card'; bankCode: string }
  | { type: 'fee_split'; feeMinor: Minor }
  | { type: 'no_fee' }
  | { type: 'accept_statement_amount' }
  | { type: 'confirm_savings'; amountMinor: Minor }
  | { type: 'skip_savings' }
  | { type: 'cash_count' } // numeric input supplied with the answer
  | { type: 'something_else' } // UI/agent supplies a custom answer
  | { type: 'sms_out'; accountId: string } // sms_unsure: money out of this account
  | { type: 'sms_in'; accountId: string } // sms_unsure: money into this account
  | { type: 'sms_dismiss' }; // sms_unsure: not a payment, nothing posts

export interface QuestionOption {
  id: string; // stable within the question: 'a', 'b', 'c', 'd', 'other'
  label: string; // short, tap-able: 'Groceries', 'Kamal owes me', 'Transfer to Sampath'
  hint?: string;
  action: OptionAction;
  /** Offer "Save as a rule" for this option (true for categorize/person/split/transfer/income). */
  rulable: boolean;
}

export interface QuestionDraft {
  kind: QuestionKind;
  prompt: string; // one line, plain: 'Rs 15,000.00 to K PERERA on 3 Nov. What was it?'
  detail?: string;
  options: QuestionOption[]; // best guess first; 2-4 + { id: 'other', action: something_else }
  bestOptionId: string;
  /** Which transaction the question is about: the one created alongside it, or an existing one. */
  subject?: { kind: 'new' } | { kind: 'existing'; transactionId: string };
  amount?: Money;
  urgent: boolean;
  dedupeKey: string;
  context?: Record<string, unknown>;
}

/** An answer as submitted by web, push or MCP. */
export type QuestionAnswer =
  | {
      optionId: string;
      saveAsRule?: boolean;
      cashCountedMinor?: Minor;
      /** Confirm savings the bank feed may already have moved: the person said it is another transfer. */
      confirmNotDuplicate?: boolean;
    }
  | {
      custom:
        | { type: 'categorize'; categoryId: string }
        | { type: 'person'; personId: string }
        | {
            type: 'split';
            categoryId: string;
            shares: { personId: string; weight: number }[];
            myWeight: number;
          }
        | { type: 'transfer'; toAccountId: string }
        | { type: 'income'; incomeAccountId: string }
        | { type: 'asset_sale' }
        | { type: 'void'; reason: string };
      saveAsRule?: boolean;
    };
