/** planning.ts read models and plan sections against Postgres (§5.7, §5.8). */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createAccount, getBalances, getPeopleBalances, listAccounts } from '../../../src/accounts.ts';
import type { Ctx } from '../../../src/db.ts';
import { getGoals, getHoldings } from '../../../src/goals.ts';
import { setPlanningHooks } from '../../../src/planning/hooks.ts';
import type { PlanningHooks } from '../../../src/planning/hooks.ts';
import {
  getPlan,
  getSafeToSpend,
  getSpending,
  onTransactionsPosted,
  setPlan,
} from '../../../src/planning.ts';
import { asUser, createTestUser, deleteTestUsers } from '../helpers.ts';
import type { TestUser } from '../helpers.ts';
import { placeByName, placeByRole, postTxn, recordingHooks, spend, unchecked } from './fixtures.ts';
import type { Recorder } from './fixtures.ts';

/** 09:30 in Colombo on the given day. */
const at = (day: string) => ({ now: new Date(`${day}T04:00:00Z`) });

interface Ws {
  user: TestUser;
  bank: string;
  salary: string;
  groceries: string;
  eatingOut: string;
  household: string;
}

async function newWorkspace(users: TestUser[], label: string): Promise<Ws> {
  const user = await createTestUser(label);
  users.push(user);
  return asUser(user, async (ctx) => {
    const bank = await createAccount(ctx, { kind: 'bank', name: 'Sample current', currency: 'LKR' });
    await setPlan(ctx, { section: 'income', name: 'Sample salary', isSalary: true, expectedDay: 25 });
    return {
      user,
      bank: bank.id,
      salary: await placeByName(ctx, 'Sample salary'),
      groceries: await placeByName(ctx, 'Groceries'),
      eatingOut: await placeByName(ctx, 'Eating out'),
      household: await placeByName(ctx, 'Household'),
    };
  });
}

