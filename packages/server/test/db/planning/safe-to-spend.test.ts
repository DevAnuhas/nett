/**
 * Safe to spend under the owner's rule (D-129, §5.8) against Postgres: the bills still to pay
 * before the next payday, the spending-money switch and its savings default, and the figure end to
 * end. Every scenario has its own synthetic user.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { addMonths } from '@nett/core/planning/dates.ts';
import { createAccount, listAccounts, updateAccount } from '../../../src/accounts.ts';
import { one } from '../../../src/db.ts';
import type { Ctx } from '../../../src/db.ts';
import { setPlanningHooks } from '../../../src/planning/hooks.ts';
import type { PlanningHooks } from '../../../src/planning/hooks.ts';
import { getSafeToSpend, onTransactionsPosted, setPlan } from '../../../src/planning.ts';
import { decideRecurringCharge, listRecurringCharges } from '../../../src/recurring.ts';
import { asUser, createTestUser, deleteTestUsers } from '../helpers.ts';
import type { TestUser } from '../helpers.ts';
import type { SafeToSpend } from '../../../src/contracts.ts';
import { placeByName, postTxn, recordingHooks, spend } from './fixtures.ts';

/** 09:30 in Colombo on the given day. */
const at = (day: string) => ({ now: new Date(`${day}T04:00:00Z`) });
const LKR = (minor: number) => ({ minor, currency: 'LKR' });

const HOSTING = 129_900;
const NO_PAYDAY =
  'No payday seen yet: once your pay lands, Nett shares it, less bills and savings, over the days to the next payday.';

interface Ws {
  user: TestUser;
  bank: string;
  salary: string;
  subscriptions: string;
  eatingOut: string;
}

/** A user with a current account (salary on the 25th, so a cycle 25 Nov - 24 Dec) and a known balance. */
async function workspace(users: TestUser[], label: string, opening = 50_000_000): Promise<Ws> {
  const user = await createTestUser(label);
  users.push(user);
  return asUser(user, async (ctx) => {
    const bank = await createAccount(ctx, {
      kind: 'bank',
      name: 'Sample current',
      currency: 'LKR',
      startingBalanceMinor: opening,
    });
    await setPlan(ctx, { section: 'income', name: 'Sample salary', isSalary: true, expectedDay: 25 });
    return {
      user,
      bank: bank.id,
      salary: await placeByName(ctx, 'Sample salary'),
      subscriptions: await placeByName(ctx, 'Subscriptions'),
      eatingOut: await placeByName(ctx, 'Eating out'),
    };
  });
}

async function payday(ctx: Ctx, ws: Ws, date = '2026-11-25', amount = 25_000_000): Promise<void> {
  const id = await postTxn(ctx, {
    kind: 'income',
    date,
    lines: [
      [ws.bank, amount],
      [ws.salary, -amount],
    ],
  });
  await onTransactionsPosted(ctx, [id]);
}

/**
 * Four monthly SAMPLE HOSTING charges on the bank's statement, the last on `last`, so detection
 * expects the next one a month later; then the series is confirmed, as Plan's Confirm does.
 */
