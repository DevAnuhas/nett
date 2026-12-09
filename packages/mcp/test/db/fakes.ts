/**
 * Stand-in use-cases for MCP contract tests: every function rejects not_implemented unless a test
 * overrides it, and `sampleUseCases` returns contract-shaped values for every read and write tool.
 * Synthetic data only.
 */
import { NettError } from '@nett/server';
import type { Ctx } from '@nett/server';
import type {
  AccountSummary,
  ConfirmResult,
  ExplainResult,
  ImportResult,
  MemoryFact,
  UndoResult,
  QuestionCard,
  QuestionGroup,
  TransactionDetail,
  TransactionListItem,
} from '@nett/server/contracts.ts';
import type { UseCases } from '../../src/tools.ts';

type Overrides = { [M in keyof UseCases]?: Partial<UseCases[M]> };

async function notImplemented(): Promise<never> {
  throw new NettError('not_implemented', 'not implemented in this test');
}

export function fakeUseCases(over: Overrides = {}): UseCases {
  return {
    accounts: {
      getBalances: notImplemented,
      getPeopleBalances: notImplemented,
      listAccounts: notImplemented,
      ...over.accounts,
    },
    transactions: { listTransactions: notImplemented, ...over.transactions },
    bankFeed: {
      previewBankFeed: notImplemented,
      applyBankFeed: notImplemented,
      getBankFeedStatus: notImplemented,
      listBankFeedHolds: notImplemented,
      ...over.bankFeed,
    },
    planning: {
      getSpending: notImplemented,
      getSafeToSpend: notImplemented,
      setPlan: notImplemented,
      ...over.planning,
    },
    review: {
      getReviewQueue: notImplemented,
      answerQuestion: notImplemented,
      answerGroup: notImplemented,
      addRule: notImplemented,
      undoRule: notImplemented,
      ...over.review,
    },
    goals: { getGoals: notImplemented, getHoldings: notImplemented, ...over.goals },
    imports: {
      getImportStatus: notImplemented,
      getImport: notImplemented,
      ...over.imports,
    },
    formats: { submitStatement: notImplemented, ...over.formats },
    entries: {
      addTransaction: notImplemented,
      recordCashCount: notImplemented,
      attachReceipt: notImplemented,
      settlePerson: notImplemented,
      ...over.entries,
    },
    ai: {
      listMemory: notImplemented,
      explainQuestion: notImplemented,
      answerProposal: notImplemented,
      confirmProposal: notImplemented,
      undoProposal: notImplemented,
      rememberProposal: notImplemented,
      ...over.ai,
    },
  };
}

export const IDS = {
  bank: '11111111-1111-4111-8111-111111111111',
  category: '22222222-2222-4222-8222-222222222222',
  person: '33333333-3333-4333-8333-333333333333',
  txn: '44444444-4444-4444-8444-444444444444',
  question: '55555555-5555-4555-8555-555555555555',
  rule: '66666666-6666-4666-8666-666666666666',
  import: '77777777-7777-4777-8777-777777777777',
  holding: '88888888-8888-4888-8888-888888888888',
  question2: '99999999-9999-4999-8999-999999999999',
  txn2: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
} as const;

const LKR = (minor: number) => ({ minor, currency: 'LKR' });

export const SAMPLE_ACCOUNT: AccountSummary = {
  id: IDS.bank,
  kind: 'bank',
  name: 'Sample Bank savings',
  currency: 'LKR',
  bankCode: 'combank',
  numberMasked: '•••• 0001',
  systemRole: null,
  isSpendable: true,
  icon: null,
  archived: false,
  balances: [LKR(4_200_000)],
  verification: {
    verifiedAsOf: '2026-11-30',
    verifiedBalance: LKR(4_200_000),
    pendingCount: 0,
    estimatedSince: null,
    balanceKnown: true,
  },
  lastCountedOn: null,
  valueAsOf: null,
};

export const SAMPLE_ITEM: TransactionListItem = {
  id: IDS.txn,
  kind: 'purchase',
  state: 'estimated',
  source: 'sms',
  purchaseDate: '2026-11-17',
  postedDate: null,
  occurredAt: '2026-11-17T14:34:00+05:30',
  description: 'SAMPLE CAFE',
  merchant: 'SAMPLE CAFE',
  account: { id: IDS.bank, name: 'Sample Bank savings' },
  amount: LKR(-85_000),
  counterpartLabel: 'Eating out',
  projectId: null,
  confidence: 80,
  hasOpenQuestion: false,
  original: null,
};

export const SAMPLE_DETAIL: TransactionDetail = {
  ...SAMPLE_ITEM,
  lines: [],
  evidence: [],
  links: [],
  events: [],
  rule: null,
  reviewReason: null,
  voidReason: null,
  note: null,
  fxRatePpm: null,
  questionId: null,
};

