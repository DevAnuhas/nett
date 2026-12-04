/**
 * Undo of an entry just made (D-070) against Postgres: Add, Count cash and Settle up void through the
 * one void path with the flow's reason; anything that changed, matched or built on the entry since
 * its version was read refuses it, and nothing is ever deleted.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AddTransactionInput, EditTransactionInput, UndoEntryInput } from '../../../src/contracts.ts';
import { audited } from '../../../src/db.ts';
import {
  addTransaction,
  attachReceipt,
  editTransaction,
  entryVersion,
  recordCashCount,
  settlePerson,
  undoEntry,
  voidTransaction,
} from '../../../src/entries.ts';
import { swapParsersForTests } from '../../../src/engine/parsers.ts';
import { importStatement } from '../../../src/imports.ts';
import { ingestSms } from '../../../src/ingest.ts';
import { asUser, createTestUser, deleteTestUsers, testSql } from '../helpers.ts';
import type { TestUser } from '../helpers.ts';
import { balanceOf, createBank, createPlace, NOW, placeId, questionsOf, roleId } from './helpers.ts';
import { sms, statementFile, testBank } from './testbank.ts';

const LKR = (minor: number) => ({ minor, currency: 'LKR' });
const PHOTO = new Uint8Array([255, 216, 255, 224, 1, 2, 3]);

async function txnRow(user: TestUser, id: string) {
  return asUser(user, async (ctx) => {
    const [row] = await ctx.tx<{ state: string; void_reason: string | null }[]>`
      select state, void_reason from nett.transactions where id = ${id}`;
    return row ?? null;
  });
}

async function undo(user: TestUser, ticket: UndoEntryInput) {
  return asUser(user, async (ctx) => undoEntry(ctx, ticket), { now: NOW });
}

/** Adds an entry and reads its version in the same transaction, as the web action does. */
async function added(user: TestUser, input: AddTransactionInput): Promise<UndoEntryInput> {
  return asUser(
    user,
    async (ctx) => {
      const detail = await addTransaction(ctx, input);
      return {
        transactionId: detail.id,
        flow: 'add' as const,
        version: await entryVersion(ctx, detail.id, 'add'),
      };
    },
    { now: NOW },
  );
}

async function cashSpend(user: TestUser, minor: number): Promise<UndoEntryInput> {
  return added(user, { amount: LKR(minor), direction: 'out', description: 'tea', date: '2026-12-01' });
}

async function counted(user: TestUser, countedMinor: number): Promise<UndoEntryInput> {
  return asUser(
    user,
    async (ctx) => {
      const result = await recordCashCount(ctx, { countedMinor });
      const id = result.transactionId ?? '';
      return {
        transactionId: id,
        flow: 'cash_count' as const,
        version: await entryVersion(ctx, id, 'cash_count'),
      };
    },
    { now: NOW },
  );
}

/** An SMS for the test card that joins a pending Rs 850.00 SAMPLE CAFE entry of 17 Nov. */
async function cafeSms(user: TestUser) {
  return asUser(
    user,
    async (ctx) =>
      ingestSms(ctx, {
        text: sms({
          type: 'purchase',
          card: '1234',
          amount: '850.00',
          ccy: 'LKR',
          merchant: 'SAMPLE CAFE',
          at: '2026-11-17T14:34:00+05:30',
        }),
        sender: 'TESTBANK',
        receivedAt: '2026-11-17T14:36:02+05:30',
        via: 'test',
      }),
    { now: NOW },
  );
}

async function cafeStatement(user: TestUser) {
  const bytes = statementFile({
    account: '8000000001',
    opening: 10_000_000,
    period: ['2026-11-01', '2026-11-30'],
    rows: [{ date: '2026-11-18', desc: 'PURCHASE SAMPLE CAFE', amount: -85_000 }],
  });
  return asUser(
    user,
    async (ctx) => importStatement(ctx, { fileName: 'nov.txt', bytes, mimeType: 'text/plain', via: 'test' }),
    { now: NOW },
  );
}

