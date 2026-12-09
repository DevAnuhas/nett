/** Good and bad inputs for every tool, shared by the schema tests and the call/HTTP tests. */
import type { ToolName } from '../src/schemas.ts';

const ID = '7c1f1f4e-6a4b-4c1e-9a53-0d6c3f6b1a10';
const ID2 = '9b2e7d10-3f1c-4a8e-b0d4-5e6f7a8b9c0d';
const LKR = (minor: number) => ({ minor, currency: 'LKR' });
const FEED_ROW = { occurrenceId: ID2, state: 'booked', amount: LKR(-1201), bookingDate: '2026-11-06' };
const FEED_BATCH = {
  batchId: ID,
  sourceId: ID2,
  captureId: ID2,
  accountId: ID,
  coverage: { from: '2026-11-01', to: '2026-11-12' },
  rows: [FEED_ROW],
};

export const CASES: Record<ToolName, { good: unknown[]; bad: unknown[] }> = {
  preview_bank_feed: {
    good: [FEED_BATCH],
    bad: [
      {},
      { ...FEED_BATCH, complete: true },
      { ...FEED_BATCH, availableBalance: LKR(100) },
      { ...FEED_BATCH, rows: [FEED_ROW, FEED_ROW] },
      { ...FEED_BATCH, rows: Array.from({ length: 41 }, () => FEED_ROW) },
      { ...FEED_BATCH, rows: [{ ...FEED_ROW, amount: LKR(0.01) }] },
      { ...FEED_BATCH, rows: [{ ...FEED_ROW, amount: LKR(Number.MAX_SAFE_INTEGER + 1) }] },
      { ...FEED_BATCH, rows: [{ ...FEED_ROW, bookingDate: '2026-11-31' }] },
      // No server-side group or role identity: only the connector's opaque eventId.
      { ...FEED_BATCH, rows: [{ ...FEED_ROW, posting: { groupId: ID2, role: 'principal' } }] },
      { ...FEED_BATCH, coverage: { from: '2026-11-01', to: '2026-12-02' } },
    ],
  },
  apply_bank_feed: {
    good: [{ batch: FEED_BATCH, previewFingerprint: 'a'.repeat(64) }],
    bad: [{ batch: FEED_BATCH }, { batch: FEED_BATCH, previewFingerprint: 'wrong' }],
  },
  get_bank_feed_status: {
    good: [{ batchId: ID }],
    bad: [{}, { batchId: 'wrong' }, { batchId: ID, ownerId: ID2 }],
  },
  get_balances: { good: [{}, undefined], bad: [] },
  list_transactions: {
    good: [
      {},
      {
        accountId: ID,
        state: ['estimated', 'needs_review'],
        from: '2026-11-01',
        to: '2026-11-30',
        search: 'CAFE',
        limit: 200,
      },
      { cursor: 'abc', limit: 1 },
    ],
    bad: [
      { limit: 0 },
      { limit: 201 },
      { limit: 1.5 },
      { from: '01/11/2026' },
      { accountId: 'not-a-uuid' },
      { state: ['pending'] },
      { search: 'x'.repeat(81) },
    ],
  },
  get_spending: {
    good: [{}, { from: '2026-11-01', groupBy: 'merchant', includeProjects: true }],
    bad: [{ groupBy: 'week' }, { to: '2026-13-45x' }, { includeProjects: 'yes' }],
  },
  get_review_queue: { good: [{}, { limit: 50 }], bad: [{ limit: 51 }, { limit: 0 }] },
  get_people_balances: { good: [{}], bad: [] },
  get_safe_to_spend: { good: [{}], bad: [] },
  get_goals: { good: [{}], bad: [] },
  get_holdings: { good: [{}], bad: [] },
  list_memory: { good: [{}, { ignored: true }], bad: [] },
  get_import_status: {
    good: [{}, { importId: ID }, { limit: 50 }],
    bad: [{ importId: 'x' }, { limit: 51 }],
  },
  add_transaction: {
    good: [
      { amount: LKR(85_000), direction: 'out', description: 'Lunch' },
      {
        amount: LKR(400_000),
        direction: 'out',
        description: 'Phone bill',
        accountId: ID,
        split: { categoryId: ID, myWeight: 1, shares: [{ personId: ID2, weight: 1 }] },
        date: '2026-11-20',
      },
    ],
    bad: [
      { amount: LKR(0), direction: 'out', description: 'Zero' },
      { amount: LKR(-5), direction: 'out', description: 'Negative' },
      { amount: { minor: 8.5, currency: 'LKR' }, direction: 'out', description: 'Float' },
      { amount: { minor: 100, currency: 'Rs' }, direction: 'out', description: 'Bad currency' },
      { amount: LKR(100), direction: 'sideways', description: 'x' },
      { amount: LKR(100), direction: 'out', description: '' },
      {
        amount: LKR(100),
        direction: 'out',
        description: 'x',
        split: { categoryId: ID, myWeight: 1, shares: [] },
      },
      { amount: LKR(Number.MAX_SAFE_INTEGER + 2), direction: 'out', description: 'Unsafe' },
    ],
  },
  resolve_question: {
    good: [
      { questionId: ID, optionId: 'a' },
      { questionId: ID, optionId: 'a', cashCountedMinor: 1_250_000, saveAsRule: false },
      { questionId: ID, custom: { type: 'categorize', categoryId: ID2 } },
      { questionId: ID, custom: { type: 'void', reason: 'Never happened' } },
      { questionId: ID, custom: { type: 'asset_sale' } },
    ],
    bad: [
      { questionId: ID },
      { questionId: ID, optionId: 'a', custom: { type: 'categorize', categoryId: ID2 } },
      { questionId: 'q1', optionId: 'a' },
      { questionId: ID, custom: { type: 'tag', projectId: ID2 } },
      { questionId: ID, custom: { type: 'void', reason: '' } },
    ],
  },
  resolve_group: {
    good: [
      { groupKey: 'm:debit:SAMPLE CAFE', questionId: ID, optionId: 'a' },
      { groupKey: 'm:debit:SAMPLE CAFE', custom: { type: 'categorize', categoryId: ID2 } },
      {
        groupKey: `d:debit:${ID}:K PERERA#transfer_or_spend#LKR`,
        custom: { type: 'transfer', toAccountId: ID2 },
      },
      { groupKey: 'm:debit:SAMPLE CAFE', custom: { type: 'person', personId: ID2 } },
    ],
    bad: [
      { groupKey: 'm:debit:SAMPLE CAFE' },
      { groupKey: 'm:debit:SAMPLE CAFE', questionId: ID },
      { groupKey: 'm:debit:SAMPLE CAFE', optionId: 'a' },
      { groupKey: 'm:debit:SAMPLE CAFE', questionId: 'q1', optionId: 'a' },
      {
        groupKey: 'm:debit:SAMPLE CAFE',
        questionId: ID,
        optionId: 'a',
        custom: { type: 'categorize', categoryId: ID2 },
      },
      { questionId: ID, optionId: 'a' },
      { groupKey: '', questionId: ID, optionId: 'a' },
      { groupKey: 'x'.repeat(301), questionId: ID, optionId: 'a' },
      { groupKey: 'm:debit:SAMPLE CAFE', custom: { type: 'void', reason: 'Never happened' } },
      { groupKey: 'm:debit:SAMPLE CAFE', custom: { type: 'asset_sale' } },
      { groupKey: 'm:debit:SAMPLE CAFE', custom: { type: 'tag', projectId: ID2 } },
    ],
  },
  add_rule: {
    good: [
      {
        matchField: 'merchant',
        matchOp: 'equals',
        pattern: 'SAMPLE CAFE',
        action: { type: 'categorize', categoryId: ID },
      },
      {
        matchField: 'description',
        matchOp: 'contains',
        pattern: 'K PERERA',
        direction: 'debit',
        accountId: null,
        amountMinMinor: 100,
        action: { type: 'tag', projectId: ID },
        applyToExisting: false,
      },
    ],
    bad: [
      {
        matchField: 'merchant',
        matchOp: 'equals',
        pattern: 'X',
        action: { type: 'categorize', categoryId: ID },
      },
      {
        matchField: 'amount',
        matchOp: 'equals',
        pattern: 'XY',
        action: { type: 'categorize', categoryId: ID },
      },
      {
        matchField: 'merchant',
        matchOp: 'regex',
        pattern: 'XY',
        action: { type: 'categorize', categoryId: ID },
      },
      { matchField: 'merchant', matchOp: 'equals', pattern: 'XY', action: { type: 'void', reason: 'x' } },
    ],
  },
  undo_rule: { good: [{ ruleId: ID }], bad: [{}, { ruleId: 'r1' }] },
  import_statement: {
    good: [
      { fileName: 'combank-nov.csv', contentBase64: 'QUJD' },
      { fileName: 's.xlsx', contentBase64: 'QUJD', accountId: ID },
    ],
    bad: [
      { fileName: '', contentBase64: 'QUJD' },
      { fileName: 'a.csv', contentBase64: '' },
      { fileName: 'a.csv' },
    ],
  },
  record_cash_count: {
    good: [{ countedMinor: 0 }, { countedMinor: 1_250_000, accountId: ID }],
    bad: [{ countedMinor: -1 }, { countedMinor: 12.5 }, {}],
  },
  attach_receipt: {
    good: [
      { imageBase64: 'QUJD', mimeType: 'image/jpeg' },
      {
        imageBase64: 'QUJD',
        mimeType: 'application/pdf',
        extracted: {
          merchant: 'SAMPLE STORE',
          date: '2026-11-20',
          total: LKR(250_000),
          items: [{ label: 'Rice' }],
        },
      },
    ],
    bad: [
      { imageBase64: 'QUJD', mimeType: 'image/gif' },
      { imageBase64: '', mimeType: 'image/png' },
      { imageBase64: 'QUJD', mimeType: 'image/png', extracted: { date: 'yesterday' } },
    ],
  },
  settle_person: {
    good: [{ personId: ID, amount: LKR(100_000), direction: 'they_paid_me', accountId: ID2 }],
    bad: [
      { personId: ID, amount: LKR(0), direction: 'they_paid_me', accountId: ID2 },
      { personId: ID, amount: LKR(100), direction: 'gift', accountId: ID2 },
      { personId: ID, amount: LKR(100), direction: 'i_paid_them' },
    ],
  },
  set_plan: {
    good: [
      { section: 'savings', mode: 'percent', value: 1000, fromAccountId: ID, toAccountId: ID2 },
      { section: 'reserved', amountMinor: 5_000_000 },
      { section: 'income', isSalary: true, name: 'Salary', payerPattern: 'SAMPLE EMPLOYER', expectedDay: 25 },
      { section: 'cap', categoryId: ID, capMinor: null },
      {
        section: 'shared_bill',
        template: {
          name: 'Phone',
          matchPattern: 'SAMPLE TELCO',
          myCategoryId: ID,
          myWeight: 1,
          shares: [{ personId: ID2, weight: 1 }],
        },
      },
      {
        section: 'goal',
        goal: {
          name: 'Land',
          targetMode: 'per_unit',
          unitLabel: 'perch',
          unitPriceMinor: 150_000_000,
          quantityMilli: 10_000,
          depositBps: 2000,
        },
      },
      {
        section: 'holding',
        holding: {
          kind: 'fixed_deposit',
          name: 'FD',
          principalMinor: 50_000_000,
          rateBps: 900,
          startDate: '2026-01-01',
          maturityDate: '2027-01-01',
        },
      },
      { section: 'holding_price', holdingId: ID, priceMicro: 35_456_700, asOf: '2026-12-01' },
      { section: 'project', project: { name: 'House repair', budgetMinor: 20_000_000 } },
      { section: 'savings_decision', cycleId: ID, decision: 'confirm', amountMinor: 2_500_000 },
    ],
    bad: [
      { section: 'budget' },
      { section: 'reserved', amount: 100 },
      { section: 'reserved', amountMinor: -1 },
      { section: 'cap', categoryId: ID, capMinor: 0 },
      { section: 'holding_price', holdingId: ID, priceMicro: 35.4567, asOf: '2026-12-01' },
      { section: 'goal', goal: { name: 'Car', targetMode: 'fixed', targetMinor: 100, typo: true } },
      { section: 'savings_decision', cycleId: ID, decision: 'maybe' },
    ],
  },
  explain_question: {
    good: [
      { questionId: ID, text: 'Lunch with Ama, she owes me half' },
      { questionId: ID, text: ' x ' },
    ],
    bad: [
      {},
      { questionId: ID },
      { questionId: ID, text: '   ' },
      { questionId: ID, text: 'x'.repeat(1001) },
      { questionId: 'nope', text: 'x' },
    ],
  },
  answer_proposal: {
    good: [{ proposalId: ID, text: 'Saman is new', version: 1 }],
    bad: [
      { proposalId: ID, text: 'Saman is new' },
      { proposalId: ID, text: '', version: 1 },
      { text: 'x', version: 1 },
    ],
  },
  confirm_proposal: {
    good: [{ proposalId: ID }, { proposalId: ID, version: 2 }],
    bad: [
      {},
      { proposalId: ID, version: 0 },
      { proposalId: ID, version: 1.5 },
      { proposalId: ID, version: '1' },
    ],
  },
  undo_proposal: {
    good: [{ proposalId: ID, version: 1 }],
    bad: [{ proposalId: ID }, { proposalId: ID, version: 0 }, { version: 1 }],
  },
  remember_proposal: {
    good: [{ proposalId: ID2 }],
    bad: [{}, { proposalId: 'x' }],
  },
};