export const SAMPLE_QUESTION: QuestionCard = {
  id: IDS.question,
  kind: 'categorize',
  prompt: 'Rs 850.00 at SAMPLE CAFE on 17 Nov. What was it?',
  detail: null,
  options: [
    { id: 'a', label: 'Eating out', action: { type: 'categorize', categoryId: IDS.category }, rulable: true },
    { id: 'other', label: 'Something else', action: { type: 'something_else' }, rulable: false },
  ],
  bestOptionId: 'a',
  amount: LKR(85_000),
  urgent: false,
  transaction: SAMPLE_ITEM,
  createdAt: '2026-11-17T09:10:00.000Z',
  provenance: 'none',
  preselectedOptionId: null,
  proposal: null,
};

export const SAMPLE_GROUP: QuestionGroup = {
  key: 'm:debit:SAMPLE CAFE',
  label: 'SAMPLE CAFE',
  kind: 'categorize',
  count: 2,
  total: LKR(170_000),
  firstDate: '2026-11-10',
  lastDate: '2026-11-17',
  options: SAMPLE_QUESTION.options,
  bestOptionId: 'a',
  representativeQuestionId: IDS.question,
  sample: [SAMPLE_ITEM],
};

export const SAMPLE_IMPORT: ImportResult = {
  importId: IDS.import,
  status: 'reconciled',
  account: { id: IDS.bank, name: 'Sample Bank savings' },
  bankCode: 'combank',
  format: 'combank-csv-v1',
  periodStart: '2026-11-01',
  periodEnd: '2026-11-30',
  opening: LKR(1_200_000),
  closing: LKR(4_200_000),
  ledgerClosing: LKR(4_200_000),
  difference: LKR(0),
  selfCheck: { ok: true, rowsChecked: 2 },
  heldReason: null,
  summary: null,
  verifiedAsOf: '2026-11-30',
  createdAt: '2026-12-01T10:00:00.000Z',
};

/** A remembered split, as list_memory returns it. */
export const SAMPLE_FACT: MemoryFact = {
  id: IDS.rule,
  fact: 'Sample Cafe lunches are split equally with Sample Friend.',
  originalWords: 'I paid for lunch with my friend, we split it',
  merchant: { key: 'SAMPLE CAFE', label: 'Sample Cafe' },
  people: [{ personId: IDS.person, name: 'Sample Friend' }],
  split: {
    category: { id: IDS.category, name: 'Eating out' },
    myWeight: 1,
    shares: [{ personId: IDS.person, name: 'Sample Friend', weight: 1 }],
  },
  source: { transactionId: IDS.txn, proposalId: null, date: '2026-11-20' },
  createdAt: '2026-11-20T08:00:00.000Z',
  updatedAt: '2026-11-20T08:00:00.000Z',
};

/** Explain's answer: a split with the person, ready to confirm. */
export const SAMPLE_EXPLAIN: ExplainResult = {
  proposalId: IDS.rule,
  version: 1,
  understood: true,
  followUp: null,
  preview: [
    {
      kind: 'payment',
      transactionId: IDS.txn,
      date: '2026-11-17',
      description: 'SAMPLE CAFE',
      total: LKR(85_000),
      myShare: { categoryId: IDS.category, categoryName: 'Eating out', amount: LKR(42_500) },
      shares: [
        {
          person: { kind: 'existing', personId: IDS.person, name: 'Sample Friend' },
          amount: LKR(42_500),
          relation: 'owes',
        },
      ],
    },
    {
      kind: 'person_balance',
      person: { kind: 'existing', personId: IDS.person, name: 'Sample Friend' },
      change: LKR(42_500),
    },
  ],
  remember: null,
};

export const SAMPLE_CONFIRM: ConfirmResult = {
  proposalId: IDS.rule,
  created: [],
  changed: [{ kind: 'payment', transactionId: IDS.txn }],
  undo: { proposalId: IDS.rule, version: 1 },
};

export const SAMPLE_UNDO: UndoResult = {
  proposalId: IDS.rule,
  undone: true,
  voided: [],
  restored: [IDS.txn],
  archivedPeople: [],
};

