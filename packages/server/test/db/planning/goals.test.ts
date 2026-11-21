/** goals.ts read models and the goal/holding plan sections (§5.9). */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createAccount } from '../../../src/accounts.ts';
import type { GoalView, HoldingView } from '../../../src/contracts.ts';
import type { Ctx } from '../../../src/db.ts';
import { getGoals, getHoldings } from '../../../src/goals.ts';
import { onTransactionsPosted, setPlan } from '../../../src/planning.ts';
import { asUser, createTestUser, deleteTestUsers } from '../helpers.ts';
import type { TestUser } from '../helpers.ts';
import { placeByName, placeByRole, postTxn, unchecked } from './fixtures.ts';

/** 09:30 in Colombo on the given day. */
const at = (day: string) => ({ now: new Date(`${day}T04:00:00Z`) });
const DEC2 = at('2026-12-02');

interface Ws {
  user: TestUser;
  bank: string;
  savings: string;
}

async function newWorkspace(users: TestUser[], label: string): Promise<Ws> {
  const user = await createTestUser(label);
  users.push(user);
  return asUser(user, async (ctx) => {
    const bank = await createAccount(ctx, { kind: 'bank', name: 'Sample current', currency: 'LKR' });
    const savings = await createAccount(ctx, {
      kind: 'bank',
      name: 'Goal savings',
      currency: 'LKR',
      isSpendable: false,
    });
    return { user, bank: bank.id, savings: savings.id };
  });
}

/** An own-account transfer: [from, to, amount, date]. */
async function move(ctx: Ctx, [from, to, amount, date]: [string, string, number, string]): Promise<void> {
  await postTxn(ctx, {
    kind: 'transfer',
    date,
    lines: [
      [from, -amount],
      [to, amount],
    ],
  });
}

async function openingOf(ctx: Ctx, place: string, amount: number, date = '2026-08-01'): Promise<void> {
  const equity = await placeByRole(ctx, 'opening_balances');
  await postTxn(ctx, {
    kind: 'opening_balance',
    date,
    lines: [
      [place, amount],
      [equity, -amount],
    ],
  });
}

async function holdingByName(ctx: Ctx, name: string): Promise<{ id: string; accountId: string }> {
  const rows = await ctx.tx<
    { id: string; account_id: string }[]
  >`select id, account_id from nett.holdings where name = ${name}`;
  const [row] = rows;
  if (!row) throw new Error(`no holding ${name}`);
  return { id: row.id, accountId: row.account_id };
}

async function goalByName(ctx: Ctx, name: string): Promise<GoalView> {
  const goals = await getGoals(ctx);
  const goal = goals.find((g) => g.name === name);
  if (!goal) throw new Error(`no goal ${name}`);
  return goal;
}

function holdingNamed(list: HoldingView[], name: string): HoldingView {
  const found = list.find((h) => h.name === name);
  if (!found) throw new Error(`no holding ${name}`);
  return found;
}

