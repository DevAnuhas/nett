/** Manual entries, receipts, cash counts, people and shared bills against Postgres (§5.3-5.5). */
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
import { importStatement } from '../../../src/imports.ts';
import { raiseCashCheck } from '../../../src/review.ts';
import { swapParsersForTests } from '../../../src/engine/parsers.ts';
import { asUser, createTestUser, deleteTestUsers } from '../helpers.ts';
import type { TestUser } from '../helpers.ts';
import {
  balanceOf,
  createBank,
  createPlace,
  linesOf,
  NOW,
  placeId,
  questionsOf,
  roleId,
  transactionsOf,
} from './helpers.ts';
import { sms, statementFile, testBank } from './testbank.ts';

const LKR = (minor: number) => ({ minor, currency: 'LKR' });
/** A few JPEG-looking bytes (SOI + APP0 marker). */
const PHOTO = new Uint8Array([255, 216, 255, 224, 1, 2, 3]);

async function send(user: TestUser, text: string, receivedAt: string) {
  return asUser(user, async (ctx) => ingestSms(ctx, { text, sender: 'TESTBANK', receivedAt, via: 'test' }), {
    now: NOW,
  });
}

async function importRows(user: TestUser, rows: { date: string; desc: string; amount: number }[]) {
  const bytes = statementFile({
    account: '8000000001',
    opening: 10_000_000,
    period: ['2026-11-01', '2026-11-30'],
    rows,
  });
  return asUser(
    user,
    async (ctx) => importStatement(ctx, { fileName: 'nov.txt', bytes, mimeType: 'text/plain', via: 'test' }),
    { now: NOW },
  );
}