async function confirmedMonthlyCharge(ctx: Ctx, ws: Ws, last: string): Promise<void> {
  const original = one(
    await ctx.tx<{ id: string }[]>`
      insert into nett.originals (kind, fingerprint, storage_path, received_at, via)
      values ('statement', ${crypto.randomUUID()}, ${`${ctx.userId}/sample.csv`}, ${ctx.now}, 'test') returning id`,
  ).id;
  const importId = one(
    await ctx.tx<{ id: string }[]>`
      insert into nett.statement_imports (original_id, account_id, bank_code, format, status)
      values (${original}, ${ws.bank}, 'combank', 'combank-csv-v1', 'reconciled') returning id`,
  ).id;
  const dates = [-3, -2, -1, 0].map((months) => addMonths(last, months));
  for (const [seq, date] of dates.entries()) {
    const row = one(
      // oxlint-disable-next-line no-await-in-loop -- each charge has its own statement row
      await ctx.tx<{ id: string }[]>`
        insert into nett.statement_rows (import_id, account_id, seq, txn_date, description, amount_minor, fingerprint, outcome)
        values (${importId}, ${ws.bank}, ${seq}, ${date}, 'SAMPLE HOSTING', ${-HOSTING}, ${crypto.randomUUID()}, 'created')
        returning id`,
    ).id;
    const txn = one(
      // oxlint-disable-next-line no-await-in-loop -- the purchase this statement row clears
      await ctx.tx<{ id: string }[]>`
        insert into nett.transactions (kind, state, source, purchase_date, posted_date, description, merchant)
        values ('purchase', 'confirmed', 'statement', ${date}, ${date}, 'SAMPLE HOSTING', 'SAMPLE HOSTING')
        returning id`,
    ).id;
    // oxlint-disable-next-line no-await-in-loop -- both lines of the purchase above
    await ctx.tx`
      insert into nett.ledger_lines (transaction_id, account_id, amount_minor, currency, clear_state, cleared_on, statement_row_id)
      values (${txn}, ${ws.bank}, ${-HOSTING}, 'LKR', 'cleared', ${date}, ${row}),
             (${txn}, ${ws.subscriptions}, ${HOSTING}, 'LKR', null, null, null)`;
  }
  const charges = await listRecurringCharges(ctx);
  const pattern = one(charges.suggestions, 'SAMPLE HOSTING suggestion');
  await decideRecurringCharge(ctx, {
    seriesId: pattern.seriesId,
    evidenceVersion: pattern.evidenceVersion,
    decision: 'confirmed',
  });
}

/** A user whose SAMPLE HOSTING series last charged on `last`, paid on 25 Nov, read on 2 Dec. */
async function billsOn(
  users: TestUser[],
  last: string,
  extra?: (ctx: Ctx, ws: Ws) => Promise<void>,
): Promise<SafeToSpend> {
  const ws = await workspace(users, `sts-bill-${last}`);
  return asUser(
    ws.user,
    async (ctx) => {
      await confirmedMonthlyCharge(ctx, ws, last);
      await payday(ctx, ws);
      await extra?.(ctx, ws);
      return getSafeToSpend(ctx);
    },
    at('2026-12-02'),
  );
}

/** Pay lands; 200,000.00 of it moves to savings outside the plan, leaving 60,000.00 to spend. */
async function short(users: TestUser[], label: string, spentToday: number): Promise<SafeToSpend> {
  const ws = await workspace(users, label, 1_000_000);
  return asUser(
    ws.user,
    async (ctx) => {
      const savings = await createAccount(ctx, {
        kind: 'bank',
        name: 'Sample savings',
        currency: 'LKR',
        isSpendable: false,
      });
      await payday(ctx, ws);
      await postTxn(ctx, {
        kind: 'transfer',
        date: '2026-11-26',
        lines: [
          [ws.bank, -20_000_000],
          [savings.id, 20_000_000],
        ],
      });
      if (spentToday > 0) {
        await spend(ctx, {
          from: ws.bank,
          category: ws.eatingOut,
          amount: spentToday,
          date: '2026-12-02',
        });
      }
      return getSafeToSpend(ctx);
    },
    at('2026-12-02'),
  );
}

