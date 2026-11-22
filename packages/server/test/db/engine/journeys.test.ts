/**
 * Acceptance journeys at use-case level with the synthetic test bank (the real ComBank/Sampath
 * scenario files run in scenarios.test.ts once the parsers land). Each test owns its user.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { importStatement } from '../../../src/imports.ts';
import { getTransaction, listTransactions } from '../../../src/transactions.ts';
import { swapParsersForTests } from '../../../src/engine/parsers.ts';
import { asUser, createTestUser, deleteTestUsers } from '../helpers.ts';
import type { TestUser } from '../helpers.ts';
import { balanceOf, createBank, NOW, questionsOf, roleId } from './helpers.ts';
import { statementFile, testBank } from './testbank.ts';
import type { FileRow } from './testbank.ts';

const SAVINGS = '8000000001';
const CURRENT = '100000000001';

const SAVINGS_NOV: FileRow[] = [
  { date: '2026-11-03', desc: 'PURCHASE SAMPLE FOOD APP', amount: -100_000 },
  { date: '2026-11-04', desc: `TRANSFER ${CURRENT}`, amount: -5_000_000 },
  { date: '2026-11-04', desc: `FEE ${CURRENT}`, amount: -2500 },
  { date: '2026-11-30', desc: 'INTEREST', amount: 12_345 },
];
const CURRENT_NOV: FileRow[] = [
  { date: '2026-11-05', desc: 'TRANSFER FROM SAVINGS', amount: 5_000_000 },
  { date: '2026-11-26', desc: 'ATM SAMPLE BRANCH', amount: -503_000 },
  { date: '2026-11-30', desc: 'CHARGE SERVICE', amount: -5000 },
];

async function importFile(user: TestUser, account: string, opening: number, rows: FileRow[]) {
  const bytes = statementFile({ account, opening, period: ['2026-11-01', '2026-11-30'], rows });
  return asUser(
    user,
    async (ctx) =>
      importStatement(ctx, { fileName: `${account}.txt`, bytes, mimeType: 'text/plain', via: 'test' }),
    { now: NOW },
  );
}

/** Balances of both banks, In transit, Unidentified and Bank fees, plus the transfers. */
async function settled(user: TestUser, ids: { savings: string; current: string }) {
  const roles = await asUser(user, async (ctx) =>
    Promise.all([roleId(ctx, 'in_transit'), roleId(ctx, 'unidentified'), roleId(ctx, 'bank_fees')]),
  );
  const balances = await Promise.all(
    [ids.savings, ids.current, ...roles].map(async (id) => balanceOf(user, id)),
  );
  const transfers = await asUser(user, async (ctx) => listTransactions(ctx, { kind: ['transfer'] }));
  return { balances, transfers: transfers.items };
}

describe('journeys', () => {
  const users: TestUser[] = [];
  let restore: () => void;
  beforeAll(() => {
    restore = swapParsersForTests([testBank]);
  });
  afterAll(async () => {
    restore();
    await deleteTestUsers(...users);
  });

  async function twoBanks(label: string) {
    const user = await createTestUser(label);
    users.push(user);
    const savings = await createBank(user, {
      name: 'Savings',
      aliases: [{ kind: 'account_number', value: SAVINGS }],
    });
    const current = await createBank(user, {
      name: 'Current',
      aliases: [{ kind: 'account_number', value: CURRENT }],
    });
    return { user, savings, current };
  }

  it('reconciles two banks to the cent with one paired transfer and every fee on Bank fees (J1, savings first)', async () => {
    const { user, savings, current } = await twoBanks('j1-a');
    const a = await importFile(user, SAVINGS, 10_000_000, SAVINGS_NOV);
    const b = await importFile(user, CURRENT, 200_000, CURRENT_NOV);
    expect([a.status, a.verifiedAsOf, b.status, b.verifiedAsOf]).toStrictEqual([
      'reconciled',
      '2026-11-30',
      'reconciled',
      '2026-11-30',
    ]);
    const { balances, transfers } = await settled(user, { savings, current });
    expect(balances.map((x) => x.balance)).toStrictEqual([4_909_845, 4_692_000, 0, 0, 10_500]);
    expect(balances.slice(0, 2).map((x) => x.cleared)).toStrictEqual([4_909_845, 4_692_000]);
    expect(transfers).toMatchObject([
      { state: 'confirmed', amount: { minor: -5_000_000 }, counterpartLabel: 'To Current' },
    ]);
  });

  it('pairs the transfer the other way round too, resolving the question the first import raised (J1, current first)', async () => {
    const { user, savings, current } = await twoBanks('j1-b');
    await importFile(user, CURRENT, 200_000, CURRENT_NOV);
    const before = await questionsOf(user);
    expect(before.map((q) => q.kind)).toStrictEqual(['transfer_or_spend']);
    await importFile(user, SAVINGS, 10_000_000, SAVINGS_NOV);
    const { balances, transfers } = await settled(user, { savings, current });
    expect(balances.map((x) => x.balance)).toStrictEqual([4_909_845, 4_692_000, 0, 0, 10_500]);
    expect(transfers).toHaveLength(1);
    await expect(questionsOf(user, 'auto_resolved')).resolves.toHaveLength(1);
  });

  it('links the transfer fee to its transfer and splits the folded ATM fee (J1 detail)', async () => {
    const { user } = await twoBanks('j1-c');
    await importFile(user, SAVINGS, 10_000_000, SAVINGS_NOV);
    const b = await importFile(user, CURRENT, 200_000, CURRENT_NOV);
    expect(b.summary).toMatchObject({ transfersPaired: 1, feesSplit: 1, feeLines: 1 });
    const fees = await asUser(user, async (ctx) => listTransactions(ctx, { kind: ['fee'], search: CURRENT }));
    const fee = await asUser(user, async (ctx) => getTransaction(ctx, fees.items[0]!.id));
    expect(fee.links).toMatchObject([{ kind: 'fee_of', direction: 'to' }]);
  });

  it('links a reversal to its wallet purchase and nets the category to zero', async () => {
    const { user, current } = await twoBanks('refund');
    const result = await importFile(user, CURRENT, 100_000, [
      { date: '2026-11-12', desc: 'PAYPAL *SAMPLE SHOP', amount: -30_000 },
      { date: '2026-11-12', desc: 'REV SAMPLE SHOP', amount: 30_000 },
    ]);
    expect(result.summary).toMatchObject({ refundsLinked: 1, created: 2 });
    const uncategorised = await asUser(user, async (ctx) => roleId(ctx, 'uncategorised'));
    await expect(balanceOf(user, uncategorised)).resolves.toMatchObject({ balance: 0 });
    await expect(balanceOf(user, current)).resolves.toStrictEqual({ balance: 100_000, cleared: 100_000 });
  });
});
