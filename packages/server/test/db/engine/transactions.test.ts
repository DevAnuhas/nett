/** listTransactions / getTransaction against Postgres: filters, cursor pages, labels, evidence. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { addTransaction, attachReceipt, voidTransaction } from '../../../src/entries.ts';
import { ingestSms } from '../../../src/ingest.ts';
import { importStatement } from '../../../src/imports.ts';
import { getTransaction, listTransactions } from '../../../src/transactions.ts';
import { swapParsersForTests } from '../../../src/engine/parsers.ts';
import { asUser, createTestUser, deleteTestUsers } from '../helpers.ts';
import type { TestUser } from '../helpers.ts';
import { createBank, createPlace, NOW, placeId } from './helpers.ts';
import { sms, statementFile, testBank } from './testbank.ts';

const LKR = (minor: number) => ({ minor, currency: 'LKR' });

async function spend(user: TestUser, amount: number, date: string, description: string) {
  return asUser(user, async (ctx) =>
    addTransaction(ctx, { amount: LKR(amount), direction: 'out', description, date }),
  );
}

describe('transactions', () => {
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
      ],
    });
    return { user, bank };
  }

  it('pages newest first with a cursor, without gaps or repeats', async () => {
    const { user } = await setup('txn-pages');
    const made = [];
    for (const [i, date] of [
      '2026-11-01',
      '2026-11-02',
      '2026-11-02',
      '2026-11-03',
      '2026-11-05',
    ].entries()) {
      // oxlint-disable-next-line no-await-in-loop -- creation order matters for the expected page order
      made.push(await spend(user, 1000 + i, date, `spend ${i}`));
    }
    const first = await asUser(user, async (ctx) => listTransactions(ctx, { limit: 2 }));
    const second = await asUser(user, async (ctx) =>
      listTransactions(ctx, { limit: 2, cursor: first.nextCursor! }),
    );
    const third = await asUser(user, async (ctx) =>
      listTransactions(ctx, { limit: 2, cursor: second.nextCursor! }),
    );
    const ids = [...first.items, ...second.items, ...third.items].map((t) => t.id);
    expect(ids).toStrictEqual([made[4], made[3], made[2], made[1], made[0]].map((m) => m!.id));
    expect(third.nextCursor).toBeNull();
  });

  it('filters by place, category, dates, search, state and amount', async () => {
    const { user, bank } = await setup('txn-filter');
    const groceries = await asUser(user, async (ctx) => placeId(ctx, 'Groceries'));
    await asUser(user, async (ctx) =>
      addTransaction(ctx, {
        amount: LKR(5000),
        direction: 'out',
        description: 'Veg 100%_market',
        categoryId: groceries,
        date: '2026-11-10',
      }),
    );
    await asUser(user, async (ctx) =>
      addTransaction(ctx, {
        amount: LKR(90_000),
        direction: 'out',
        description: 'Shoes',
        accountId: bank,
        date: '2026-11-12',
      }),
    );
    const gone = await spend(user, 700, '2026-11-11', 'typo');
    await asUser(user, async (ctx) => voidTransaction(ctx, gone.id, 'typed twice'));
    const list = async (filter: Parameters<typeof listTransactions>[1]) => {
      const page = await asUser(user, async (ctx) => listTransactions(ctx, filter));
      return page.items.map((t) => t.description);
    };
    await expect(list({ categoryId: groceries })).resolves.toStrictEqual(['Veg 100%_market']);
    await expect(list({ accountId: bank, from: '2026-11-11', to: '2026-11-30' })).resolves.toStrictEqual([
      'Shoes',
    ]);
    await expect(list({ search: '%_m' })).resolves.toStrictEqual(['Veg 100%_market']);
    await expect(list({ state: ['void'] })).resolves.toStrictEqual(['typo']);
    await expect(list({ minAbsMinor: 10_000 })).resolves.toStrictEqual(['Shoes']);
  });

  it('rejects malformed filters and cursors', async () => {
    const { user } = await setup('txn-badfilter');
    await expect(
      asUser(user, async (ctx) => listTransactions(ctx, { cursor: 'nonsense' })),
    ).rejects.toMatchObject({ code: 'invalid_input' });
    await expect(
      asUser(user, async (ctx) => listTransactions(ctx, { from: '2026/11/01' })),
    ).rejects.toMatchObject({ code: 'invalid_input' });
    await expect(
      asUser(user, async (ctx) => listTransactions(ctx, { accountId: 'x' })),
    ).rejects.toMatchObject({ code: 'invalid_input' });
  });

  it('labels the counterpart: category, person, split', async () => {
    const { user, bank } = await setup('txn-labels');
    const phone = await asUser(user, async (ctx) => placeId(ctx, 'Phone & internet'));
    const ama = await createPlace(user, 'person', 'Ama');
    const kamal = await createPlace(user, 'person', 'Kamal');
    const lend = await asUser(user, async (ctx) =>
      addTransaction(ctx, {
        amount: LKR(1000),
        direction: 'out',
        description: 'lend',
        personId: ama,
        accountId: bank,
      }),
    );
    const bill = await asUser(user, async (ctx) =>
      addTransaction(ctx, {
        amount: LKR(3000),
        direction: 'out',
        description: 'phone',
        accountId: bank,
        split: {
          categoryId: phone,
          myWeight: 1,
          shares: [
            { personId: ama, weight: 1 },
            { personId: kamal, weight: 1 },
          ],
        },
      }),
    );
    expect([lend.counterpartLabel, bill.counterpartLabel, bill.kind]).toStrictEqual([
      'To Ama',
      'Phone & internet, split with 2 people',
      'shared_bill',
    ]);
  });

  it('shows SMS, statement and photo evidence, links and events in the detail', async () => {
    const { user } = await setup('txn-detail');
    await asUser(user, async (ctx) =>
      ingestSms(ctx, {
        text: sms({
          type: 'declined',
          amount: '850.00',
          ccy: 'LKR',
          merchant: 'SAMPLE CAFE',
          at: '2026-11-17T14:30:00+05:30',
        }),
        sender: 'TESTBANK',
        receivedAt: '2026-11-17T14:30:10+05:30',
        via: 'test',
      }),
    );
    const text = sms({
      type: 'purchase',
      card: '1234',
      amount: '850.00',
      ccy: 'LKR',
      merchant: 'SAMPLE CAFE',
      at: '2026-11-17T14:34:00+05:30',
    });
    const purchase = await asUser(user, async (ctx) =>
      ingestSms(ctx, { text, sender: 'TESTBANK', receivedAt: '2026-11-17T14:36:02+05:30', via: 'test' }),
    );
    const id = purchase.detail!.transactionId!;
    await asUser(user, async (ctx) =>
      attachReceipt(ctx, {
        bytes: new Uint8Array([1, 2, 3]),
        mimeType: 'image/jpeg',
        via: 'web',
        transactionId: id,
      }),
    );
    const bytes = statementFile({
      account: '8000000001',
      opening: 1_000_000,
      period: ['2026-11-01', '2026-11-30'],
      rows: [{ date: '2026-11-18', desc: 'PURCHASE SAMPLE CAFE', amount: -85_000 }],
    });
    await asUser(
      user,
      async (ctx) =>
        importStatement(ctx, { fileName: 'nov.txt', bytes, mimeType: 'text/plain', via: 'test' }),
      { now: NOW },
    );
    const detail = await asUser(user, async (ctx) => getTransaction(ctx, id));
    expect(detail.evidence.map((e) => e.role)).toStrictEqual(['sms', 'receipt', 'statement_row']);
    expect(detail.evidence[0]?.sms).toMatchObject({ sender: 'TESTBANK', text });
    expect(detail.evidence[2]?.statementRow).toMatchObject({
      fileName: 'nov.txt',
      seq: 0,
      txnDate: '2026-11-18',
      amount: LKR(-85_000),
      balance: LKR(915_000),
    });
    expect(detail.evidence[1]?.photo?.url).toMatch(/^memory:\/\//u);
    expect({
      state: detail.state,
      events: detail.events,
      hasQuestion: detail.questionId !== null,
    }).toMatchObject({
      state: 'confirmed',
      events: [{ kind: 'declined', text: 'Declined at SAMPLE CAFE for Rs 850.00' }],
      hasQuestion: true,
    });
  });

  it('shows fee_of links in both directions', async () => {
    const { user } = await setup('txn-links');
    const bytes = statementFile({
      account: '8000000001',
      opening: 10_000_000,
      period: ['2026-11-01', '2026-11-30'],
      rows: [
        { date: '2026-11-03', desc: 'TRANSFER K PERERA', amount: -1_500_000 },
        { date: '2026-11-03', desc: 'FEE K PERERA', amount: -2500 },
      ],
    });
    await asUser(
      user,
      async (ctx) =>
        importStatement(ctx, { fileName: 'nov.txt', bytes, mimeType: 'text/plain', via: 'test' }),
      { now: NOW },
    );
    const page = await asUser(user, async (ctx) => listTransactions(ctx, { kind: ['fee'] }));
    const fee = await asUser(user, async (ctx) => getTransaction(ctx, page.items[0]!.id));
    const [link] = fee.links;
    const transfer = await asUser(user, async (ctx) => getTransaction(ctx, link!.transactionId));
    expect(link).toMatchObject({ kind: 'fee_of', direction: 'to', description: 'TRANSFER K PERERA' });
    expect(transfer.links).toMatchObject([{ kind: 'fee_of', direction: 'from', transactionId: fee.id }]);
  });

  it('never shows another user a transaction', async () => {
    const { user } = await setup('txn-iso-a');
    const { user: other } = await setup('txn-iso-b');
    const mine = await spend(user, 1000, '2026-11-01', 'mine');
    await expect(asUser(other, async (ctx) => getTransaction(ctx, mine.id))).rejects.toMatchObject({
      code: 'not_found',
    });
    const page = await asUser(other, async (ctx) => listTransactions(ctx, {}));
    expect(page.items).toStrictEqual([]);
  });
});
