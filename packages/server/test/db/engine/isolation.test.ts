/**
 * Cross-user isolation for every engine use-case: user B can neither read nor act on user A's ids
 * (not_found, never a leak or a raw database error), and B's lists show nothing of A's.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  addTransaction,
  attachReceipt,
  editTransaction,
  recordCashCount,
  settlePerson,
  upsertSharedBillTemplate,
  voidTransaction,
} from '../../../src/entries.ts';
import { ingestSms } from '../../../src/ingest.ts';
import { getImport, getImportStatus, importStatement } from '../../../src/imports.ts';
import {
  addRule,
  answerQuestion,
  dismissQuestion,
  getQuestion,
  getReviewQueue,
  listOpenQuestions,
  listRules,
  raiseQuestion,
  undoRule,
} from '../../../src/review.ts';
import { getTransaction, listTransactions } from '../../../src/transactions.ts';
import { swapParsersForTests } from '../../../src/engine/parsers.ts';
import { asUser, createTestUser, deleteTestUsers } from '../helpers.ts';
import type { TestUser } from '../helpers.ts';
import { createBank, createPlace, NOW, placeId, questionsOf, roleId } from './helpers.ts';
import { sms, statementFile, testBank } from './testbank.ts';

const LKR = (minor: number) => ({ minor, currency: 'LKR' });
/** The request context use-cases receive. */
type Ctx = Parameters<typeof getTransaction>[0];

interface Owned {
  bank: string;
  cash: string;
  person: string;
  category: string;
  transactionId: string;
  questionId: string;
  ruleId: string;
  importId: string;
  templateId: string;
}

/** User A's ledger: a bank, an SMS purchase with its question, a rule, an import and a template. */
async function seed(user: TestUser): Promise<Owned> {
  const bank = await createBank(user, {
    name: 'A bank',
    aliases: [
      { kind: 'card_last4', value: '1234' },
      { kind: 'account_number', value: '8000000001' },
    ],
  });
  const person = await createPlace(user, 'person', 'A person');
  const sent = await asUser(user, async (ctx) =>
    ingestSms(ctx, {
      text: sms({
        type: 'purchase',
        card: '1234',
        amount: '850.00',
        ccy: 'LKR',
        merchant: 'SAMPLE CAFE',
        at: '2026-11-17T10:00:00+05:30',
      }),
      sender: 'TESTBANK',
      receivedAt: '2026-11-17T10:00:10+05:30',
      via: 'test',
    }),
  );
  const [question] = await questionsOf(user);
  const { category, cash } = await asUser(user, async (ctx) => ({
    category: await placeId(ctx, 'Groceries'),
    cash: await roleId(ctx, 'cash_wallet'),
  }));
  const rule = await asUser(user, async (ctx) =>
    addRule(ctx, {
      matchField: 'merchant',
      matchOp: 'equals',
      pattern: 'OTHER SHOP',
      action: { type: 'categorize', categoryId: category },
    }),
  );
  const bytes = statementFile({
    account: '8000000001',
    opening: 0,
    period: ['2026-11-01', '2026-11-30'],
    rows: [{ date: '2026-11-20', desc: 'INTEREST', amount: 100 }],
  });
  const imported = await asUser(
    user,
    async (ctx) => importStatement(ctx, { fileName: 'a.txt', bytes, mimeType: 'text/plain', via: 'test' }),
    { now: NOW },
  );
  const template = await asUser(user, async (ctx) =>
    upsertSharedBillTemplate(ctx, {
      name: 'A bill',
      matchPattern: 'TELCO',
      myCategoryId: category,
      myWeight: 1,
      shares: [{ personId: person, weight: 1 }],
    }),
  );
  return {
    bank,
    cash,
    person,
    category,
    transactionId: sent.detail!.transactionId!,
    questionId: question!.id,
    ruleId: rule.id,
    importId: imported.importId!,
    templateId: template.id,
  };
}

type Attempt = [string, (ctx: Ctx, a: Owned, own: { bank: string; category: string }) => Promise<unknown>];