describe('undo an entry just made', () => {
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

  it('voids a spend with "added by mistake", keeps it in history and closes its question', async () => {
    const { user } = await setup('undo-add');
    const cash = await asUser(user, async (ctx) => roleId(ctx, 'cash_wallet'));
    const before = await balanceOf(user, cash);
    const ticket = await cashSpend(user, 85_000);
    await expect(questionsOf(user)).resolves.toHaveLength(1);
    await expect(undo(user, ticket)).resolves.toStrictEqual({
      transactionId: ticket.transactionId,
      voided: true,
    });
    await expect(txnRow(user, ticket.transactionId)).resolves.toStrictEqual({
      state: 'void',
      void_reason: 'added by mistake',
    });
    await expect(balanceOf(user, cash)).resolves.toStrictEqual(before);
    await expect(questionsOf(user)).resolves.toHaveLength(0);
  });

  it('voids money in that went into a bank place', async () => {
    const { user, bank } = await setup('undo-in');
    const salary = await createPlace(user, 'income', 'Salary');
    const ticket = await added(user, {
      amount: LKR(25_000_000),
      direction: 'in',
      description: 'December salary',
      accountId: bank,
      incomeAccountId: salary,
      date: '2026-12-01',
    });
    await undo(user, ticket);
    await expect(txnRow(user, ticket.transactionId)).resolves.toMatchObject({ state: 'void' });
    await expect(balanceOf(user, bank)).resolves.toMatchObject({ balance: 0 });
  });

  it('treats a second Undo as done and changes nothing', async () => {
    const { user } = await setup('undo-twice');
    const ticket = await cashSpend(user, 1000);
    await undo(user, ticket);
    await expect(undo(user, ticket)).resolves.toStrictEqual({
      transactionId: ticket.transactionId,
      voided: false,
    });
    await expect(txnRow(user, ticket.transactionId)).resolves.toMatchObject({
      void_reason: 'added by mistake',
    });
  });

  it('voids a settlement with "Settlement undone" and puts the person back where they were', async () => {
    const { user, bank } = await setup('undo-settle');
    const ama = await createPlace(user, 'person', 'Ama');
    const ticket = await asUser(
      user,
      async (ctx) => {
        const detail = await settlePerson(ctx, {
          personId: ama,
          amount: LKR(200_000),
          direction: 'they_paid_me',
          accountId: bank,
          date: '2026-12-01',
          note: 'cash at lunch',
        });
        return {
          transactionId: detail.id,
          flow: 'settle' as const,
          version: await entryVersion(ctx, detail.id, 'settle'),
        };
      },
      { now: NOW },
    );
    await expect(balanceOf(user, ama)).resolves.toMatchObject({ balance: -200_000 });
    await undo(user, ticket);
    await expect(txnRow(user, ticket.transactionId)).resolves.toStrictEqual({
      state: 'void',
      void_reason: 'Settlement undone',
    });
    await expect(balanceOf(user, ama)).resolves.toMatchObject({ balance: 0 });
  });

  it('voids the gap a cash count posted with "Cash count undone" and keeps the count', async () => {
    const { user } = await setup('undo-count');
    const cash = await asUser(user, async (ctx) => roleId(ctx, 'cash_wallet'));
    const ticket = await counted(user, 50_000);
    await expect(balanceOf(user, cash)).resolves.toMatchObject({ balance: 50_000 });
    await undo(user, ticket);
    await expect(txnRow(user, ticket.transactionId)).resolves.toStrictEqual({
      state: 'void',
      void_reason: 'Cash count undone',
    });
    await expect(balanceOf(user, cash)).resolves.toMatchObject({ balance: 0 });
    const counts = await asUser(user, async (ctx) => [
      ...(await ctx.tx<{ transaction_id: string | null }[]>`select transaction_id from nett.cash_counts`),
    ]);
    expect(counts).toStrictEqual([{ transaction_id: ticket.transactionId }]);
  });

  it('refuses a flow that does not match the entry, changing nothing', async () => {
    const { user } = await setup('undo-flow');
    const spend = await cashSpend(user, 1000);
    const count = await counted(user, 100_000);
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- a client sending a flow the type does not allow
    const unknownFlow = { ...count, flow: 'void' } as unknown as UndoEntryInput;
    await expect(undo(user, { ...spend, flow: 'cash_count' })).rejects.toMatchObject({
      code: 'invalid_input',
    });
    await expect(undo(user, { ...count, flow: 'add' })).rejects.toMatchObject({ code: 'invalid_input' });
    await expect(undo(user, unknownFlow)).rejects.toMatchObject({ code: 'invalid_input' });
    await expect(
      Promise.all([txnRow(user, spend.transactionId), txnRow(user, count.transactionId)]),
    ).resolves.toMatchObject([{ state: 'confirmed' }, { state: 'confirmed' }]);
  });

  it('never undoes a settlement with Add’s reason, nor an Add with Settle up’s', async () => {
    const { user, bank } = await setup('undo-flow-bound');
    const ama = await createPlace(user, 'person', 'Ama');
    const settled = await asUser(
      user,
      async (ctx) => {
        const detail = await settlePerson(ctx, {
          personId: ama,
          amount: LKR(200_000),
          direction: 'they_paid_me',
          accountId: bank,
          date: '2026-12-01',
        });
        return {
          transactionId: detail.id,
          flow: 'settle' as const,
          version: await entryVersion(ctx, detail.id, 'settle'),
        };
      },
      { now: NOW },
    );
    // Add makes a settlement too when a person owes all of it: same kind, its own flow.
    const lent = await added(user, {
      amount: LKR(5000),
      direction: 'out',
      description: 'ticket',
      personId: ama,
    });
    await expect(undo(user, { ...settled, flow: 'add' })).rejects.toMatchObject({
      code: 'invalid_input',
      message: 'this Undo was issued for settle, not add',
    });
    await expect(undo(user, { ...lent, flow: 'settle' })).rejects.toMatchObject({
      code: 'invalid_input',
      message: 'this Undo was issued for add, not settle',
    });
    await expect(
      Promise.all([txnRow(user, settled.transactionId), txnRow(user, lent.transactionId)]),
    ).resolves.toMatchObject([{ state: 'estimated' }, { state: 'confirmed' }]);
    await expect(undo(user, settled)).resolves.toMatchObject({ voided: true });
    await expect(txnRow(user, settled.transactionId)).resolves.toMatchObject({
      void_reason: 'Settlement undone',
    });
  });

  it('refuses Settle up’s Undo on a spend, and issues no version for a flow that is not the entry’s', async () => {
    const { user } = await setup('undo-flow-kind');
    const spend = await cashSpend(user, 1000);
    const count = await counted(user, 100_000);
    await expect(undo(user, { ...spend, flow: 'settle' })).rejects.toMatchObject({
      code: 'invalid_input',
      message: 'this is not a settlement',
    });
    await expect(
      asUser(user, async (ctx) => entryVersion(ctx, count.transactionId, 'add')),
    ).rejects.toMatchObject({ code: 'invalid_input', message: 'this is a cash count, not an entry' });
    await expect(
      asUser(user, async (ctx) => entryVersion(ctx, spend.transactionId, 'cash_count')),
    ).rejects.toMatchObject({ code: 'invalid_input', message: 'this is not a cash count' });
  });

  it('refuses an entry voided some other way meanwhile', async () => {
    const { user } = await setup('undo-voided');
    const ticket = await cashSpend(user, 1000);
    await asUser(user, async (ctx) => voidTransaction(ctx, ticket.transactionId, 'duplicate'));
    await expect(undo(user, ticket)).rejects.toMatchObject({
      code: 'conflict',
      message: 'It was already voided.',
      detail: { refusal: 'already_void' },
    });
    await expect(txnRow(user, ticket.transactionId)).resolves.toMatchObject({ void_reason: 'duplicate' });
  });

  it.each<[string, (groceries: string) => Omit<EditTransactionInput, 'transactionId'>]>([
    ['a new description', () => ({ description: 'tea and buns' })],
    ['a note', () => ({ note: 'for the office' })],
    [
      'a category (its question answered)',
      (groceries) => ({ classify: { type: 'categorize', categoryId: groceries } }),
    ],
  ])('refuses an entry given %s since', async (_what, edit) => {
    const { user } = await setup('undo-changed');
    const groceries = await asUser(user, async (ctx) => placeId(ctx, 'Groceries'));
    const ticket = await cashSpend(user, 1000);
    await asUser(user, async (ctx) =>
      editTransaction(ctx, { transactionId: ticket.transactionId, ...edit(groceries) }),
    );
    await expect(undo(user, ticket)).rejects.toMatchObject({
      code: 'conflict',
      message: 'It changed after it was saved, so it stays.',
      detail: { refusal: 'changed' },
    });
    await expect(txnRow(user, ticket.transactionId)).resolves.toMatchObject({ state: 'confirmed' });
  });

  it.each(['', 'not-a-version'])('refuses the version %j', async (version) => {
    const { user } = await setup('undo-version');
    const ticket = await cashSpend(user, 1000);
    await expect(undo(user, { ...ticket, version })).rejects.toMatchObject({
      code: 'conflict',
      detail: { refusal: 'changed' },
    });
  });

  it('refuses another entry’s version', async () => {
    const { user } = await setup('undo-other-version');
    const first = await cashSpend(user, 1000);
    const second = await cashSpend(user, 2000);
    await expect(undo(user, { ...first, version: second.version })).rejects.toMatchObject({
      code: 'conflict',
      detail: { refusal: 'changed' },
    });
  });

  it('refuses once a bank message joined the entry, then once the statement confirmed it', async () => {
    const { user, bank } = await setup('undo-joined');
    const ticket = await added(user, {
      amount: LKR(85_000),
      direction: 'out',
      description: 'lunch',
      merchant: 'Sample Cafe',
      accountId: bank,
      date: '2026-11-17',
    });
    const joined = await cafeSms(user);
    expect(joined.detail).toMatchObject({ outcome: 'joined', transactionId: ticket.transactionId });
    await expect(undo(user, ticket)).rejects.toMatchObject({
      code: 'conflict',
      message: 'A bank message was matched to it, so it stays.',
      detail: { refusal: 'bank_message' },
    });
    await cafeStatement(user);
    await expect(undo(user, ticket)).rejects.toMatchObject({
      code: 'conflict',
      detail: { refusal: 'statement' },
    });
    await expect(txnRow(user, ticket.transactionId)).resolves.toMatchObject({ state: 'confirmed' });
  });

  it('refuses once another payment is linked to the entry, from either side', async () => {
    const { user } = await setup('undo-linked');
    const ticket = await cashSpend(user, 5000);
    const other = await cashSpend(user, 1000);
    await asUser(user, async (ctx) => {
      await ctx.tx`insert into nett.transaction_links (from_transaction_id, to_transaction_id, kind)
        values (${other.transactionId}, ${ticket.transactionId}, 'refund_of')`;
    });
    await expect(undo(user, ticket)).rejects.toMatchObject({
      code: 'conflict',
      detail: { refusal: 'linked' },
    });
    await expect(undo(user, other)).rejects.toMatchObject({
      code: 'conflict',
      detail: { refusal: 'linked' },
    });
  });

  it('refuses a cash entry once the cash was counted after it', async () => {
    const { user } = await setup('undo-counted-after');
    const spend = await cashSpend(user, 1000);
    await counted(user, 50_000);
    await expect(undo(user, spend)).rejects.toMatchObject({
      code: 'conflict',
      message: 'The cash was counted again after it, so it stays.',
      detail: { refusal: 'counted_since' },
    });
  });

  it('refuses a count once the cash was counted again, and undoes the later one', async () => {
    const { user } = await setup('undo-recount');
    const first = await counted(user, 50_000);
    const second = await counted(user, 40_000);
    await expect(undo(user, first)).rejects.toMatchObject({
      code: 'conflict',
      detail: { refusal: 'counted_since' },
    });
    await expect(undo(user, second)).resolves.toMatchObject({ voided: true });
  });

  it('undoes a spend with its receipt photo when the version was read after the photo', async () => {
    const { user } = await setup('undo-photo');
    const before = await cashSpend(user, 85_000);
    const after = await asUser(
      user,
      async (ctx) => {
        await attachReceipt(ctx, {
          bytes: PHOTO,
          mimeType: 'image/jpeg',
          transactionId: before.transactionId,
          via: 'web',
        });
        return { ...before, version: await entryVersion(ctx, before.transactionId, 'add') };
      },
      { now: NOW },
    );
    await expect(undo(user, before)).rejects.toMatchObject({
      code: 'conflict',
      detail: { refusal: 'changed' },
    });
    await expect(undo(user, after)).resolves.toMatchObject({ voided: true });
  });

  it('never lets another user read or undo an entry', async () => {
    const { user: owner } = await setup('undo-owner');
    const { user: other } = await setup('undo-other');
    const ticket = await cashSpend(owner, 1000);
    await expect(undo(other, ticket)).rejects.toMatchObject({ code: 'not_found' });
    await expect(
      asUser(other, async (ctx) => entryVersion(ctx, ticket.transactionId, 'add')),
    ).rejects.toMatchObject({
      code: 'not_found',
    });
    await expect(undo(other, { ...ticket, transactionId: 'not-a-uuid' })).rejects.toMatchObject({
      code: 'not_found',
    });
    await expect(txnRow(owner, ticket.transactionId)).resolves.toMatchObject({ state: 'confirmed' });
  });

  it('audits an Undo once, as a void, with the outcome', async () => {
    const { user } = await setup('undo-audit');
    const ticket = await cashSpend(user, 1000);
    const call = async (t: UndoEntryInput) =>
      audited(
        testSql(),
        { type: 'web', userId: user.userId },
        { action: 'web.void_transaction', detail: { undo: t.flow }, now: NOW },
        async (ctx) => undoEntry(ctx, t),
      );
    await call(ticket);
    await expect(call({ ...ticket, flow: 'settle' })).rejects.toMatchObject({ code: 'invalid_input' });
    const rows = await asUser(user, async (ctx) => [
      ...(await ctx.tx<{ outcome: string; detail: unknown }[]>`
        select outcome, detail from nett.audit_log where action = 'web.void_transaction' order by id`),
    ]);
    expect(rows).toStrictEqual([
      { outcome: 'ok', detail: { undo: 'add' } },
      { outcome: 'error', detail: { undo: 'settle', error: 'invalid_input' } },
    ]);
  });
});
