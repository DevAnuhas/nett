/**
 * balanceKnown (UX review B1): a money place states a balance only when something anchors it (a
 * statement checkpoint, an opening line, or a typed starting balance). Without one, its "balance"
 * is the sum of SMS lines from zero, which Safe to spend must not count as cash.
 */
import { afterAll, describe, expect, it } from 'vitest';
import { createAccount, getBalances, listAccounts } from '../../../src/accounts.ts';
import type { AccountSummary } from '../../../src/contracts.ts';
import type { Ctx } from '../../../src/db.ts';
import { getSafeToSpend } from '../../../src/planning.ts';
import { asUser, createTestUser, deleteTestUsers } from '../helpers.ts';
import type { TestUser } from '../helpers.ts';
import { placeByName, postTxn, reconcileUpTo, spend } from './fixtures.ts';

const at = { now: new Date('2026-12-02T06:00:00Z') }; // 11:30 in Colombo

function named(list: readonly AccountSummary[], name: string): AccountSummary {
  const found = list.find((a) => a.name === name);
  if (!found) throw new Error(`${name} not listed`);
  return found;
}

/** An SMS-style purchase: estimated and pending on the place. */
async function smsPurchase(ctx: Ctx, from: string, amount: number, date = '2026-11-20'): Promise<void> {
  await spend(ctx, { from, category: await placeByName(ctx, 'Groceries'), amount, date });
}

/** An SMS-style credit from an unidentified payer. */
async function smsCredit(ctx: Ctx, to: string, amount: number, date = '2026-11-21'): Promise<void> {
  const other = await placeByName(ctx, 'Other income');
  await postTxn(ctx, {
    kind: 'income',
    date,
    lines: [
      [to, amount],
      [other, -amount],
    ],
  });
}

describe('balanceKnown on money places', () => {
  const users: TestUser[] = [];
  afterAll(async () => deleteTestUsers(...users));

  async function workspace<T>(label: string, fn: (ctx: Ctx) => Promise<T>): Promise<T> {
    const user = await createTestUser(label);
    users.push(user);
    return asUser(user, fn, at);
  }

  it('is false for a bank account with only SMS lines, whose balance is the movement from zero', async () => {
    const summary = await workspace('bk-sms-only', async (ctx) => {
      const bank = await createAccount(ctx, { kind: 'bank', name: 'Sample savings', currency: 'LKR' });
      await smsPurchase(ctx, bank.id, 5_297_749);
      return named(await getBalances(ctx), 'Sample savings');
    });
    expect(summary.verification?.balanceKnown).toBe(false);
    expect(summary.balances).toStrictEqual([{ minor: -5_297_749, currency: 'LKR' }]);
    expect(summary.verification?.estimatedSince).toBe('2026-11-20');
  });

  it('is false for a brand-new account with nothing on it', async () => {
    const summary = await workspace('bk-new', async (ctx) => {
      await createAccount(ctx, { kind: 'bank', name: 'Sample current', currency: 'LKR' });
      return named(await getBalances(ctx), 'Sample current');
    });
    expect(summary.verification).toMatchObject({ balanceKnown: false, estimatedSince: null });
  });

  it('is true once a starting balance is typed, and false again if it is voided', async () => {
    const [typed, voided] = await workspace('bk-starting', async (ctx) => {
      await createAccount(ctx, {
        kind: 'bank',
        name: 'Sample current',
        currency: 'LKR',
        startingBalanceMinor: 1_850_000,
      });
      const before = named(await getBalances(ctx), 'Sample current');
      await ctx.tx`
        update nett.transactions set state = 'void', void_reason = 'test'
        where kind = 'opening_balance'`;
      return [before, named(await getBalances(ctx), 'Sample current')];
    });
    expect(typed.verification?.balanceKnown).toBe(true);
    expect(voided.verification?.balanceKnown).toBe(false);
  });

  it('is true once a statement has reconciled the account (a checkpoint)', async () => {
    const summary = await workspace('bk-checkpoint', async (ctx) => {
      const bank = await createAccount(ctx, { kind: 'bank', name: 'Sample current', currency: 'LKR' });
      await smsCredit(ctx, bank.id, 10_000_000, '2026-11-01');
      await reconcileUpTo(ctx, bank.id, '2026-11-30');
      return named(await getBalances(ctx), 'Sample current');
    });
    expect(summary.verification).toMatchObject({ balanceKnown: true, verifiedAsOf: '2026-11-30' });
  });

  it('is true when a line carries the opening clear state (a first import folded it in)', async () => {
    const summary = await workspace('bk-opening-line', async (ctx) => {
      const bank = await createAccount(ctx, { kind: 'bank', name: 'Sample current', currency: 'LKR' });
      await smsPurchase(ctx, bank.id, 250_000, '2026-10-30');
      await ctx.tx`
        update nett.ledger_lines set clear_state = 'opening', cleared_on = '2026-10-31'
        where account_id = ${bank.id}`;
      return named(await getBalances(ctx), 'Sample current');
    });
    expect(summary.verification?.balanceKnown).toBe(true);
  });

  it('is false for a credit card known only from SMS', async () => {
    const summary = await workspace('bk-card', async (ctx) => {
      const card = await createAccount(ctx, { kind: 'credit_card', name: 'Sample card', currency: 'LKR' });
      await smsPurchase(ctx, card.id, 1_240_000);
      return named(await getBalances(ctx), 'Sample card');
    });
    expect(summary.verification?.balanceKnown).toBe(false);
  });

  it('comes through listAccounts too, and leaves non-statement places without verification', async () => {
    const list = await workspace('bk-list', async (ctx) => {
      await createAccount(ctx, { kind: 'bank', name: 'Sample current', currency: 'LKR' });
      return listAccounts(ctx, { kinds: ['bank', 'cash'] });
    });
    expect(named(list, 'Sample current').verification?.balanceKnown).toBe(false);
    expect(list.find((a) => a.kind === 'cash')?.verification).toBeNull();
  });
});

describe('safe to spend counts only known balances', () => {
  const users: TestUser[] = [];
  afterAll(async () => deleteTestUsers(...users));

  it('leaves out a bank account with no anchor, keeps a known one, and still subtracts card debt', async () => {
    const user = await createTestUser('bk-safe');
    users.push(user);
    const safe = await asUser(
      user,
      async (ctx) => {
        await createAccount(ctx, {
          kind: 'bank',
          name: 'Known current',
          currency: 'LKR',
          startingBalanceMinor: 6_000_000,
        });
        const unknown = await createAccount(ctx, { kind: 'bank', name: 'Unknown savings', currency: 'LKR' });
        await smsCredit(ctx, unknown.id, 20_854_976);
        const card = await createAccount(ctx, { kind: 'credit_card', name: 'Sample card', currency: 'LKR' });
        await smsPurchase(ctx, card.id, 1_000_000);
        return getSafeToSpend(ctx);
      },
      at,
    );
    expect(safe.spendableBalance).toStrictEqual({ minor: 5_000_000, currency: 'LKR' });
  });

  it('has nothing spendable when no account is anchored, however much SMS moved', async () => {
    const user = await createTestUser('bk-safe-none');
    users.push(user);
    const safe = await asUser(
      user,
      async (ctx) => {
        const bank = await createAccount(ctx, { kind: 'bank', name: 'Sample current', currency: 'LKR' });
        await smsCredit(ctx, bank.id, 9_000_000);
        return getSafeToSpend(ctx);
      },
      at,
    );
    expect(safe.spendableBalance).toStrictEqual({ minor: 0, currency: 'LKR' });
    expect(safe.today).toStrictEqual({ minor: 0, currency: 'LKR' });
  });
});