describe('entries', () => {
  const users: TestUser[] = [];
  let restore: () => void;
  beforeAll(() => {
    restore = swapParsersForTests([testBank]);
  });
  afterAll(async () => {
    restore();
    await deleteTestUsers(...users);
  });

  async function setup(label: string): Promise<{ user: TestUser; bank: string }> {
    const user = await createTestUser(label);
    users.push(user);
    const bank = await createBank(user, {
      name: 'Test card',
      aliases: [
        { kind: 'card_last4', value: '1234' },
        { kind: 'account_number', value: '8000000001' },
        { kind: 'account_suffix', value: '0001' },
      ],
    });
    return { user, bank };
  }

  it('adds a cash spend that is final and lands on the cash wallet', async () => {
    const { user } = await setup('ent-cash');
    const groceries = await asUser(user, async (ctx) => placeId(ctx, 'Groceries'));
    const detail = await asUser(user, async (ctx) =>
      addTransaction(ctx, {
        amount: LKR(85_000),
        direction: 'out',
        description: 'veg market',
        categoryId: groceries,
        date: '2026-11-20',
      }),
    );
    expect(detail).toMatchObject({
      kind: 'purchase',
      state: 'confirmed',
      source: 'manual',
      purchaseDate: '2026-11-20',
      account: { name: 'Cash' },
      amount: LKR(-85_000),
      counterpartLabel: 'Groceries',
    });
    await expect(questionsOf(user)).resolves.toHaveLength(0);
  });

  it('asks about an entry with no category and keeps bank entries estimated', async () => {
    const { user, bank } = await setup('ent-ask');
    const detail = await asUser(user, async (ctx) =>
      addTransaction(ctx, { amount: LKR(50_000), direction: 'out', description: 'lunch', accountId: bank }),
    );
    expect(detail).toMatchObject({
      state: 'estimated',
      counterpartLabel: 'Uncategorised',
      hasOpenQuestion: true,
    });
    const [question] = await questionsOf(user);
    expect(question).toMatchObject({ kind: 'categorize', transaction_id: detail.id });
  });

  it('refuses money in without an account, two classifications, or the wrong currency', async () => {
    const { user, bank } = await setup('ent-invalid');
    const groceries = await asUser(user, async (ctx) => placeId(ctx, 'Groceries'));
    const kamal = await createPlace(user, 'person', 'Kamal');
    await expect(
      asUser(user, async (ctx) => addTransaction(ctx, { amount: LKR(1), direction: 'in', description: 'x' })),
    ).rejects.toMatchObject({ code: 'invalid_input' });
    await expect(
      asUser(user, async (ctx) =>
        addTransaction(ctx, {
          amount: LKR(1),
          direction: 'out',
          description: 'x',
          categoryId: groceries,
          personId: kamal,
        }),
      ),
    ).rejects.toMatchObject({ code: 'invalid_input' });
    await expect(
      asUser(user, async (ctx) =>
        addTransaction(ctx, {
          amount: { minor: 1, currency: 'USD' },
          direction: 'out',
          description: 'x',
          accountId: bank,
        }),
      ),
    ).rejects.toMatchObject({ code: 'invalid_input' });
  });

  it('posts the cash gap as one Cash, untracked line after an ATM withdrawal (J4)', async () => {
    const { user } = await setup('ent-j4');
    await send(
      user,
      sms({ type: 'atm', acct: '0001', amount: '5,000.00', ccy: 'LKR', at: '2026-11-22T17:03:00+05:30' }),
      '2026-11-22T17:03:30+05:30',
    );
    const eating = await asUser(user, async (ctx) => placeId(ctx, 'Eating out'));
    await asUser(user, async (ctx) =>
      addTransaction(ctx, {
        amount: LKR(120_000),
        direction: 'out',
        description: 'dinner',
        categoryId: eating,
        date: '2026-11-23',
      }),
    );
    const questionId = await asUser(user, async (ctx) => raiseCashCheck(ctx), { now: NOW });
    const count = await asUser(user, async (ctx) => recordCashCount(ctx, { countedMinor: 300_000 }), {
      now: NOW,
    });
    expect(count).toMatchObject({ expected: LKR(380_000), counted: LKR(300_000), gap: LKR(80_000) });
    await expect(linesOf(user, count.transactionId!)).resolves.toStrictEqual([
      ['Cash', -80_000],
      ['Cash, untracked', 80_000],
    ]);
    const answered = await questionsOf(user, 'answered');
    expect(answered.map((q) => q.id)).toStrictEqual([questionId]);
  });

  it('posts found cash from Other income and nothing for an exact count', async () => {
    const { user } = await setup('ent-found');
    const cash = await asUser(user, async (ctx) => roleId(ctx, 'cash_wallet'));
    const found = await asUser(user, async (ctx) => recordCashCount(ctx, { countedMinor: 5000 }), {
      now: NOW,
    });
    await expect(linesOf(user, found.transactionId!)).resolves.toStrictEqual([
      ['Cash', 5000],
      ['Other income', -5000],
    ]);
    const exact = await asUser(user, async (ctx) => recordCashCount(ctx, { countedMinor: 5000 }), {
      now: NOW,
    });
    expect(exact).toMatchObject({ gap: LKR(0), transactionId: null });
    await expect(balanceOf(user, cash)).resolves.toMatchObject({ balance: 5000 });
  });

  it('splits a shared recurring charge into owes-me lines, and one transfer clears one person (J5)', async () => {
    const { user, bank } = await setup('ent-j5');
    const phone = await asUser(user, async (ctx) => placeId(ctx, 'Phone & internet'));
    const ama = await createPlace(user, 'person', 'Ama');
    const kamal = await createPlace(user, 'person', 'Kamal', [{ kind: 'payee_pattern', value: 'KAMAL' }]);
    const nimal = await createPlace(user, 'person', 'Nimal');
    await asUser(user, async (ctx) =>
      upsertSharedBillTemplate(ctx, {
        name: 'Phone bill',
        matchPattern: 'sample telco',
        myCategoryId: phone,
        myWeight: 1,
        shares: [
          { personId: ama, weight: 1 },
          { personId: kamal, weight: 1 },
          { personId: nimal, weight: 1 },
        ],
      }),
    );
    await importRows(user, [
      { date: '2026-11-05', desc: 'PURCHASE SAMPLE TELCO', amount: -400_000 },
      { date: '2026-11-12', desc: 'TRANSFER KAMAL S', amount: 100_000 },
    ]);
    const [a, k, n] = await Promise.all([
      balanceOf(user, ama),
      balanceOf(user, kamal),
      balanceOf(user, nimal),
    ]);
    expect({ ama: a.balance, kamal: k.balance, nimal: n.balance }).toStrictEqual({
      ama: 100_000,
      kamal: 0,
      nimal: 100_000,
    });
    await expect(balanceOf(user, phone)).resolves.toMatchObject({ balance: 100_000 });
    await expect(balanceOf(user, bank)).resolves.toMatchObject({ balance: 9_700_000 });
  });

  it('settles with a person both ways', async () => {
    const { user, bank } = await setup('ent-settle');
    const kamal = await createPlace(user, 'person', 'Kamal');
    const paid = await asUser(user, async (ctx) =>
      settlePerson(ctx, {
        personId: kamal,
        amount: LKR(100_000),
        direction: 'they_paid_me',
        accountId: bank,
      }),
    );
    expect(paid).toMatchObject({
      kind: 'settlement',
      counterpartLabel: 'From Kamal',
      amount: LKR(100_000),
      state: 'estimated',
    });
    await asUser(user, async (ctx) =>
      settlePerson(ctx, { personId: kamal, amount: LKR(40_000), direction: 'i_paid_them', accountId: bank }),
    );
    await expect(balanceOf(user, kamal)).resolves.toMatchObject({ balance: -60_000 });
  });

  it('turns a receipt into an entry that the SMS then joins, and the statement confirms (J6)', async () => {
    const { user, bank } = await setup('ent-j6');
    const receipt = await asUser(user, async (ctx) =>
      attachReceipt(ctx, {
        bytes: PHOTO,
        mimeType: 'image/jpeg',
        via: 'web',
        extracted: { merchant: 'Sample Cafe', date: '2026-11-17', total: LKR(85_000) },
      }),
    );
    expect(receipt).toMatchObject({ created: true, joined: false });
    const joined = await send(
      user,
      sms({
        type: 'purchase',
        card: '1234',
        amount: '850.00',
        ccy: 'LKR',
        merchant: 'SAMPLE CAFE',
        at: '2026-11-17T14:34:00+05:30',
      }),
      '2026-11-17T14:36:02+05:30',
    );
    expect(joined.detail).toMatchObject({ outcome: 'joined', transactionId: receipt.transactionId });
    await importRows(user, [{ date: '2026-11-18', desc: 'PURCHASE SAMPLE CAFE', amount: -85_000 }]);
    const txns = await transactionsOf(user);
    expect(txns.filter((t) => t.kind === 'purchase')).toMatchObject([
      { id: receipt.transactionId, state: 'confirmed', source: 'photo' },
    ]);
    await expect(balanceOf(user, bank)).resolves.toStrictEqual({ balance: 9_915_000, cleared: 9_915_000 });
  });

  it('lets the statement row join a receipt directly, and a second upload of the same photo is the same receipt', async () => {
    const { user, bank } = await setup('ent-receipt-statement');
    const input = {
      bytes: PHOTO,
      mimeType: 'image/jpeg',
      via: 'mcp' as const,
      extracted: { merchant: 'Sample Grocer', date: '2026-11-10', total: LKR(42_000) },
    };
    const first = await asUser(user, async (ctx) => attachReceipt(ctx, input));
    await expect(asUser(user, async (ctx) => attachReceipt(ctx, input))).resolves.toMatchObject({
      transactionId: first.transactionId,
      created: false,
    });
    const result = await importRows(user, [
      { date: '2026-11-11', desc: 'PURCHASE SAMPLE GROCER', amount: -42_000 },
    ]);
    expect(result.summary).toMatchObject({ matchedEstimates: 1, created: 0 });
    await expect(linesOf(user, first.transactionId)).resolves.toStrictEqual([
      ['Test card', -42_000],
      ['Uncategorised', 42_000],
    ]);
    await expect(balanceOf(user, bank)).resolves.toMatchObject({ cleared: 9_958_000 });
  });

  it('attaches a receipt to an existing card transaction it matches', async () => {
    const { user } = await setup('ent-receipt-join');
    const purchase = await send(
      user,
      sms({
        type: 'purchase',
        card: '1234',
        amount: '850.00',
        ccy: 'LKR',
        merchant: 'SAMPLE CAFE',
        at: '2026-11-17T14:34:00+05:30',
      }),
      '2026-11-17T14:36:02+05:30',
    );
    const eating = await asUser(user, async (ctx) => placeId(ctx, 'Eating out'));
    const receipt = await asUser(user, async (ctx) =>
      attachReceipt(ctx, {
        bytes: PHOTO,
        mimeType: 'image/png',
        via: 'web',
        extracted: { merchant: 'SAMPLE CAFE', date: '2026-11-17', total: LKR(85_000), categoryId: eating },
      }),
    );
    expect(receipt).toMatchObject({
      transactionId: purchase.detail?.transactionId,
      created: false,
      joined: true,
    });
    await expect(linesOf(user, receipt.transactionId)).resolves.toStrictEqual([
      ['Test card', -85_000],
      ['Eating out', 85_000],
    ]);
  });

  it('edits the classification, saves a rule, tags a project and changes the description', async () => {
    const { user, bank } = await setup('ent-edit');
    const detail = await asUser(user, async (ctx) =>
      addTransaction(ctx, {
        amount: LKR(50_000),
        direction: 'out',
        description: 'SAMPLE BOOKSHOP',
        merchant: 'Sample Bookshop',
        accountId: bank,
      }),
    );
    const education = await asUser(user, async (ctx) => placeId(ctx, 'Education'));
    const project = await asUser(user, async (ctx) => {
      const [row] = await ctx.tx<
        { id: string }[]
      >`insert into nett.projects (name) values ('Course') returning id`;
      return row!.id;
    });
    const edited = await asUser(user, async (ctx) =>
      editTransaction(ctx, {
        transactionId: detail.id,
        classify: { type: 'categorize', categoryId: education },
        saveAsRule: true,
        projectId: project,
        description: 'Course books',
      }),
    );
    expect(edited).toMatchObject({
      counterpartLabel: 'Education',
      projectId: project,
      description: 'Course books',
      hasOpenQuestion: false,
    });
    const rules = await asUser(
      user,
      async (ctx) =>
        ctx.tx<{ pattern: string; created_via: string }[]>`select pattern, created_via from nett.rules`,
    );
    // The entry had an open categorize question, so the edit answered it: the rule is from an answer.
    expect([...rules]).toStrictEqual([{ pattern: 'SAMPLE BOOKSHOP', created_via: 'answer' }]);
  });

  it('voids a manual entry but never a statement-backed one', async () => {
    const { user } = await setup('ent-void');
    const detail = await asUser(user, async (ctx) =>
      addTransaction(ctx, { amount: LKR(1000), direction: 'out', description: 'oops' }),
    );
    await asUser(user, async (ctx) => voidTransaction(ctx, detail.id, 'typed twice'));
    await importRows(user, [{ date: '2026-11-11', desc: 'INTEREST', amount: 100 }]);
    const before = await transactionsOf(user);
    const backed = before.find((t) => t.kind === 'interest');
    await expect(asUser(user, async (ctx) => voidTransaction(ctx, backed!.id, 'no'))).rejects.toMatchObject({
      code: 'conflict',
    });
    const after = await transactionsOf(user);
    const states = after.map((t) => t.state).toSorted();
    expect(states).toStrictEqual(['confirmed', 'confirmed', 'void']);
  });

  it('validates shared-bill templates and updates them in place', async () => {
    const { user } = await setup('ent-template');
    const phone = await asUser(user, async (ctx) => placeId(ctx, 'Phone & internet'));
    const ama = await createPlace(user, 'person', 'Ama');
    const created = await asUser(user, async (ctx) =>
      upsertSharedBillTemplate(ctx, {
        name: 'Phone',
        matchPattern: 'TELCO',
        myCategoryId: phone,
        myWeight: 1,
        shares: [{ personId: ama, weight: 2 }],
      }),
    );
    await asUser(user, async (ctx) =>
      upsertSharedBillTemplate(ctx, {
        id: created.id,
        name: 'Phone bill',
        matchPattern: 'TELCO',
        myCategoryId: phone,
        myWeight: 1,
        shares: [{ personId: ama, weight: 1 }],
      }),
    );
    const rows = await asUser(
      user,
      async (ctx) =>
        ctx.tx<{ name: string; shares: unknown }[]>`select name, shares from nett.shared_bill_templates`,
    );
    expect([...rows]).toStrictEqual([
      { name: 'Phone bill', shares: [{ person_account_id: ama, weight: 1 }] },
    ]);
    await expect(
      asUser(user, async (ctx) =>
        upsertSharedBillTemplate(ctx, {
          name: 'Bad',
          matchPattern: 'X Y',
          myCategoryId: ama,
          myWeight: 1,
          shares: [{ personId: ama, weight: 1 }],
        }),
      ),
    ).rejects.toMatchObject({ code: 'invalid_input' });
  });

  it('never lets another user touch a transaction, person or category', async () => {
    const { user, bank } = await setup('ent-iso-a');
    const { user: other, bank: otherBank } = await setup('ent-iso-b');
    const detail = await asUser(user, async (ctx) =>
      addTransaction(ctx, { amount: LKR(1000), direction: 'out', description: 'mine', accountId: bank }),
    );
    const kamal = await createPlace(user, 'person', 'Kamal');
    const groceries = await asUser(user, async (ctx) => placeId(ctx, 'Groceries'));
    const denied = { code: 'not_found' };
    await expect(
      asUser(other, async (ctx) => editTransaction(ctx, { transactionId: detail.id, description: 'x' })),
    ).rejects.toMatchObject(denied);
    await expect(asUser(other, async (ctx) => voidTransaction(ctx, detail.id, 'x'))).rejects.toMatchObject(
      denied,
    );
    await expect(
      asUser(other, async (ctx) =>
        attachReceipt(ctx, { bytes: PHOTO, mimeType: 'image/jpeg', via: 'web', transactionId: detail.id }),
      ),
    ).rejects.toMatchObject(denied);
    await expect(
      asUser(other, async (ctx) =>
        settlePerson(ctx, {
          personId: kamal,
          amount: LKR(1),
          direction: 'they_paid_me',
          accountId: otherBank,
        }),
      ),
    ).rejects.toMatchObject(denied);
    await expect(
      asUser(other, async (ctx) =>
        addTransaction(ctx, { amount: LKR(1), direction: 'out', description: 'x', categoryId: groceries }),
      ),
    ).rejects.toMatchObject(denied);
  });
});