async function payday(ctx: Ctx, ws: Ws, date: string, amount = 25_000_000): Promise<void> {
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

async function opening(ctx: Ctx, place: string, amount: number, currency = 'LKR'): Promise<void> {
  const equity = await placeByRole(ctx, 'opening_balances');
  await postTxn(ctx, {
    kind: 'opening_balance',
    date: '2026-10-01',
    currency,
    lines: [
      [place, amount],
      [equity, -amount],
    ],
  });
}

async function projectId(ctx: Ctx, name: string): Promise<string> {
  const rows = await ctx.tx<{ id: string }[]>`select id from nett.projects where name = ${name}`;
  const [row] = rows;
  if (!row) throw new Error(`no project ${name}`);
  return row.id;
}

/**
 * Cycle from 25 Nov with: groceries 2,000 + 1,000; café 850 and a 100 refund; a project purchase
 * of 5,000 (Household); a 25 fee; a void purchase; a transfer; one purchase before the cycle; one in USD.
 */
async function spendingWorkspace(
  users: TestUser[],
  label: string,
): Promise<Ws & { kitchen: string; fees: string }> {
  const ws = await newWorkspace(users, label);
  const made = await asUser(
    ws.user,
    async (ctx) => {
      await setPlan(ctx, { section: 'project', project: { name: 'Kitchen', budgetMinor: 5_000_000 } });
      const project = await projectId(ctx, 'Kitchen');
      const fees = await placeByRole(ctx, 'bank_fees');
      const savings = await createAccount(ctx, {
        kind: 'bank',
        name: 'Sample savings',
        currency: 'LKR',
        isSpendable: false,
      });
      const usdCard = await createAccount(ctx, { kind: 'credit_card', name: 'USD card', currency: 'USD' });
      await payday(ctx, ws, '2026-11-25');
      await spend(ctx, {
        from: ws.bank,
        category: ws.groceries,
        amount: 500_000,
        date: '2026-11-20',
        merchant: 'SAMPLE MART',
      });
      await spend(ctx, {
        from: ws.bank,
        category: ws.groceries,
        amount: 200_000,
        date: '2026-11-26',
        merchant: 'SAMPLE MART',
      });
      await spend(ctx, {
        from: ws.bank,
        category: ws.groceries,
        amount: 100_000,
        date: '2026-11-26',
        merchant: 'SAMPLE GREENS',
      });
      await spend(ctx, {
        from: ws.bank,
        category: ws.eatingOut,
        amount: 85_000,
        date: '2026-11-27',
        merchant: 'SAMPLE CAFE',
      });
      await spend(ctx, {
        from: ws.bank,
        category: ws.eatingOut,
        amount: -10_000,
        date: '2026-11-28',
        merchant: 'SAMPLE CAFE',
        kind: 'refund',
      });
      await spend(ctx, {
        from: ws.bank,
        category: ws.household,
        amount: 500_000,
        date: '2026-11-29',
        merchant: 'SAMPLE HARDWARE',
        projectId: project,
      });
      await spend(ctx, { from: ws.bank, category: fees, amount: 2500, date: '2026-11-30', kind: 'fee' });
      await spend(ctx, {
        from: ws.bank,
        category: ws.groceries,
        amount: 99_000,
        date: '2026-11-30',
        state: 'void',
      });
      await postTxn(ctx, {
        kind: 'transfer',
        date: '2026-11-30',
        lines: [
          [ws.bank, -1_000_000],
          [savings.id, 1_000_000],
        ],
      });
      await spend(ctx, {
        from: usdCard.id,
        category: ws.groceries,
        amount: 350,
        date: '2026-11-30',
        currency: 'USD',
      });
      return { kitchen: project, fees };
    },
    at('2026-11-25'),
  );
  return { ...ws, ...made };
}

describe('planning', () => {
  const users: TestUser[] = [];
  let recorder: Recorder;
  let previousHooks: PlanningHooks;

  beforeAll(() => {
    recorder = recordingHooks();
    previousHooks = setPlanningHooks(recorder.hooks);
  });

  afterAll(async () => {
    setPlanningHooks(previousHooks);
    await deleteTestUsers(...users);
  });

  describe('getSafeToSpend', () => {
    it('has no number without a cycle; the spending-money balance still leaves out savings and subtracts cards', async () => {
      const ws = await newWorkspace(users, 'prov');
      const sts = await asUser(
        ws.user,
        async (ctx) => {
          await opening(ctx, ws.bank, 3_000_000);
          await opening(ctx, await placeByRole(ctx, 'cash_wallet'), 500_000);
          const card = await createAccount(ctx, {
            kind: 'credit_card',
            name: 'Sample card',
            currency: 'LKR',
          });
          await opening(ctx, card.id, -200_000);
          const saver = await createAccount(ctx, {
            kind: 'bank',
            name: 'Locked savings',
            currency: 'LKR',
            isSpendable: false,
          });
          await opening(ctx, saver.id, 9_000_000);
          const usd = await createAccount(ctx, { kind: 'bank', name: 'USD account', currency: 'USD' });
          await opening(ctx, usd.id, 100_000, 'USD');
          return getSafeToSpend(ctx);
        },
        at('2026-12-02'),
      );
      expect(sts).toStrictEqual({
        today: { minor: 0, currency: 'LKR' },
        overBy: null,
        cycle: null,
        provisional: true,
        spendableBalance: { minor: 3_300_000, currency: 'LKR' },
        explanation:
          'No payday seen yet: once your pay lands, Nett shares it, less bills and savings, over the days to the next payday.',
        state: 'no_payday',
        upcomingBills: { minor: 0, currency: 'LKR' },
      });
    });

    it('shows no number again once the last cycle is a whole cycle overdue', async () => {
      const ws = await newWorkspace(users, 'stale');
      await asUser(ws.user, async (ctx) => payday(ctx, ws, '2026-08-25'), at('2026-08-25'));
      const sts = await asUser(ws.user, getSafeToSpend, at('2026-12-02'));
      expect([sts.state, sts.provisional, sts.cycle, sts.today]).toStrictEqual([
        'no_payday',
        true,
        null,
        { minor: 0, currency: 'LKR' },
      ]);
      // Nett saw this person paid: never "no payday seen yet".
      expect(sts.explanation).toBe(
        'No recent payday: once your next pay lands, Nett shares it, less bills and savings, over the days to the payday after.',
      );
    });

    it('keeps the last cycle while payday is late, with one day left', async () => {
      const ws = await newWorkspace(users, 'late');
      await asUser(
        ws.user,
        async (ctx) => {
          // A known balance (B1): an account known only from SMS adds nothing to spendable cash.
          await opening(ctx, ws.bank, 1_000_000);
          await payday(ctx, ws, '2026-10-25');
        },
        at('2026-10-25'),
      );
      const sts = await asUser(ws.user, getSafeToSpend, at('2026-11-27'));
      expect(sts.cycle).toMatchObject({ endsOn: '2026-11-24', daysLeft: 1 });
      expect([sts.state, sts.today]).toStrictEqual(['payday_late', { minor: 25_000_000, currency: 'LKR' }]);
      expect(sts.explanation).toBe(
        'Payday is late: Rs 250,000 is left of the last cycle, so that is today’s limit until money comes in.',
      );
    });

    it('reports overBy when today’s spending passes the daily budget', async () => {
      const ws = await newWorkspace(users, 'over');
      const sts = await asUser(
        ws.user,
        async (ctx) => {
          await payday(ctx, ws, '2026-11-25');
          await spend(ctx, { from: ws.bank, category: ws.eatingOut, amount: 1_000_000, date: '2026-12-02' });
          return getSafeToSpend(ctx);
        },
        at('2026-12-02'),
      );
      // daily share 25,000,000 / 23, cut to whole rupees = 1,086,900: 10,000.00 spent is still under it
      expect(sts.overBy).toBeNull();
      const over = await asUser(
        ws.user,
        async (ctx) => {
          await spend(ctx, { from: ws.bank, category: ws.eatingOut, amount: 100_000, date: '2026-12-02' });
          return getSafeToSpend(ctx);
        },
        at('2026-12-02'),
      );
      expect([over.today, over.overBy]).toStrictEqual([
        { minor: 0, currency: 'LKR' },
        { minor: 1_100_000 - 1_086_900, currency: 'LKR' },
      ]);
      expect(over.explanation).toBe(
        'You are Rs 131.00 over today’s Rs 10,869; the rest of the cycle shrinks to cover it.',
      );
    });

    it('holds back reserved money and proposed savings from the pool', async () => {
      const ws = await newWorkspace(users, 'pool');
      const sts = await asUser(
        ws.user,
        async (ctx) => {
          const savings = await createAccount(ctx, {
            kind: 'bank',
            name: 'Sample savings',
            currency: 'LKR',
            isSpendable: false,
          });
          await setPlan(ctx, {
            section: 'savings',
            mode: 'fixed',
            value: 3_000_000,
            fromAccountId: ws.bank,
            toAccountId: savings.id,
          });
          await setPlan(ctx, { section: 'reserved', amountMinor: 2_000_000 });
          await opening(ctx, ws.bank, 1_000_000); // a known balance (B1)
          await payday(ctx, ws, '2026-11-25');
          return getSafeToSpend(ctx);
        },
        at('2026-11-25'),
      );
      expect(sts.cycle).toMatchObject({
        savings: { proposed: { minor: 3_000_000, currency: 'LKR' }, status: 'proposed' },
        reserved: { minor: 2_000_000, currency: 'LKR' },
        remaining: { minor: 20_000_000, currency: 'LKR' },
        daysLeft: 30,
      });
      expect(sts.today).toStrictEqual({ minor: 666_600, currency: 'LKR' });
    });
  });

  describe('getSpending', () => {
    let ws: Ws & { kitchen: string; fees: string };

    beforeAll(async () => {
      ws = await spendingWorkspace(users, 'spending');
    });

    it('defaults to personal spending by category over the current cycle', async () => {
      const report = await asUser(ws.user, async (ctx) => getSpending(ctx, {}), at('2026-12-02'));
      expect(report).toStrictEqual({
        from: '2026-11-25',
        to: '2026-12-02',
        currency: 'LKR',
        total: { minor: 377_500, currency: 'LKR' },
        groups: [
          {
            key: ws.groceries,
            label: 'Groceries',
            total: { minor: 300_000, currency: 'LKR' },
            count: 2,
            cap: null,
            capUsedBps: null,
          },
          {
            key: ws.eatingOut,
            label: 'Eating out',
            total: { minor: 75_000, currency: 'LKR' },
            count: 2,
            cap: null,
            capUsedBps: null,
          },
          {
            key: ws.fees,
            label: 'Bank fees',
            total: { minor: 2500, currency: 'LKR' },
            count: 1,
            cap: null,
            capUsedBps: null,
          },
        ],
      });
    });

    it('includes project spending when asked', async () => {
      const report = await asUser(
        ws.user,
        async (ctx) => getSpending(ctx, { includeProjects: true }),
        at('2026-12-02'),
      );
      expect(report.total).toStrictEqual({ minor: 877_500, currency: 'LKR' });
      expect(report.groups.map((g) => g.label)).toStrictEqual([
        'Household',
        'Groceries',
        'Eating out',
        'Bank fees',
      ]);
    });

    it('groups by project with a running total per project', async () => {
      const report = await asUser(
        ws.user,
        async (ctx) => getSpending(ctx, { groupBy: 'project' }),
        at('2026-12-02'),
      );
      expect(report.groups.map((g) => [g.key, g.label, g.total.minor])).toStrictEqual([
        [ws.kitchen, 'Kitchen', 500_000],
        ['none', 'No project', 377_500],
      ]);
    });

    it('groups by merchant, falling back to the description', async () => {
      const report = await asUser(
        ws.user,
        async (ctx) => getSpending(ctx, { groupBy: 'merchant' }),
        at('2026-12-02'),
      );
      expect(report.groups.map((g) => [g.key, g.total.minor, g.count])).toStrictEqual([
        ['SAMPLE MART', 200_000, 1],
        ['SAMPLE GREENS', 100_000, 1],
        ['SAMPLE CAFE', 75_000, 2],
        ['SAMPLE STORE', 2500, 1],
      ]);
    });

    it('groups by day in date order, over an explicit period', async () => {
      const report = await asUser(
        ws.user,
        async (ctx) => getSpending(ctx, { groupBy: 'day', from: '2026-11-20', to: '2026-11-28' }),
        at('2026-12-02'),
      );
      expect(report.groups.map((g) => [g.key, g.label, g.total.minor])).toStrictEqual([
        ['2026-11-20', '20 Nov', 500_000],
        ['2026-11-26', '26 Nov', 300_000],
        ['2026-11-27', '27 Nov', 85_000],
        ['2026-11-28', '28 Nov', -10_000],
      ]);
    });

    it('shows caps on categories with the share used', async () => {
      const report = await asUser(
        ws.user,
        async (ctx) => {
          await setPlan(ctx, { section: 'cap', categoryId: ws.groceries, capMinor: 1_000_000 });
          const r = await getSpending(ctx, {});
          await setPlan(ctx, { section: 'cap', categoryId: ws.groceries, capMinor: null });
          return r;
        },
        at('2026-12-02'),
      );
      expect(report.groups[0]).toMatchObject({
        label: 'Groceries',
        cap: { minor: 1_000_000, currency: 'LKR' },
        capUsedBps: 3000,
      });
    });

    it.each([
      [{ from: '2026-13-01' }],
      [{ from: '2026-12-02', to: '2026-12-01' }],
      [{ groupBy: 'week' }],
      [{ includeProjects: 'yes' }],
    ])('rejects %j', async (query) => {
      await expect(asUser(ws.user, async (ctx) => getSpending(ctx, unchecked(query)))).rejects.toMatchObject({
        code: 'invalid_input',
      });
    });

    it('defaults to the month so far without a cycle', async () => {
      const fresh = await newWorkspace(users, 'month');
      const report = await asUser(fresh.user, async (ctx) => getSpending(ctx, {}), at('2026-12-02'));
      expect([report.from, report.to, report.groups]).toStrictEqual(['2026-12-01', '2026-12-02', []]);
    });
  });

  describe('caps and projects in the plan', () => {
    it('counts cap spending per cycle and project totals across cycles', async () => {
      const ws = await spendingWorkspace(users, 'caps');
      const plans = await asUser(
        ws.user,
        async (ctx) => {
          await setPlan(ctx, { section: 'cap', categoryId: ws.groceries, capMinor: 1_000_000 });
          return getPlan(ctx);
        },
        at('2026-12-02'),
      );
      const next = await asUser(
        ws.user,
        async (ctx) => {
          await payday(ctx, ws, '2026-12-25');
          await spend(ctx, { from: ws.bank, category: ws.groceries, amount: 40_000, date: '2026-12-26' });
          await spend(ctx, {
            from: ws.bank,
            category: ws.household,
            amount: 70_000,
            date: '2026-12-26',
            projectId: ws.kitchen,
          });
          return getPlan(ctx);
        },
        at('2026-12-26'),
      );
      expect(plans.caps).toStrictEqual([
        {
          categoryId: ws.groceries,
          name: 'Groceries',
          cap: { minor: 1_000_000, currency: 'LKR' },
          spent: { minor: 300_000, currency: 'LKR' },
        },
      ]);
      expect(next.caps[0]?.spent).toStrictEqual({ minor: 40_000, currency: 'LKR' });
      expect(plans.projects).toStrictEqual([
        {
          id: ws.kitchen,
          name: 'Kitchen',
          status: 'active',
          budget: { minor: 5_000_000, currency: 'LKR' },
          spent: { minor: 500_000, currency: 'LKR' },
        },
      ]);
      expect(next.projects[0]?.spent).toStrictEqual({ minor: 570_000, currency: 'LKR' });
    });
  });

  describe('setPlan', () => {
    it('sets savings, reserved money and the default view of the plan', async () => {
      const ws = await newWorkspace(users, 'savings');
      const plan = await asUser(ws.user, async (ctx) => {
        const savings = await createAccount(ctx, { kind: 'bank', name: 'Sample savings', currency: 'LKR' });
        await setPlan(ctx, {
          section: 'savings',
          mode: 'percent',
          value: 1500,
          fromAccountId: ws.bank,
          toAccountId: savings.id,
        });
        return setPlan(ctx, { section: 'reserved', amountMinor: 1_234_500 });
      });
      expect(plan.savings).toMatchObject({ mode: 'percent', value: 1500, fromAccountId: ws.bank });
      expect([plan.reserved, plan.defaultCycleDays]).toStrictEqual([
        { minor: 1_234_500, currency: 'LKR' },
        30,
      ]);
      const off = await asUser(ws.user, async (ctx) =>
        setPlan(ctx, { section: 'savings', mode: 'none', value: 0 }),
      );
      expect(off.savings).toMatchObject({ mode: 'none', value: 0 });
    });

    it.each([
      [
        'the same account twice',
        (ws: Ws, other: string) => ({ fromAccountId: ws.bank, toAccountId: ws.bank, other }),
      ],
      [
        'a category as the source',
        (ws: Ws, other: string) => ({ fromAccountId: ws.groceries, toAccountId: other }),
      ],
      [
        'accounts in different currencies',
        (ws: Ws, _other: string, usd: string) => ({ fromAccountId: ws.bank, toAccountId: usd }),
      ],
    ])('refuses savings between %s', async (_label, pick) => {
      const ws = await newWorkspace(users, 'badsavings');
      await expect(
        asUser(ws.user, async (ctx) => {
          const other = await createAccount(ctx, { kind: 'bank', name: 'Sample other', currency: 'LKR' });
          const usd = await createAccount(ctx, { kind: 'bank', name: 'Sample USD', currency: 'USD' });
          const { fromAccountId, toAccountId } = pick(ws, other.id, usd.id);
          return setPlan(ctx, { section: 'savings', mode: 'fixed', value: 100, fromAccountId, toAccountId });
        }),
      ).rejects.toMatchObject({ code: 'invalid_input' });
    });

    it('refuses savings without accounts', async () => {
      const ws = await newWorkspace(users, 'noaccounts');
      await expect(
        asUser(ws.user, async (ctx) => setPlan(ctx, { section: 'savings', mode: 'fixed', value: 100 })),
      ).rejects.toThrow('Say which account savings move from (fromAccountId) and to (toAccountId).');
    });

    it('creates and updates income sources; null clears a field, omitted keeps it', async () => {
      const ws = await newWorkspace(users, 'income');
      const plan = await asUser(ws.user, async (ctx) => {
        await setPlan(ctx, {
          section: 'income',
          name: 'Side gig',
          isSalary: false,
          payerPattern: 'gig co',
          expectedMinor: 5_000_000,
        });
        const gig = await placeByName(ctx, 'Side gig');
        await setPlan(ctx, {
          section: 'income',
          accountId: gig,
          name: 'Side work',
          isSalary: false,
          payerPattern: null,
        });
        return getPlan(ctx);
      });
      expect(plan.incomeProfiles.find((p) => p.name === 'Side work')).toMatchObject({
        isSalary: false,
        payerPattern: null,
        expected: { minor: 5_000_000, currency: 'LKR' },
        expectedDay: null,
      });
    });

    it('refuses an income profile on a place that is not an income source', async () => {
      const ws = await newWorkspace(users, 'badincome');
      await expect(
        asUser(ws.user, async (ctx) =>
          setPlan(ctx, { section: 'income', accountId: ws.groceries, isSalary: true }),
        ),
      ).rejects.toMatchObject({ code: 'invalid_input' });
    });

    it('sets and removes caps only on categories', async () => {
      const ws = await newWorkspace(users, 'capset');
      const plan = await asUser(ws.user, async (ctx) => {
        await setPlan(ctx, { section: 'cap', categoryId: ws.eatingOut, capMinor: 300_000 });
        await setPlan(ctx, { section: 'cap', categoryId: ws.eatingOut, capMinor: 400_000 });
        return getPlan(ctx);
      });
      expect(plan.caps.map((c) => [c.name, c.cap.minor])).toStrictEqual([['Eating out', 400_000]]);
      await expect(
        asUser(ws.user, async (ctx) => setPlan(ctx, { section: 'cap', categoryId: ws.bank, capMinor: 100 })),
      ).rejects.toMatchObject({ code: 'invalid_input' });
      const removed = await asUser(ws.user, async (ctx) =>
        setPlan(ctx, { section: 'cap', categoryId: ws.eatingOut, capMinor: null }),
      );
      expect(removed.caps).toStrictEqual([]);
    });

    it('hands shared-bill templates to the engine, normalised', async () => {
      const ws = await newWorkspace(users, 'bills');
      const friend = await asUser(ws.user, async (ctx) =>
        createAccount(ctx, { kind: 'person', name: 'Sample Friend' }),
      );
      await asUser(ws.user, async (ctx) =>
        setPlan(ctx, {
          section: 'shared_bill',
          template: {
            name: 'Phone',
            matchPattern: ' sample  telco ',
            myCategoryId: ws.eatingOut,
            myWeight: 1,
            shares: [{ personId: friend.id, weight: 1 }],
          },
        }),
      );
      expect(recorder.templates.filter((t) => t.shares.some((s) => s.personId === friend.id))).toStrictEqual([
        {
          name: 'Phone',
          matchPattern: 'SAMPLE TELCO',
          myCategoryId: ws.eatingOut,
          myWeight: 1,
          shares: [{ personId: friend.id, weight: 1 }],
        },
      ]);
    });

    it('creates and updates projects; an unknown project is not_found', async () => {
      const ws = await newWorkspace(users, 'projects');
      const plan = await asUser(ws.user, async (ctx) => {
        await setPlan(ctx, { section: 'project', project: { name: 'Roof', budgetMinor: 900_000 } });
        const id = await projectId(ctx, 'Roof');
        return setPlan(ctx, {
          section: 'project',
          project: { id, name: 'Roof repair', budgetMinor: null, status: 'done' },
        });
      });
      expect(plan.projects).toMatchObject([
        { name: 'Roof repair', status: 'done', budget: null, spent: { minor: 0 } },
      ]);
      await expect(
        asUser(ws.user, async (ctx) =>
          setPlan(ctx, { section: 'project', project: { id: crypto.randomUUID(), name: 'X' } }),
        ),
      ).rejects.toMatchObject({ code: 'not_found' });
    });

    it('validates in depth: unknown keys, wrong types, unknown sections', async () => {
      const ws = await newWorkspace(users, 'depth');
      for (const input of [
        { section: 'reserved', amount: 100 },
        { section: 'reserved', amountMinor: '100' },
        { section: 'bonus' },
      ]) {
        // oxlint-disable-next-line eslint/no-await-in-loop -- each input is its own transaction
        await expect(asUser(ws.user, async (ctx) => setPlan(ctx, unchecked(input)))).rejects.toMatchObject({
          code: 'invalid_input',
        });
      }
    });
  });

  describe('read-scoped agents', () => {
    it('can read every planning model inside a read-only transaction', async () => {
      const ws = await spendingWorkspace(users, 'readonly');
      const read = asUser(
        ws.user,
        async (ctx) => {
          await getSafeToSpend(ctx);
          await getSpending(ctx, { groupBy: 'project' });
          await getPlan(ctx);
          await listAccounts(ctx);
          await getBalances(ctx);
          await getPeopleBalances(ctx);
          await getGoals(ctx);
          await getHoldings(ctx);
          return 'read';
        },
        { ...at('2026-12-02'), actor: { type: 'agent_token', scope: 'read' } },
      );
      await expect(read).resolves.toBe('read');
    });

    it('cannot change the plan', async () => {
      const ws = await newWorkspace(users, 'readonly-write');
      await expect(
        asUser(ws.user, async (ctx) => setPlan(ctx, { section: 'reserved', amountMinor: 1 }), {
          actor: { type: 'agent_token', scope: 'read' },
        }),
      ).rejects.toMatchObject({ code: '25006' });
    });
  });

  describe('isolation', () => {
    it('another user cannot read or change my plan, spending or places through it', async () => {
      const mine = await spendingWorkspace(users, 'iso-a');
      const theirs = await newWorkspace(users, 'iso-b');
      const view = await asUser(
        theirs.user,
        async (ctx) => ({
          spending: await getSpending(ctx, {}),
          plan: await getPlan(ctx),
          sts: await getSafeToSpend(ctx),
        }),
        at('2026-12-02'),
      );
      expect([view.spending.groups, view.plan.projects, view.sts.cycle]).toStrictEqual([[], [], null]);
      for (const input of [
        { section: 'cap', categoryId: mine.groceries, capMinor: 100 },
        { section: 'project', project: { id: mine.kitchen, name: 'Mine now' } },
        { section: 'income', accountId: mine.salary, isSalary: false },
        { section: 'savings', mode: 'fixed', value: 1, fromAccountId: mine.bank, toAccountId: theirs.bank },
      ]) {
        // oxlint-disable-next-line eslint/no-await-in-loop -- each attempt is its own transaction
        await expect(
          asUser(theirs.user, async (ctx) => setPlan(ctx, unchecked(input))),
        ).rejects.toMatchObject({ code: 'not_found' });
      }
      const still = await asUser(mine.user, getPlan, at('2026-12-02'));
      expect(still.projects.map((p) => p.name)).toStrictEqual(['Kitchen']);
    });
  });
});
