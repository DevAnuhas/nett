/**
 * The fields Add and Settle up offer (parity with the iPhone app): the date in the owner's time zone
 * and never in the future (D-071), a person who owes all of it or pays half (split exactly, the
 * owner's share taking the odd cent), money in from a person, and a settlement's date and note.
 */
import { afterAll, describe, expect, it } from 'vitest';
import type { SettlePersonInput } from '../../../src/contracts.ts';
import { addTransaction, settlePerson } from '../../../src/entries.ts';
import { one } from '../../../src/db.ts';
import { getTransaction } from '../../../src/transactions.ts';
import { asUser, createTestUser, deleteTestUsers } from '../helpers.ts';
import type { TestUser } from '../helpers.ts';
import { balanceOf, createBank, createPlace, linesOf, placeId } from './helpers.ts';

const LKR = (minor: number) => ({ minor, currency: 'LKR' });
/** 20:00 UTC on 2 Dec: already 3 Dec in Colombo (UTC+5:30), still 2 Dec in UTC. */
const LATE_UTC = new Date('2026-12-02T20:00:00Z');
/** 05:00 UTC on 2 Dec: 2 Dec in UTC and Colombo, still 1 Dec in Los Angeles (UTC−8). */
const EARLY_UTC = new Date('2026-12-02T05:00:00Z');

async function spendOn(user: TestUser, date: string | undefined, now: Date) {
  return asUser(
    user,
    async (ctx) => addTransaction(ctx, { amount: LKR(1000), direction: 'out', description: 'tea', date }),
    { now },
  );
}

async function settleOn(user: TestUser, input: SettlePersonInput) {
  return asUser(user, async (ctx) => settlePerson(ctx, input), { now: LATE_UTC });
}

