/**
 * Data model of the synthetic scenario generator. A story is a timeline of bank statement rows,
 * SMS and facts (what each event means). Scenarios are slices of a story; expected.json is
 * computed from the facts, never typed by hand. Schema of expected.json: ExpectedJson below and
 * packages/core/test/fixtures/scenarios/README.md.
 */
import type { Minor, Money, ParsedSms, QuestionKind } from '../../../packages/core/src/types.ts';

export type Bank = 'combank' | 'sampath';

export const ACCOUNTS = {
  combank: {
    bankCode: 'combank',
    name: 'ComBank savings',
    accountNumber: '8000000001',
    cardLast4: '1234',
    currency: 'LKR',
    smsSender: 'COMBANK',
  },
  sampath: {
    bankCode: 'sampath',
    name: 'Sampath savings',
    accountNumber: '100000000001',
    accountSuffix: '0001',
    currency: 'LKR',
    smsSender: 'SAMPATHTXN',
  },
} as const;

export const PEOPLE = ['Ama Perera', 'Kamal Silva', 'Nimal Fernando'] as const;
export type Person = (typeof PEOPLE)[number];

/**
 * payee_pattern alias of each person in the assumed ledger: their name as the banks print it on
 * statement rows. A statement credit naming the alias settles that person (§5.5, D-025).
 */
export const PERSON_ALIASES: Readonly<Record<Person, string>> = {
  'Ama Perera': 'AMA PERERA',
  'Kamal Silva': 'KAMAL SILVA',
  'Nimal Fernando': 'NIMAL FERNANDO',
};

export const EMPLOYER = 'ACME HOLDINGS PVT LTD';
export const TIME_ZONE = 'Asia/Colombo';

/** Owner-local date and time, e.g. { date: '2026-11-17', time: '14:34:00' }. */
export interface LocalStamp {
  date: string;
  time: string;
}

export interface RowRecord {
  id: string;
  bank: Bank;
  txnDate: string;
  valueDate?: string;
  description: string;
  amount: Minor; // signed: + in, - out
  /** Insertion order: ties on the same date keep the order events were written in. */
  order: number;
}

export interface SmsRecord {
  id: string;
  sender: string;
  text: string;
  receivedAt: string; // ISO 8601 with +05:30
  order: number;
}

export type QuestionAnswer =
  | { type: 'categorize'; category: string }
  | { type: 'split'; category: string; people: Person[]; equal: true }
  | { type: 'income'; source: string }
  | { type: 'person'; person: Person; meaning: 'repaid_me' | 'i_lent' }
  | { type: 'investment'; place: string }
  | { type: 'asset_sale' }
  | { type: 'category_transfer'; category: string };

/** What an event means. Every statement row and SMS is covered by exactly one fact. */
export type Fact =
  | {
      kind: 'purchase';
      id: string;
      bank: Bank;
      merchant: string; // normalised key the engine will see
      date: string; // purchase date
      amountMinor: Minor; // positive, LKR as posted (or as estimated when it never posts)
      original?: Money; // foreign-currency amount stated by the SMS
      smsId?: string;
      rowId?: string;
      cancelSmsId?: string;
      answer: QuestionAnswer;
      sharedWith?: Person[];
      project?: string;
      note?: string;
    }
  | { kind: 'refund'; id: string; rowId: string; of: string; amountMinor: Minor }
  | { kind: 'fee_row'; id: string; rowId: string; relatedPayee?: string }
  | {
      kind: 'atm';
      id: string;
      bank: Bank;
      rowId?: string;
      smsId?: string;
      cashMinor: Minor;
      feeMinor: Minor;
      folded: boolean;
      feeRowId?: string;
    }
  | {
      kind: 'own_transfer';
      id: string;
      from: Bank;
      fromRowId: string;
      toRowId: string;
      amountMinor: Minor;
      feeRowId?: string;
      smsId?: string;
    }
  | {
      kind: 'decline';
      id: string;
      declineSmsId: string;
      retryPurchase: string; // purchase fact id
      merchant: string;
      amountMinor: Minor;
    }
  | {
      kind: 'money_in' | 'money_out';
      id: string;
      bank: Bank;
      rowId: string;
      smsId?: string;
      counterparty: string;
      amountMinor: Minor;
      answer: QuestionAnswer;
    }
  | { kind: 'interest' | 'tax' | 'cash_deposit'; id: string; rowId: string }
  | { kind: 'otp'; id: string; smsId: string };

// ------------------------------------------------------------------------------------------
// expected.json (schemaVersion 1)
// ------------------------------------------------------------------------------------------

export interface RowRef {
  file: string;
  seq: number;
  txnDate: string;
  description: string;
  amountMinor: Minor;
}