describe('goals and holdings', () => {
  const users: TestUser[] = [];

  afterAll(async () => {
    await deleteTestUsers(...users);
  });

  describe('holdings', () => {
    let ws: Ws;
    let mmf: { id: string; accountId: string };

    beforeAll(async () => {
      ws = await newWorkspace(users, 'hold');
      mmf = await asUser(
        ws.user,
        async (ctx) => {
          await setPlan(ctx, {
            section: 'holding',
            holding: { kind: 'mmf', name: 'Sample Money Fund', unitsMicro: 1_234_567_890 },
          });
          const h = await holdingByName(ctx, 'Sample Money Fund');
          await move(ctx, [ws.bank, h.accountId, 4_000_000, '2026-11-01']);
          await setPlan(ctx, {
            section: 'holding_price',
            holdingId: h.id,
            priceMicro: 35_456_700,
            asOf: '2026-11-28',
          });
          return h;
        },
        DEC2,
      );
    });

    it('values an MMF at units × latest price, with cost basis from the ledger', async () => {
      const list = await asUser(ws.user, getHoldings, DEC2);
      expect(holdingNamed(list, 'Sample Money Fund')).toStrictEqual({
        id: mmf.id,
        accountId: mmf.accountId,
        kind: 'mmf',
        name: 'Sample Money Fund',
        value: { minor: 4_377_370, currency: 'LKR' },
        costBasis: { minor: 4_000_000, currency: 'LKR' },
        gain: { minor: 377_370, currency: 'LKR' },
        priceAsOf: '2026-11-28',
        priceStale: false,
        maturityDate: null,
        daysToMaturity: null,
        detail: '1,234.567890 units x Rs 35.4567 (28 Nov)',
      });
    });

    it('flags the price stale after 7 days', async () => {
      const list = await asUser(ws.user, getHoldings, at('2026-12-06'));
      expect(holdingNamed(list, 'Sample Money Fund').priceStale).toBe(true);
    });

    it('records agent prices as agent and replaces a same-day price', async () => {
      const rows = await asUser(
        ws.user,
        async (ctx) => {
          await setPlan(ctx, {
            section: 'holding',
            holding: { kind: 'mmf', name: 'Agent priced fund', unitsMicro: 2_000_000 },
          });
          const h = await holdingByName(ctx, 'Agent priced fund');
          await setPlan(ctx, {
            section: 'holding_price',
            holdingId: h.id,
            priceMicro: 10_000_000,
            asOf: '2026-12-01',
          });
          await setPlan(ctx, {
            section: 'holding_price',
            holdingId: h.id,
            priceMicro: 11_000_000,
            asOf: '2026-12-01',
          });
          const prices = await ctx.tx<{ price: string; source: string }[]>`
            select price_micro::text as price, source from nett.holding_prices where holding_id = ${h.id}`;
          return [...prices];
        },
        { ...DEC2, actor: { type: 'agent_token', scope: 'read_write' } },
      );
      expect(rows).toStrictEqual([{ price: '11000000', source: 'agent' }]);
    });

    it('shows an unpriced MMF at cost, flagged stale', async () => {
      const view = await asUser(
        ws.user,
        async (ctx) => {
          await setPlan(ctx, {
            section: 'holding',
            holding: { kind: 'mmf', name: 'Unpriced fund', unitsMicro: 2_000_000 },
          });
          const h = await holdingByName(ctx, 'Unpriced fund');
          await move(ctx, [ws.bank, h.accountId, 100_000, '2026-11-30']);
          return holdingNamed(await getHoldings(ctx), 'Unpriced fund');
        },
        DEC2,
      );
      expect(view).toMatchObject({
        value: { minor: 100_000 },
        gain: { minor: 0 },
        priceAsOf: null,
        priceStale: true,
        detail: '2.000000 units, no price yet',
      });
    });

    it('accrues a fixed deposit (simple, actual/365) and counts down to maturity', async () => {
      const view = await asUser(
        ws.user,
        async (ctx) => {
          await setPlan(ctx, {
            section: 'holding',
            holding: {
              kind: 'fixed_deposit',
              name: 'Sample FD',
              principalMinor: 50_000_000,
              rateBps: 1150,
              startDate: '2026-01-01',
              maturityDate: '2027-01-01',
            },
          });
          const h = await holdingByName(ctx, 'Sample FD');
          await move(ctx, [ws.bank, h.accountId, 50_000_000, '2026-01-01']);
          return holdingNamed(await getHoldings(ctx), 'Sample FD');
        },
        DEC2,
      );
      // 500,000 × 11.5 % × 335 / 365 = 52,773.97… → 5,277,397
      expect(view).toMatchObject({
        kind: 'fixed_deposit',
        value: { minor: 55_277_397, currency: 'LKR' },
        costBasis: { minor: 50_000_000, currency: 'LKR' },
        gain: { minor: 5_277_397, currency: 'LKR' },
        maturityDate: '2027-01-01',
        daysToMaturity: 30,
        detail: 'Rs 500,000.00 at 11.50% from 1 Jan 2026, matures 1 Jan 2027',
      });
    });

    it('values a manual asset at its last value (dated today when no date is given)', async () => {
      const list = await asUser(
        ws.user,
        async (ctx) => {
          await setPlan(ctx, {
            section: 'holding',
            holding: { kind: 'manual_asset', name: 'Sample car', manualValueMinor: 300_000_000 },
          });
          return getHoldings(ctx);
        },
        DEC2,
      );
      expect(holdingNamed(list, 'Sample car')).toMatchObject({
        value: { minor: 300_000_000, currency: 'LKR' },
        priceAsOf: '2026-12-02',
        priceStale: false,
        detail: 'Valued at Rs 3,000,000.00 on 2 Dec 2026',
      });
    });

    it('updates a holding keeping what is not given, and hides it once closed', async () => {
      const r = await asUser(
        ws.user,
        async (ctx) => {
          await setPlan(ctx, {
            section: 'holding',
            holding: {
              kind: 'manual_asset',
              name: 'Sample bike',
              manualValueMinor: 50_000_000,
              valuedOn: '2026-11-01',
            },
          });
          const h = await holdingByName(ctx, 'Sample bike');
          await setPlan(ctx, {
            section: 'holding',
            holding: { id: h.id, kind: 'manual_asset', name: 'Sample bike', manualValueMinor: 45_000_000 },
          });
          const updated = holdingNamed(await getHoldings(ctx), 'Sample bike');
          await setPlan(ctx, {
            section: 'holding',
            holding: { id: h.id, kind: 'manual_asset', name: 'Sample bike', closed: true },
          });
          const after = await getHoldings(ctx);
          return { updated, after: after.map((x) => x.name) };
        },
        DEC2,
      );
      expect(r.updated).toMatchObject({ value: { minor: 45_000_000 }, priceAsOf: '2026-11-01' });
      expect(r.after).not.toContain('Sample bike');
    });

    it.each([
      [
        'a kind change',
        (id: string) => ({
          section: 'holding',
          holding: { id, kind: 'manual_asset', name: 'X', manualValueMinor: 1 },
        }),
      ],
      [
        'a field of another kind',
        () => ({
          section: 'holding',
          holding: {
            kind: 'fixed_deposit',
            name: 'X',
            unitsMicro: 1,
            principalMinor: 1,
            rateBps: 1,
            startDate: '2026-01-01',
            maturityDate: '2027-01-01',
          },
        }),
      ],
      [
        'a deposit that matures before it starts',
        () => ({
          section: 'holding',
          holding: {
            kind: 'fixed_deposit',
            name: 'X',
            principalMinor: 1,
            rateBps: 1,
            startDate: '2027-01-01',
            maturityDate: '2026-01-01',
          },
        }),
      ],
      [
        'a deposit without its rate',
        () => ({
          section: 'holding',
          holding: {
            kind: 'fixed_deposit',
            name: 'X',
            principalMinor: 1,
            startDate: '2026-01-01',
            maturityDate: '2027-01-01',
          },
        }),
      ],
      ['an MMF without units', () => ({ section: 'holding', holding: { kind: 'mmf', name: 'X' } })],
      [
        'a price in the future',
        (id: string) => ({ section: 'holding_price', holdingId: id, priceMicro: 1, asOf: '2026-12-03' }),
      ],
    ])('refuses %s', async (_label, build) => {
      await expect(
        asUser(ws.user, async (ctx) => setPlan(ctx, unchecked(build(mmf.id))), DEC2),
      ).rejects.toMatchObject({
        code: 'invalid_input',
      });
    });

    it('refuses to price a holding that is not priced per unit, or an unknown one', async () => {
      const fd = await asUser(ws.user, async (ctx) => {
        await setPlan(ctx, {
          section: 'holding',
          holding: {
            kind: 'fixed_deposit',
            name: 'Unpriceable FD',
            principalMinor: 1000,
            rateBps: 100,
            startDate: '2026-01-01',
            maturityDate: '2027-01-01',
          },
        });
        return holdingByName(ctx, 'Unpriceable FD');
      });
      await expect(
        asUser(
          ws.user,
          async (ctx) =>
            setPlan(ctx, { section: 'holding_price', holdingId: fd.id, priceMicro: 1, asOf: '2026-12-01' }),
          DEC2,
        ),
      ).rejects.toMatchObject({ code: 'invalid_input' });
      await expect(
        asUser(
          ws.user,
          async (ctx) =>
            setPlan(ctx, {
              section: 'holding_price',
              holdingId: crypto.randomUUID(),
              priceMicro: 1,
              asOf: '2026-12-01',
            }),
          DEC2,
        ),
      ).rejects.toMatchObject({ code: 'not_found' });
    });

    it('refuses an investment account of another kind or currency', async () => {
      await expect(
        asUser(ws.user, async (ctx) =>
          setPlan(ctx, {
            section: 'holding',
            holding: { kind: 'mmf', name: 'Y', accountId: ws.bank, unitsMicro: 1 },
          }),
        ),
      ).rejects.toMatchObject({ code: 'invalid_input' });
      await expect(
        asUser(ws.user, async (ctx) =>
          setPlan(ctx, {
            section: 'holding',
            holding: { kind: 'mmf', name: 'Z', accountId: mmf.accountId, currency: 'USD', unitsMicro: 1 },
          }),
        ),
      ).rejects.toMatchObject({ code: 'invalid_input' });
    });
  });

  describe('goals', () => {
    it('saves toward a fixed goal from accounts and holdings, at the planned rate before any history', async () => {
      const ws = await newWorkspace(users, 'fixed');
      const goal = await asUser(
        ws.user,
        async (ctx) => {
          await openingOf(ctx, ws.savings, 10_000_000);
          await setPlan(ctx, {
            section: 'holding',
            holding: { kind: 'mmf', name: 'Goal fund', unitsMicro: 1_000_000_000 },
          });
          const fund = await holdingByName(ctx, 'Goal fund');
          await setPlan(ctx, {
            section: 'holding_price',
            holdingId: fund.id,
            priceMicro: 10_000_000,
            asOf: '2026-12-01',
          });
          await setPlan(ctx, {
            section: 'savings',
            mode: 'fixed',
            value: 4_500_000,
            fromAccountId: ws.bank,
            toAccountId: ws.savings,
          });
          await setPlan(ctx, {
            section: 'goal',
            goal: {
              name: 'Emergency fund',
              targetMode: 'fixed',
              targetMinor: 50_000_000,
              fundingAccountIds: [ws.savings],
              fundingHoldingIds: [fund.id],
              targetDate: '2027-06-01',
            },
          });
          return goalByName(ctx, 'Emergency fund');
        },
        DEC2,
      );
      // saved 100,000 + 10,000 = 110,000; 390,000 left at 45,000 a month → 9 months
      expect(goal).toMatchObject({
        target: { minor: 50_000_000, currency: 'LKR' },
        fullPrice: { minor: 50_000_000, currency: 'LKR' },
        saved: { minor: 11_000_000, currency: 'LKR' },
        progressBps: 2200,
        monthlySavingRate: { minor: 4_500_000, currency: 'LKR' },
        projectedDate: '2027-09-02',
        targetDate: '2027-06-01',
        onTrack: false,
        explanation: 'At your planned Rs 45,000.00 a month you reach it in Sep 2027.',
      });
    });

    it('moves the projected date when the per-unit price moves', async () => {
      const ws = await newWorkspace(users, 'perunit');
      const r = await asUser(
        ws.user,
        async (ctx) => {
          await openingOf(ctx, ws.savings, 10_000_000);
          await setPlan(ctx, {
            section: 'savings',
            mode: 'fixed',
            value: 4_500_000,
            fromAccountId: ws.bank,
            toAccountId: ws.savings,
          });
          await setPlan(ctx, {
            section: 'goal',
            goal: {
              name: 'Land',
              targetMode: 'per_unit',
              unitLabel: 'perch',
              unitPriceMinor: 150_000_000,
              quantityMilli: 10_000,
              depositBps: 2000,
              fundingAccountIds: [ws.savings],
            },
          });
          const before = await goalByName(ctx, 'Land');
          await setPlan(ctx, {
            section: 'goal',
            goal: { id: before.id, name: 'Land', targetMode: 'per_unit', unitPriceMinor: 180_000_000 },
          });
          return { before, after: await goalByName(ctx, 'Land') };
        },
        DEC2,
      );
      // deposit 20 % of 10 perches: 3,000,000 → 2,900,000 left / 45,000 → 65 months; at 1.8 M a perch 78 months
      expect(r.before).toMatchObject({
        fullPrice: { minor: 1_500_000_000 },
        target: { minor: 300_000_000 },
        projectedDate: '2032-05-02',
        unitLabel: 'perch',
        quantityMilli: 10_000,
        depositBps: 2000,
      });
      expect(r.after).toMatchObject({
        fullPrice: { minor: 1_800_000_000 },
        target: { minor: 360_000_000 },
        unitPrice: { minor: 180_000_000, currency: 'LKR' },
        projectedDate: '2033-06-02',
        depositBps: 2000,
      });
    });

    it('uses the average net inflow of the last 3 complete cycles once there is history', async () => {
      const ws = await newWorkspace(users, 'history');
      const goal = await asUser(
        ws.user,
        async (ctx) => {
          await setPlan(ctx, { section: 'income', name: 'Sample salary', isSalary: true, expectedDay: 25 });
          const salary = await placeByName(ctx, 'Sample salary');
          const pay = async (date: string) =>
            postTxn(ctx, {
              kind: 'income',
              date,
              lines: [
                [ws.bank, 25_000_000],
                [salary, -25_000_000],
              ],
            });
          const paydays = [
            await pay('2026-07-25'),
            await pay('2026-08-25'),
            await pay('2026-09-25'),
            await pay('2026-10-25'),
            await pay('2026-11-25'),
          ];
          await onTransactionsPosted(ctx, paydays);
          await openingOf(ctx, ws.savings, 2_000_000, '2026-08-30'); // not saving: excluded from the rate
          await move(ctx, [ws.bank, ws.savings, 9_000_000, '2026-08-01']); // a cycle older than the last 3
          await move(ctx, [ws.bank, ws.savings, 3_000_000, '2026-09-01']);
          await move(ctx, [ws.bank, ws.savings, 4_000_000, '2026-10-01']);
          await move(ctx, [ws.bank, ws.savings, 5_000_000, '2026-11-01']);
          await move(ctx, [ws.savings, ws.bank, 1_000_000, '2026-11-10']);
          await setPlan(ctx, {
            section: 'goal',
            goal: {
              name: 'Car',
              targetMode: 'fixed',
              targetMinor: 100_000_000,
              fundingAccountIds: [ws.savings],
            },
          });
          return goalByName(ctx, 'Car');
        },
        DEC2,
      );
      // (3,000,000 + 4,000,000 + 4,000,000) / 3 = 3,666,666; saved 22,000,000; 78,000,000 left → 22 months
      expect(goal).toMatchObject({
        saved: { minor: 22_000_000 },
        monthlySavingRate: { minor: 3_666_666, currency: 'LKR' },
        projectedDate: '2028-10-02',
        explanation: 'At Rs 36,666.66 a month you reach it in Oct 2028.',
      });
    });

    it('uses the planned percentage of the latest payday before there is history', async () => {
      const ws = await newWorkspace(users, 'percent');
      const goal = await asUser(
        ws.user,
        async (ctx) => {
          await setPlan(ctx, {
            section: 'income',
            name: 'Sample salary',
            isSalary: true,
            expectedMinor: 99_000_000,
          });
          const salary = await placeByName(ctx, 'Sample salary');
          const pay = await postTxn(ctx, {
            kind: 'income',
            date: '2026-11-25',
            lines: [
              [ws.bank, 30_000_000],
              [salary, -30_000_000],
            ],
          });
          await setPlan(ctx, {
            section: 'savings',
            mode: 'percent',
            value: 1000,
            fromAccountId: ws.bank,
            toAccountId: ws.savings,
          });
          await onTransactionsPosted(ctx, [pay]);
          await setPlan(ctx, {
            section: 'goal',
            goal: {
              name: 'Laptop',
              targetMode: 'fixed',
              targetMinor: 6_000_000,
              fundingAccountIds: [ws.savings],
            },
          });
          return goalByName(ctx, 'Laptop');
        },
        DEC2,
      );
      // 10 % of the Rs 300,000 payday (not of the expected Rs 990,000) = Rs 30,000 a month → 2 months
      expect(goal).toMatchObject({ monthlySavingRate: { minor: 3_000_000 }, projectedDate: '2027-02-02' });
    });

    it('stops counting a funding holding once it is closed', async () => {
      const ws = await newWorkspace(users, 'closedfund');
      const r = await asUser(
        ws.user,
        async (ctx) => {
          await setPlan(ctx, {
            section: 'holding',
            holding: { kind: 'manual_asset', name: 'Sample gold', manualValueMinor: 2_000_000 },
          });
          const gold = await holdingByName(ctx, 'Sample gold');
          await setPlan(ctx, {
            section: 'goal',
            goal: {
              name: 'House',
              targetMode: 'fixed',
              targetMinor: 100_000_000,
              fundingHoldingIds: [gold.id],
            },
          });
          const open = await goalByName(ctx, 'House');
          await setPlan(ctx, {
            section: 'holding',
            holding: { id: gold.id, kind: 'manual_asset', name: 'Sample gold', closed: true },
          });
          return { open, closed: await goalByName(ctx, 'House') };
        },
        DEC2,
      );
      expect([r.open.saved.minor, r.closed.saved.minor]).toStrictEqual([2_000_000, 0]);
    });

    it('says a reached goal is reached and on track', async () => {
      const ws = await newWorkspace(users, 'reached');
      const goal = await asUser(
        ws.user,
        async (ctx) => {
          await openingOf(ctx, ws.savings, 10_000_000);
          await setPlan(ctx, {
            section: 'goal',
            goal: {
              name: 'Phone',
              targetMode: 'fixed',
              targetMinor: 1_000_000,
              fundingAccountIds: [ws.savings],
              targetDate: '2026-12-31',
            },
          });
          return goalByName(ctx, 'Phone');
        },
        DEC2,
      );
      expect(goal).toMatchObject({
        progressBps: 10_000,
        projectedDate: '2026-12-02',
        onTrack: true,
        explanation: 'You have saved enough for it.',
      });
    });

    it('has no date when nothing is being saved', async () => {
      const ws = await newWorkspace(users, 'norate');
      const goal = await asUser(
        ws.user,
        async (ctx) => {
          await setPlan(ctx, {
            section: 'goal',
            goal: { name: 'Trip', targetMode: 'fixed', targetMinor: 1_000_000, targetDate: '2027-01-01' },
          });
          return goalByName(ctx, 'Trip');
        },
        DEC2,
      );
      expect(goal).toMatchObject({
        saved: { minor: 0 },
        monthlySavingRate: { minor: 0 },
        projectedDate: null,
        onTrack: false,
        explanation: 'Nothing is going toward it yet, so there is no date. Set a savings plan to get one.',
      });
    });

    it('hides archived goals', async () => {
      const ws = await newWorkspace(users, 'archived');
      const names = await asUser(ws.user, async (ctx) => {
        await setPlan(ctx, {
          section: 'goal',
          goal: { name: 'Old dream', targetMode: 'fixed', targetMinor: 100 },
        });
        const goal = await goalByName(ctx, 'Old dream');
        await setPlan(ctx, {
          section: 'goal',
          goal: { id: goal.id, name: 'Old dream', targetMode: 'fixed', archived: true },
        });
        const goals = await getGoals(ctx);
        return goals.map((g) => g.name);
      });
      expect(names).toStrictEqual([]);
    });

    it.each([
      [
        'a per-unit goal without a quantity',
        () => ({ name: 'X', targetMode: 'per_unit', unitPriceMinor: 100 }),
      ],
      ['a fixed goal without a target', () => ({ name: 'X', targetMode: 'fixed' })],
      [
        'a funding account in another currency',
        (usd: string) => ({ name: 'X', targetMode: 'fixed', targetMinor: 1, fundingAccountIds: [usd] }),
      ],
      [
        'a category as a funding account',
        (_usd: string, category: string) => ({
          name: 'X',
          targetMode: 'fixed',
          targetMinor: 1,
          fundingAccountIds: [category],
        }),
      ],
    ])('refuses %s', async (_label, build) => {
      const ws = await newWorkspace(users, 'goalbad');
      await expect(
        asUser(ws.user, async (ctx) => {
          const usd = await createAccount(ctx, { kind: 'bank', name: 'USD savings', currency: 'USD' });
          const category = await placeByName(ctx, 'Groceries');
          return setPlan(ctx, unchecked({ section: 'goal', goal: build(usd.id, category) }));
        }),
      ).rejects.toMatchObject({ code: 'invalid_input' });
    });

    it('refuses unknown goals, funding accounts and holdings as not_found', async () => {
      const ws = await newWorkspace(users, 'goalmissing');
      for (const goal of [
        { id: crypto.randomUUID(), name: 'X', targetMode: 'fixed', targetMinor: 1 },
        { name: 'X', targetMode: 'fixed', targetMinor: 1, fundingAccountIds: [crypto.randomUUID()] },
        { name: 'X', targetMode: 'fixed', targetMinor: 1, fundingHoldingIds: [crypto.randomUUID()] },
      ]) {
        // oxlint-disable-next-line eslint/no-await-in-loop -- each attempt is its own transaction
        await expect(
          asUser(ws.user, async (ctx) => setPlan(ctx, unchecked({ section: 'goal', goal }))),
        ).rejects.toMatchObject({
          code: 'not_found',
        });
      }
    });
  });

  describe('isolation', () => {
    it('another user cannot see, change, price or borrow my goals, holdings and accounts', async () => {
      const mine = await newWorkspace(users, 'iso-a');
      const theirs = await newWorkspace(users, 'iso-b');
      const refs = await asUser(mine.user, async (ctx) => {
        await setPlan(ctx, {
          section: 'holding',
          holding: { kind: 'mmf', name: 'Private fund', unitsMicro: 1 },
        });
        await setPlan(ctx, {
          section: 'goal',
          goal: { name: 'Private goal', targetMode: 'fixed', targetMinor: 1 },
        });
        return {
          fund: await holdingByName(ctx, 'Private fund'),
          goal: await goalByName(ctx, 'Private goal'),
        };
      });
      const seen = await asUser(theirs.user, async (ctx) => ({
        goals: await getGoals(ctx),
        holdings: await getHoldings(ctx),
      }));
      expect(seen).toStrictEqual({ goals: [], holdings: [] });
      for (const input of [
        {
          section: 'goal',
          goal: { id: refs.goal.id, name: 'Mine now', targetMode: 'fixed', targetMinor: 1 },
        },
        { section: 'holding', holding: { id: refs.fund.id, kind: 'mmf', name: 'Mine now' } },
        { section: 'holding_price', holdingId: refs.fund.id, priceMicro: 1, asOf: '2026-12-01' },
        {
          section: 'goal',
          goal: { name: 'Borrowed', targetMode: 'fixed', targetMinor: 1, fundingAccountIds: [mine.savings] },
        },
        {
          section: 'goal',
          goal: { name: 'Borrowed', targetMode: 'fixed', targetMinor: 1, fundingHoldingIds: [refs.fund.id] },
        },
      ]) {
        // oxlint-disable-next-line eslint/no-await-in-loop -- each attempt is its own transaction
        await expect(
          asUser(theirs.user, async (ctx) => setPlan(ctx, unchecked(input)), DEC2),
        ).rejects.toMatchObject({
          code: 'not_found',
        });
      }
    });
  });
});