describe('entry fields', () => {
  const users: TestUser[] = [];
  afterAll(async () => {
    await deleteTestUsers(...users);
  });

  async function setup(label: string, timeZone = 'Asia/Colombo'): Promise<TestUser> {
    const user = await createTestUser(label);
    users.push(user);
    await asUser(user, async (ctx) => {
      await ctx.tx`update nett.profiles set timezone = ${timeZone} where owner_id = ${user.userId}`;
    });
    return user;
  }

  it('takes today in Colombo when the server’s UTC date is still yesterday, and refuses tomorrow', async () => {
    const user = await setup('fields-colombo');
    await expect(spendOn(user, '2026-12-03', LATE_UTC)).resolves.toMatchObject({
      purchaseDate: '2026-12-03',
    });
    await expect(spendOn(user, undefined, LATE_UTC)).resolves.toMatchObject({ purchaseDate: '2026-12-03' });
    await expect(spendOn(user, '2026-12-04', LATE_UTC)).rejects.toMatchObject({
      code: 'invalid_input',
      message: "the date can't be in the future",
      detail: { field: 'date', reason: 'future' },
    });
  });

  it('refuses the server’s UTC date when the owner’s day has not reached it yet', async () => {
    const user = await setup('fields-la', 'America/Los_Angeles');
    await expect(spendOn(user, undefined, EARLY_UTC)).resolves.toMatchObject({ purchaseDate: '2026-12-01' });
    await expect(spendOn(user, '2026-12-02', EARLY_UTC)).rejects.toMatchObject({ code: 'invalid_input' });
    await expect(spendOn(user, '2025-12-31', EARLY_UTC)).resolves.toMatchObject({
      purchaseDate: '2025-12-31',
    });
  });

  it.each(['2026-02-30', '2026-12', '03/12/2026', ''])('refuses %j, which is not a day', async (date) => {
    const user = await setup('fields-bad-date');
    await expect(spendOn(user, date, LATE_UTC)).rejects.toMatchObject({ code: 'invalid_input' });
  });

  it('records a spend a person owes in full, and money in when they pay it back', async () => {
    const user = await setup('fields-person');
    const bank = await createBank(user, { name: 'Test bank' });
    const ama = await createPlace(user, 'person', 'Ama');
    const lent = await asUser(user, async (ctx) =>
      addTransaction(ctx, {
        amount: LKR(150_000),
        direction: 'out',
        description: 'concert ticket',
        personId: ama,
      }),
    );
    expect(lent.kind).toBe('settlement');
    await expect(balanceOf(user, ama)).resolves.toMatchObject({ balance: 150_000 });
    await asUser(user, async (ctx) =>
      addTransaction(ctx, {
        amount: LKR(150_000),
        direction: 'in',
        description: 'Money in',
        accountId: bank,
        personId: ama,
      }),
    );
    await expect(balanceOf(user, ama)).resolves.toMatchObject({ balance: 0 });
    await expect(balanceOf(user, bank)).resolves.toMatchObject({ balance: 150_000 });
  });

  it('splits "each pay half" exactly, the owner’s share taking the odd cent', async () => {
    const user = await setup('fields-split');
    const ama = await createPlace(user, 'person', 'Ama');
    const groceries = await asUser(user, async (ctx) => placeId(ctx, 'Groceries'));
    const detail = await asUser(user, async (ctx) =>
      addTransaction(ctx, {
        amount: LKR(85_001),
        direction: 'out',
        description: 'market',
        split: { categoryId: groceries, myWeight: 1, shares: [{ personId: ama, weight: 1 }] },
      }),
    );
    const lines = await linesOf(user, detail.id);
    expect(lines.toSorted(([a], [b]) => a.localeCompare(b))).toStrictEqual([
      ['Ama', 42_500],
      ['Cash', -85_001],
      ['Groceries', 42_501],
    ]);
  });

  it('records a settlement on the day given, with its note trimmed', async () => {
    const user = await setup('fields-settle');
    const bank = await createBank(user, { name: 'Test bank' });
    const ama = await createPlace(user, 'person', 'Ama');
    const settled = await settleOn(user, {
      personId: ama,
      amount: LKR(200_000),
      direction: 'i_paid_them',
      accountId: bank,
      date: '2026-12-03',
      note: '  for the trip  ',
    });
    expect(settled).toMatchObject({ purchaseDate: '2026-12-03', kind: 'settlement' });
    await expect(asUser(user, async (ctx) => getTransaction(ctx, settled.id))).resolves.toMatchObject({
      note: 'for the trip',
    });
    await expect(balanceOf(user, ama)).resolves.toMatchObject({ balance: 200_000 });
  });

  it('refuses a settlement dated after today in the owner’s zone, recording nothing', async () => {
    const user = await setup('fields-settle-future');
    const bank = await createBank(user, { name: 'Test bank' });
    const ama = await createPlace(user, 'person', 'Ama');
    await expect(
      settleOn(user, {
        personId: ama,
        amount: LKR(1000),
        direction: 'they_paid_me',
        accountId: bank,
        date: '2026-12-04',
      }),
    ).rejects.toMatchObject({ code: 'invalid_input' });
    await expect(balanceOf(user, ama)).resolves.toMatchObject({ balance: 0 });
  });

  it('refuses a settlement through a place in another currency or an investment', async () => {
    const user = await setup('fields-settle-places');
    const usd = await createBank(user, { name: 'Dollar account', currency: 'USD' });
    const ama = await createPlace(user, 'person', 'Ama');
    const fund = await asUser(user, async (ctx) => {
      const rows = await ctx.tx<{ id: string }[]>`
        insert into nett.accounts (kind, name, currency) values ('investment', 'Money market', 'LKR') returning id`;
      return one(rows, 'investment').id;
    });
    await Promise.all(
      [usd, fund].map(async (accountId) =>
        expect(
          settleOn(user, { personId: ama, amount: LKR(1000), direction: 'they_paid_me', accountId }),
        ).rejects.toMatchObject({ code: 'invalid_input' }),
      ),
    );
    await expect(balanceOf(user, ama)).resolves.toMatchObject({ balance: 0 });
  });
});