export interface SmsRef {
  /** Set when the SMS belongs to another scenario's sms.json (e.g. a November SMS posting in December). */
  scenario?: string;
  index: number; // 0-based index into that scenario's sms.json
  sender: string;
  receivedAt: string;
}

export interface ExpectedStatement {
  file: string;
  bank: Bank;
  format: string;
  account: { kind: 'account_number'; value: string };
  periodStart: string;
  periodEnd: string;
  openingMinor: Minor;
  closingMinor: Minor;
  openingDerived: boolean;
  rowCount: number;
  selfCheck:
    | { ok: true }
    | {
        ok: false;
        seq: number;
        txnDate: string;
        description: string;
        expectedMinor: Minor;
        printedMinor: Minor;
        differenceMinor: Minor; // printed - expected
      };
}

export interface ExpectedQuestion {
  kind: QuestionKind;
  subject: {
    sms?: SmsRef;
    row?: RowRef;
    merchant?: string;
    counterparty?: string;
    date: string;
    amountMinor: Minor; // signed: - money out, + money in
  };
  /** 'closed' when a later event in the same replay resolves it (cancelled authorisation). */
  endState: 'open' | 'closed';
  why: string;
  /** The answer the journeys and demo seed give (saved as a rule). */
  answer?: QuestionAnswer;
}

export type ReplayStep = { sms: string } | { statement: string };

export interface HeldImport {
  file: string;
  /** Steps (from `replay`) that must have been applied before this import, in order. */
  after: ReplayStep[];
  reason: 'self_check_failed' | 'opening_mismatch';
  statementOpeningMinor?: Minor;
  ledgerVerifiedMinor?: Minor;
  ledgerVerifiedAsOf?: string;
  differenceMinor: Minor;
  row?: { seq: number; txnDate: string; description: string; expectedMinor: Minor; printedMinor: Minor };
}

/** The grouped review queue right after the replay (contracts-5 §A). */
export interface ExpectedGroups {
  /** Sorted as the queue shows them: total, then count, then label. */
  groups: {
    label: string;
    kind: QuestionKind;
    count: number;
    /** Sum of the members' amounts (absolute). */
    totalMinor: Minor;
    firstDate: string;
    lastDate: string;
  }[];
  /** Every other open question, by date. */
  singles: { label: string; kind: QuestionKind; date: string; amountMinor: Minor }[];
}

export interface ExpectedJson {
  schemaVersion: 1;
  scenario: string;
  description: string;
  generatedBy: 'scripts/gen-scenarios.ts';
  timeZone: typeof TIME_ZONE;
  currency: 'LKR';
  accounts: typeof ACCOUNTS;
  people: readonly string[];
  continuesFrom: string[];
  replay: ReplayStep[];
  statements: ExpectedStatement[];
  sms: {
    file: string;
    count: number;
    otpCount: number;
    byType: Partial<Record<ParsedSms['type'], number>>;
  } | null;
  smsMatches: { sms: SmsRef; row: RowRef }[];
  missedSms: RowRef[];
  fees: {
    rows: (RowRef & { relatedPayee?: string })[];
    totals: Record<string, { count: number; totalMinor: Minor }>;
    folded: { row: RowRef; sms: SmsRef | null; cashMinor: Minor; feeMinor: Minor }[];
  };
  atmWithdrawals: {
    row: RowRef;
    sms: SmsRef | null;
    cashMinor: Minor;
    feeMinor: Minor;
    feeRow: RowRef | null;
  }[];
  ownTransfers: { from: RowRef; to: RowRef; amountMinor: Minor; fee: RowRef | null; sms: SmsRef | null }[];
  fx: { sms: SmsRef; original: Money; estimateMinorAt346: Minor; row: RowRef; postedMinor: Minor }[];
  refunds: { original: RowRef; refund: RowRef; amountMinor: Minor }[];
  neverPosted: { sms: SmsRef; merchant: string; amountMinor: Minor; date: string }[];
  pendingAtEnd: { sms: SmsRef; merchant: string; amountMinor: Minor; postsIn: string }[];
  cancelled: { auth: SmsRef; cancel: SmsRef; merchant: string; amountMinor: Minor }[];
  declinedThenRetried: {
    decline: SmsRef;
    retry: SmsRef;
    retryRow: RowRef | null;
    merchant: string;
    amountMinor: Minor;
  }[];
  heldImports: HeldImport[];
  /** null: not asserted for this scenario (only its held import matters). */
  questions: ExpectedQuestion[] | null;
  questionsWithEarlierAnswers: ExpectedQuestion[] | null;
  /** null: not asserted for this scenario. */
  questionGroups: ExpectedGroups | null;
  peopleBalances: {
    /** Positive: they owe me. After every assumed answer in this and the continued scenarios. */
    afterAnswers: Record<string, Minor>;
    explanation: string[];
  };
}