const ATTEMPTS: Attempt[] = [
  ['getTransaction', async (ctx, a) => getTransaction(ctx, a.transactionId)],
  ['editTransaction', async (ctx, a) => editTransaction(ctx, { transactionId: a.transactionId, note: 'x' })],
  ['voidTransaction', async (ctx, a) => voidTransaction(ctx, a.transactionId, 'x')],
  [
    'attachReceipt to A',
    async (ctx, a) =>
      attachReceipt(ctx, {
        bytes: new Uint8Array([9, 9, 9]),
        mimeType: 'image/jpeg',
        via: 'web',
        transactionId: a.transactionId,
      }),
  ],
  [
    'addTransaction on A bank',
    async (ctx, a) =>
      addTransaction(ctx, { amount: LKR(1), direction: 'out', description: 'x', accountId: a.bank }),
  ],
  [
    'addTransaction to A category',
    async (ctx, a) =>
      addTransaction(ctx, { amount: LKR(1), direction: 'out', description: 'x', categoryId: a.category }),
  ],
  [
    'settlePerson with A person',
    async (ctx, a, own) =>
      settlePerson(ctx, {
        personId: a.person,
        amount: LKR(1),
        direction: 'they_paid_me',
        accountId: own.bank,
      }),
  ],
  [
    'settlePerson into A bank',
    async (ctx, a) =>
      settlePerson(ctx, { personId: a.person, amount: LKR(1), direction: 'they_paid_me', accountId: a.bank }),
  ],
  [
    'recordCashCount on A cash',
    async (ctx, a) => recordCashCount(ctx, { countedMinor: 1, accountId: a.cash }),
  ],
  [
    'upsert A template',
    async (ctx, a, own) =>
      upsertSharedBillTemplate(ctx, {
        id: a.templateId,
        name: 'x',
        matchPattern: 'XX',
        myCategoryId: own.category,
        myWeight: 1,
        shares: [],
      }),
  ],
  [
    'template with A category',
    async (ctx, a) =>
      upsertSharedBillTemplate(ctx, {
        name: 'x',
        matchPattern: 'XX',
        myCategoryId: a.category,
        myWeight: 1,
        shares: [],
      }),
  ],
  ['getQuestion', async (ctx, a) => getQuestion(ctx, a.questionId)],
  [
    'answerQuestion',
    async (ctx, a) => answerQuestion(ctx, { questionId: a.questionId, answer: { optionId: 'a' } }),
  ],
  ['dismissQuestion', async (ctx, a) => dismissQuestion(ctx, a.questionId)],
  ['undoRule', async (ctx, a) => undoRule(ctx, a.ruleId)],
  [
    'addRule scoped to A bank',
    async (ctx, a, own) =>
      addRule(ctx, {
        accountId: a.bank,
        matchField: 'merchant',
        matchOp: 'equals',
        pattern: 'XX',
        action: { type: 'categorize', categoryId: own.category },
      }),
  ],
  [
    'addRule to A category',
    async (ctx, a) =>
      addRule(ctx, {
        matchField: 'merchant',
        matchOp: 'equals',
        pattern: 'XX',
        action: { type: 'categorize', categoryId: a.category },
      }),
  ],
  [
    'raiseQuestion about A transaction',
    async (ctx, a) =>
      raiseQuestion(
        ctx,
        {
          kind: 'categorize',
          prompt: 'x',
          options: [{ id: 'other', label: 'x', action: { type: 'something_else' }, rulable: false }],
          bestOptionId: 'other',
          urgent: false,
          dedupeKey: 'x',
        },
        { transactionId: a.transactionId },
      ),
  ],
  ['getImport', async (ctx, a) => getImport(ctx, a.importId)],
  [
    'importStatement into A bank',
    async (ctx, a) =>
      importStatement(ctx, {
        fileName: 'b.txt',
        bytes: statementFile({
          account: '9',
          opening: 0,
          period: ['2026-11-01', '2026-11-30'],
          rows: [{ date: '2026-11-02', desc: 'INTEREST', amount: 1 }],
        }),
        mimeType: 'text/plain',
        via: 'test',
        accountId: a.bank,
      }),
  ],
];

describe('cross-user isolation', () => {
  const users: TestUser[] = [];
  let restore: () => void;
  beforeAll(() => {
    restore = swapParsersForTests([testBank]);
  });
  afterAll(async () => {
    restore();
    await deleteTestUsers(...users);
  });

  async function pair(label: string) {
    const a = await createTestUser(`${label}-a`);
    const b = await createTestUser(`${label}-b`);
    users.push(a, b);
    const owned = await seed(a);
    const bBank = await createBank(b, { name: 'B bank', aliases: [{ kind: 'card_last4', value: '9876' }] });
    const bCategory = await asUser(b, async (ctx) => placeId(ctx, 'Groceries'));
    return { a, b, owned, own: { bank: bBank, category: bCategory } };
  }

  it.each(ATTEMPTS)('%s by another user is not_found', async (_name, attempt) => {
    const { b, owned, own } = await pair('iso');
    await expect(asUser(b, async (ctx) => attempt(ctx, owned, own), { now: NOW })).rejects.toMatchObject({
      code: 'not_found',
    });
  });

  it('shows another user none of A’s transactions, questions, rules or imports', async () => {
    const { b } = await pair('iso-lists');
    const [txns, queue, open, rules, status] = await asUser(b, async (ctx) =>
      Promise.all([
        listTransactions(ctx, {}),
        getReviewQueue(ctx),
        listOpenQuestions(ctx),
        listRules(ctx),
        getImportStatus(ctx),
      ]),
    );
    expect({
      txns: txns.items.length,
      queue: [queue.groups.length, queue.singles.length, queue.progress],
      open: open.length,
      rules: rules.length,
      imports: status.imports.length,
      accounts: status.accounts.length,
    }).toStrictEqual({
      txns: 0,
      queue: [0, 0, null],
      open: 0,
      rules: 0,
      imports: 0,
      accounts: 1,
    });
  });
});