describe('safe to spend (D-129)', () => {
  const users: TestUser[] = [];
  let previousHooks: PlanningHooks;

  beforeAll(() => {
    previousHooks = setPlanningHooks(recordingHooks().hooks);
  });

  afterAll(async () => {
    setPlanningHooks(previousHooks);
    await deleteTestUsers(...users);
  });

  describe('before a payday', () => {
    it('has no number, whatever the accounts hold; savings and cards still shape the balance shown', async () => {
      const ws = await workspace(users, 'sts-no-payday', 3_000_000);
      const safe = await asUser(
        ws.user,
        async (ctx) => {
          const card = await createAccount(ctx, {
            kind: 'credit_card',
            name: 'Sample card',
            currency: 'LKR',
            startingBalanceMinor: -200_000,
          });
          await createAccount(ctx, {
            kind: 'bank',
            name: 'Sample savings',
            currency: 'LKR',
            isSpendable: false,
            startingBalanceMinor: 9_000_000,
          });
          expect(card.isSpendable).toBe(false);
          return getSafeToSpend(ctx);
        },
        at('2026-12-02'),
      );
      expect(safe).toStrictEqual({
        today: LKR(0),
        overBy: null,
        cycle: null,
        provisional: true,
        spendableBalance: LKR(2_800_000),
        explanation: NO_PAYDAY,
        state: 'no_payday',
        upcomingBills: LKR(0),
      });
    });

    it('never asks someone with an account to add one, even when Nett knows it only from SMS', async () => {
      const user = await createTestUser('sts-sms-only');
      users.push(user);
      const safe = await asUser(
        user,
        async (ctx) => {
          const bank = await createAccount(ctx, { kind: 'bank', name: 'Sample current', currency: 'LKR' });
          await spend(ctx, {
            from: bank.id,
            category: await placeByName(ctx, 'Groceries'),
            amount: 250_000,
            date: '2026-12-01',
          });
          return getSafeToSpend(ctx);
        },
        at('2026-12-02'),
      );
      expect([safe.state, safe.today, safe.explanation]).toStrictEqual(['no_payday', LKR(0), NO_PAYDAY]);
    });

    it('asks for the account the pay lands in only when there is none', async () => {
      const user = await createTestUser('sts-no-accounts');
      users.push(user);
      const safe = await asUser(user, getSafeToSpend, at('2026-12-02'));
      expect([safe.state, safe.today, safe.explanation]).toStrictEqual([
        'no_payday',
        LKR(0),
        'Add the account your pay lands in: once Nett sees a payday, it shares that pay, less bills and savings, over the days to the next one.',
      ]);
    });
  });

  describe('upcoming bills', () => {
    it('counts nothing when no recurring charge is confirmed', async () => {
      const ws = await workspace(users, 'sts-bill-none');
      const safe = await asUser(
        ws.user,
        async (ctx) => {
          await payday(ctx, ws);
          return getSafeToSpend(ctx);
        },
        at('2026-12-02'),
      );
      expect([safe.upcomingBills, safe.today, safe.state]).toStrictEqual([LKR(0), LKR(1_086_900), 'normal']);
    });

    it('takes a confirmed charge due before the next payday off the pay', async () => {
      // next estimate 10 Dec: (25,000,000 − 129,900) / 23 = 1,081,308.6..., cut to whole rupees
      const safe = await billsOn(users, '2026-11-10');
      expect([safe.upcomingBills, safe.today]).toStrictEqual([LKR(HOSTING), LKR(1_081_300)]);
      expect(safe.explanation).toBe(
        'Rs 10,813 a day until 24 Dec: Rs 248,701.00 left after savings, set-asides and Rs 1,299.00 of bills, over 23 days.',
      );
    });

    it('leaves a charge due on payday itself to the new pay', async () => {
      const onPayday = await billsOn(users, '2026-11-25');
      expect(onPayday.upcomingBills).toStrictEqual(LKR(0));
    });

    it('leaves out a charge estimated after the next payday', async () => {
      const afterPayday = await billsOn(users, '2026-11-30');
      expect(afterPayday.upcomingBills).toStrictEqual(LKR(0));
    });

    it('does not count a bill already paid this cycle: it is in spending once', async () => {
      // next estimate 3 Dec; the same charge arrived by SMS today, before its statement
      const unpaid = await billsOn(users, '2026-11-03');
      const paid = await billsOn(users, '2026-11-03', async (ctx, ws) => {
        await spend(ctx, {
          from: ws.bank,
          category: ws.subscriptions,
          amount: HOSTING,
          date: '2026-12-02',
          merchant: 'SAMPLE HOSTING',
        });
      });
      expect([unpaid.upcomingBills, paid.upcomingBills]).toStrictEqual([LKR(HOSTING), LKR(0)]);
      expect(paid.cycle?.spentToday).toStrictEqual(LKR(HOSTING));
      expect(paid.today).toStrictEqual(LKR(1_086_900 - HOSTING));
    });
  });

  describe('spending money', () => {
    it('starts on for a new bank account and off for a card', async () => {
      const ws = await workspace(users, 'sts-default');
      const kinds = await asUser(ws.user, async (ctx) => {
        await createAccount(ctx, { kind: 'credit_card', name: 'Sample card', currency: 'LKR' });
        const listed = await listAccounts(ctx, { kinds: ['bank', 'credit_card'] });
        return listed.map((a) => `${a.kind}:${String(a.isSpendable)}`);
      });
      expect(kinds.toSorted((a, b) => a.localeCompare(b))).toStrictEqual(['bank:true', 'credit_card:false']);
    });

    it('switches off the account the plan saves into, so its money stops counting', async () => {
      const ws = await workspace(users, 'sts-destination');
      const before = await asUser(ws.user, async (ctx) => {
        const savings = await createAccount(ctx, {
          kind: 'bank',
          name: 'Sample savings',
          currency: 'LKR',
          startingBalanceMinor: 9_000_000,
        });
        const first = await getSafeToSpend(ctx);
        const counted = first.spendableBalance;
        await setPlan(ctx, {
          section: 'savings',
          mode: 'fixed',
          value: 1_000_000,
          fromAccountId: ws.bank,
          toAccountId: savings.id,
        });
        const after = await getSafeToSpend(ctx);
        const listed = await listAccounts(ctx, { kinds: ['bank'] });
        return { counted, after: after.spendableBalance, savings: listed.find((a) => a.id === savings.id) };
      });
      expect([before.counted, before.after, before.savings?.isSpendable]).toStrictEqual([
        LKR(59_000_000),
        LKR(50_000_000),
        false,
      ]);
    });

    it('leaves a destination the person switched on themselves', async () => {
      const ws = await workspace(users, 'sts-chosen');
      const spendable = await asUser(ws.user, async (ctx) => {
        const savings = await createAccount(ctx, { kind: 'bank', name: 'Sample savings', currency: 'LKR' });
        const plan = { section: 'savings', mode: 'fixed', value: 1_000_000, fromAccountId: ws.bank } as const;
        await setPlan(ctx, { ...plan, toAccountId: savings.id });
        const off = await listAccounts(ctx, { kinds: ['bank'] });
        await updateAccount(ctx, savings.id, { isSpendable: true });
        await setPlan(ctx, { ...plan, toAccountId: savings.id, value: 2_000_000 });
        const on = await listAccounts(ctx, { kinds: ['bank'] });
        return [off, on].map((list) => list.find((a) => a.id === savings.id)?.isSpendable);
      });
      expect(spendable).toStrictEqual([false, true]);
    });

    it('leaves the account alone when savings are off', async () => {
      const ws = await workspace(users, 'sts-savings-off');
      const spendable = await asUser(ws.user, async (ctx) => {
        const savings = await createAccount(ctx, { kind: 'bank', name: 'Sample savings', currency: 'LKR' });
        await setPlan(ctx, { section: 'savings', mode: 'none', value: 0, toAccountId: savings.id });
        const listed = await listAccounts(ctx, { kinds: ['bank'] });
        return listed.find((a) => a.id === savings.id)?.isSpendable;
      });
      expect(spendable).toBe(true);
    });
  });

  describe('the figure', () => {
    it('is held to the spending accounts when they hold less than the pay leaves', async () => {
      const safe = await short(users, 'sts-limited', 0);
      expect([safe.state, safe.today, safe.spendableBalance]).toStrictEqual([
        'limited_by_balance',
        LKR(260_800),
        LKR(6_000_000),
      ]);
      expect(safe.explanation).toBe(
        'Rs 2,608 a day until 24 Dec: your spending accounts hold Rs 60,000.00 after bills, less than this pay leaves, over 23 days.',
      );
    });

    it('takes today’s spending off today’s share once, not off the accounts as well', async () => {
      const safe = await short(users, 'sts-today-once', 300_000);
      expect([safe.state, safe.today, safe.overBy, safe.spendableBalance]).toStrictEqual([
        'over_today',
        LKR(0),
        LKR(300_000 - 260_800),
        LKR(5_700_000),
      ]);
    });

    it('uses the pay alone while no spending account has a known balance', async () => {
      const user = await createTestUser('sts-unknown');
      users.push(user);
      const safe = await asUser(
        user,
        async (ctx) => {
          const bank = await createAccount(ctx, { kind: 'bank', name: 'Sample current', currency: 'LKR' });
          await setPlan(ctx, { section: 'income', name: 'Sample salary', isSalary: true, expectedDay: 25 });
          const salary = await placeByName(ctx, 'Sample salary');
          const id = await postTxn(ctx, {
            kind: 'income',
            date: '2026-11-25',
            lines: [
              [bank.id, 25_000_000],
              [salary, -25_000_000],
            ],
          });
          await onTransactionsPosted(ctx, [id]);
          return getSafeToSpend(ctx);
        },
        at('2026-12-02'),
      );
      expect([safe.state, safe.today, safe.spendableBalance]).toStrictEqual([
        'normal',
        LKR(1_086_900),
        LKR(0),
      ]);
    });
  });
});