/** Contract-shaped answers for every tool (Ctx unused: no DB work beyond the audit). */
export function sampleUseCases(): UseCases {
  return fakeUseCases({
    accounts: {
      getBalances: async () => [SAMPLE_ACCOUNT],
      getPeopleBalances: async () => [
        { personId: IDS.person, name: 'Sample Friend', balances: [LKR(100_000)], lastActivity: '2026-11-20' },
      ],
      listAccounts: async () => [
        {
          ...SAMPLE_ACCOUNT,
          id: IDS.category,
          kind: 'expense',
          name: 'Eating out',
          currency: null,
          verification: null,
        },
        {
          ...SAMPLE_ACCOUNT,
          id: IDS.person,
          kind: 'person',
          name: 'Sample Friend',
          currency: null,
          verification: null,
        },
      ],
    },
    transactions: { listTransactions: async () => ({ items: [SAMPLE_ITEM], nextCursor: null }) },
    bankFeed: {
      previewBankFeed: async (_ctx, batch) => ({
        status: 'preview',
        batchId: batch.batchId,
        accountId: batch.accountId,
        sourceId: batch.sourceId,
        captureId: batch.captureId,
        captureHash: 'b'.repeat(64),
        previewFingerprint: 'a'.repeat(64),
        verifiedAsOf: null,
        statementAnchorMatches: false,
        coverage: { ...batch.coverage, verifiesBalance: false },
        rows: [],
      }),
      applyBankFeed: async (_ctx, { batch, previewFingerprint }) => ({
        status: 'applied',
        batchId: batch.batchId,
        accountId: batch.accountId,
        sourceId: batch.sourceId,
        captureId: batch.captureId,
        captureHash: 'b'.repeat(64),
        previewFingerprint,
        verifiedAsOf: null,
        coverage: { ...batch.coverage, verifiesBalance: false },
        appliedAt: '2026-12-09T00:00:00Z',
        rows: [],
      }),
      getBankFeedStatus: async (_ctx, batchId) => ({ status: 'not_recorded', batchId }),
      listBankFeedHolds: async () => [],
    },
    planning: {
      getSpending: async () => ({
        from: '2026-11-01',
        to: '2026-11-30',
        currency: 'LKR',
        total: LKR(85_000),
        groups: [
          {
            key: IDS.category,
            label: 'Eating out',
            total: LKR(85_000),
            count: 1,
            cap: null,
            capUsedBps: null,
          },
        ],
      }),
      getSafeToSpend: async () => ({
        today: LKR(250_000),
        overBy: null,
        cycle: {
          id: 'c1000000-0000-4000-8000-000000000001',
          startsOn: '2026-11-25',
          endsOn: '2026-12-24',
          daysLeft: 23,
          income: LKR(25_000_000),
          savings: null,
          reserved: LKR(0),
          spentPersonal: LKR(0),
          spentToday: LKR(0),
          remaining: LKR(5_750_000),
        },
        provisional: false,
        spendableBalance: LKR(7_500_000),
        explanation:
          'Rs 2,500 a day until 24 Dec: Rs 57,500.00 left after savings and set-asides, over 23 days.',
        state: 'normal',
        upcomingBills: LKR(0),
      }),
      setPlan: async () => ({
        savings: { mode: 'none', value: 0, fromAccountId: null, toAccountId: null },
        reserved: LKR(0),
        defaultCycleDays: 30,
        incomeProfiles: [],
        caps: [],
        sharedBills: [],
        projects: [],
      }),
    },
    review: {
      getReviewQueue: async () => ({
        groups: [SAMPLE_GROUP],
        singles: [SAMPLE_QUESTION],
        progress: { taught: 1, total: 2 },
      }),
      answerQuestion: async (_ctx: Ctx, input) => ({
        questionId: input.questionId,
        transactionId: IDS.txn,
        rule: { id: IDS.rule, summary: 'Merchant is "SAMPLE CAFE" -> Eating out' },
        autoResolvedQuestionIds: [],
      }),
      answerGroup: async (_ctx: Ctx, input) => ({
        groupKey: input.groupKey,
        rule: { id: IDS.rule, summary: 'Merchant is "SAMPLE CAFE" -> Eating out' },
        resolvedQuestionIds: [IDS.question, IDS.question2],
        transactionIds: [IDS.txn, IDS.txn2],
      }),
      addRule: async () => ({
        id: IDS.rule,
        summary: 'Merchant is "SAMPLE CAFE" -> Eating out',
        accountId: null,
        matchField: 'merchant',
        matchOp: 'equals',
        pattern: 'SAMPLE CAFE',
        direction: 'any',
        action: { type: 'categorize', categoryId: IDS.category },
        hitCount: 0,
        lastHitAt: null,
        active: true,
        createdVia: 'agent',
        createdAt: '2026-12-01T10:00:00.000Z',
        undoneAt: null,
      }),
      undoRule: async (_ctx: Ctx, ruleId) => ({ ruleId, revertedTransactionIds: [IDS.txn] }),
    },
    goals: { getGoals: async () => [], getHoldings: async () => [] },
    imports: {
      getImportStatus: async () => ({ trackFrom: '2026-11-01', imports: [SAMPLE_IMPORT], accounts: [] }),
      getImport: async () => SAMPLE_IMPORT,
    },
    formats: { submitStatement: async () => ({ kind: 'imported', result: SAMPLE_IMPORT }) },
    entries: {
      addTransaction: async () => SAMPLE_DETAIL,
      recordCashCount: async () => ({
        countId: IDS.txn,
        expected: LKR(1_500_000),
        counted: LKR(1_250_000),
        gap: LKR(250_000),
        transactionId: IDS.txn,
      }),
      attachReceipt: async () => ({
        originalId: IDS.import,
        transactionId: IDS.txn,
        created: true,
        joined: false,
      }),
      settlePerson: async () => ({ ...SAMPLE_DETAIL, kind: 'settlement' }),
    },
    ai: {
      listMemory: async () => [SAMPLE_FACT],
      explainQuestion: async () => SAMPLE_EXPLAIN,
      answerProposal: async () => ({ ...SAMPLE_EXPLAIN, version: 2 }),
      confirmProposal: async () => SAMPLE_CONFIRM,
      undoProposal: async () => SAMPLE_UNDO,
      rememberProposal: async () => ({ ...SAMPLE_FACT, replaced: null }),
    },
  });
}
