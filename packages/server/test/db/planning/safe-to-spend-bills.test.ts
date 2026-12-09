/**
 * Safe to spend's bills against Postgres (D-129), through real detection: a confirmed bill that
 * missed its date counts until it is paid, or until the following charge was due (then the series
 * reads as stopped); a bill paid today counts once, whether detection has already seen the payment
 * or not, and however it was split or tagged. Every scenario has its own synthetic user.
 *
 * The cycle runs 25 Nov - 24 Dec on Rs 250,000 of pay, with no savings or set-asides.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createAccount } from '../../../src/accounts.ts';
import type { Ctx } from '../../../src/db.ts';
import { setPlanningHooks } from '../../../src/planning/hooks.ts';
import type { PlanningHooks } from '../../../src/planning/hooks.ts';
import { getSafeToSpend, setPlan } from '../../../src/planning.ts';
import type { SafeToSpend } from '../../../src/contracts.ts';
import { asUser, deleteTestUsers } from '../helpers.ts';
import type { TestUser } from '../helpers.ts';
import { idByName, placeByName, postTxn, recordingHooks, spend } from './fixtures.ts';
import {
  at,
  confirmedMonthlyCharge,
  confirmSeries,
  HOSTING,
  LKR,
  monthlyEnding,
  payday,
  payHostingOn,
  seedCharges,
  weeklyEnding,
  workspace,
} from './safe-to-spend-kit.ts';
import type { Ws } from './safe-to-spend-kit.ts';

/** A monthly SAMPLE HOSTING series last charged 28 Oct (confirmed then, unless not), then payday. */
async function missedOn28Nov(users: TestUser[], label: string, confirm = true): Promise<Ws> {
  const ws = await workspace(users, label);
  await asUser(
    ws.user,
    async (ctx) => {
      await seedCharges(ctx, ws, { dates: monthlyEnding('2026-10-28') });
      if (confirm) await confirmSeries(ctx);
    },
    at('2026-10-28'),
  );
  await asUser(ws.user, async (ctx) => payday(ctx, ws), at('2026-11-25'));
  return ws;
}

async function readOn(ws: Ws, day: string): Promise<SafeToSpend> {
  return asUser(ws.user, getSafeToSpend, at(day));
}

/** Pay lands on 25 Nov; then, on 2 Dec, `today` runs and Safe to spend is read. */
async function onDec2(
  users: TestUser[],
  label: string,
  today: (ctx: Ctx, ws: Ws) => Promise<void>,
): Promise<SafeToSpend> {
  const ws = await workspace(users, label);
  await asUser(ws.user, async (ctx) => payday(ctx, ws), at('2026-11-25'));
  return asUser(
    ws.user,
    async (ctx) => {
      await today(ctx, ws);
      return getSafeToSpend(ctx);
    },
    at('2026-12-02'),
  );
}

describe('safe to spend: bills (D-129)', () => {
  const users: TestUser[] = [];
  let previousHooks: PlanningHooks;

  beforeAll(() => {
    previousHooks = setPlanningHooks(recordingHooks().hooks);
  });

  afterAll(async () => {
    setPlanningHooks(previousHooks);
    await deleteTestUsers(...users);
  });

  describe('a confirmed bill that missed its date', () => {
    it('counts four days late, though detection no longer expects the series', async () => {
      const ws = await missedOn28Nov(users, 'bills-late-4');
      const safe = await readOn(ws, '2026-12-02');
      // (250,000.00 - 1,299.00) over 23 days, cut to whole rupees
      expect([safe.upcomingBills, safe.today]).toStrictEqual([LKR(HOSTING), LKR(1_081_300)]);
    });

    it('still counts twenty days late', async () => {
      const ws = await missedOn28Nov(users, 'bills-late-20');
      const safe = await readOn(ws, '2026-12-18');
      // (250,000.00 - 1,299.00) over the 7 days to 25 Dec
      expect([safe.upcomingBills, safe.today]).toStrictEqual([LKR(HOSTING), LKR(3_552_800)]);
    });

    it('counts until the day its following charge was due, then reads the series as stopped', async () => {
      const ws = await missedOn28Nov(users, 'bills-stopped');
      const onFollowing = await readOn(ws, '2026-12-28');
      const after = await readOn(ws, '2026-12-29');
      expect([onFollowing.state, onFollowing.upcomingBills, onFollowing.today]).toStrictEqual([
        'payday_late',
        LKR(HOSTING),
        LKR(25_000_000 - HOSTING),
      ]);
      expect([after.state, after.upcomingBills, after.today]).toStrictEqual([
        'payday_late',
        LKR(0),
        LKR(25_000_000),
      ]);
    });

    it('counts once on the day it is paid late, and is spending from the next day', async () => {
      const ws = await missedOn28Nov(users, 'bills-paid-late');
      const [unpaid, paid] = await asUser(
        ws.user,
        async (ctx) => {
          const before = await getSafeToSpend(ctx);
          await payHostingOn('2026-12-05')(ctx, ws);
          return [before, await getSafeToSpend(ctx)] as const;
        },
        at('2026-12-05'),
      );
      const nextDay = await readOn(ws, '2026-12-06');
      // 248,701.00 over 20 days (5 Dec), then over 19 days with the bill in spending (6 Dec)
      expect([unpaid.upcomingBills, unpaid.today]).toStrictEqual([LKR(HOSTING), LKR(1_243_500)]);
      expect([paid.state, paid.overBy, paid.upcomingBills, paid.today]).toStrictEqual([
        'normal',
        null,
        LKR(HOSTING),
        LKR(1_243_500),
      ]);
      expect([nextDay.upcomingBills, nextDay.today]).toStrictEqual([LKR(0), LKR(1_308_900)]);
    });

    it('counts a weekly bill it missed, never the weeks after, and stops past the following week', async () => {
      const ws = await workspace(users, 'bills-weekly');
      await asUser(
        ws.user,
        async (ctx) => {
          await seedCharges(ctx, ws, { dates: weeklyEnding('2026-11-25') });
          await confirmSeries(ctx);
          await payday(ctx, ws);
        },
        at('2026-11-25'),
      );
      // Missed 2 Dec (two days late, past the weekly day of tolerance): only that one counts.
      const missed = await readOn(ws, '2026-12-04');
      // More than a week late (the 9 Dec charge was due too): the series reads as stopped.
      const stopped = await readOn(ws, '2026-12-10');
      expect([missed.upcomingBills, stopped.upcomingBills]).toStrictEqual([LKR(HOSTING), LKR(0)]);
    });

    it('never counts an unconfirmed series that lapses', async () => {
      const ws = await missedOn28Nov(users, 'bills-unconfirmed', false);
      const safe = await readOn(ws, '2026-12-02');
      expect([safe.upcomingBills, safe.today]).toStrictEqual([LKR(0), LKR(1_086_900)]);
    });
  });

  describe('a bill paid today counts once', () => {
    it('when detection has already seen the payment (a statement covering today)', async () => {
      // A Rs 20,000 bill on today's statement, more than the Rs 10,000 daily share.
      const safe = await onDec2(users, 'bills-seen-today', async (ctx, ws) => {
        await confirmedMonthlyCharge(ctx, ws, '2026-12-02', 2_000_000);
      });
      expect([safe.state, safe.overBy, safe.upcomingBills, safe.today]).toStrictEqual([
        'normal',
        null,
        LKR(2_000_000),
        LKR(1_000_000),
      ]);
      expect(safe.cycle?.spentToday).toStrictEqual(LKR(2_000_000));
    });

    it('when it is split with a friend, beside other spending: only the other spending is today’s', async () => {
      const safe = await onDec2(users, 'bills-split', async (ctx, ws) => {
        await confirmedMonthlyCharge(ctx, ws, '2026-11-02', 600_000);
        const friend = await createAccount(ctx, { kind: 'person', name: 'Sample Friend' });
        // A Rs 6,000 internet bill, half the friend's, and Rs 2,500 of groceries the same day.
        await postTxn(ctx, {
          kind: 'purchase',
          date: '2026-12-02',
          merchant: 'SAMPLE HOSTING',
          lines: [
            [ws.bank, -600_000],
            [ws.subscriptions, 300_000],
            [friend.id, 300_000],
          ],
        });
        await spend(ctx, {
          from: ws.bank,
          category: await placeByName(ctx, 'Groceries'),
          amount: 250_000,
          date: '2026-12-02',
          merchant: 'SAMPLE MART',
        });
      });
      // (250,000.00 - 6,000.00) over 23 days = Rs 10,608; less the Rs 2,500 of groceries
      expect([safe.state, safe.upcomingBills, safe.today]).toStrictEqual([
        'normal',
        LKR(600_000),
        LKR(810_800),
      ]);
      expect(safe.cycle?.spentToday).toStrictEqual(LKR(550_000));
    });

    it('when two bills are paid today: both count as bills, neither as today’s spending', async () => {
      const safe = await onDec2(users, 'bills-two', async (ctx, ws) => {
        await seedCharges(ctx, ws, { dates: monthlyEnding('2026-11-02') });
        await seedCharges(ctx, ws, {
          dates: monthlyEnding('2026-11-02'),
          amount: 250_000,
          merchant: 'SAMPLE STREAMING',
        });
        await confirmSeries(ctx, 'SAMPLE HOSTING');
        await confirmSeries(ctx, 'SAMPLE STREAMING');
        await payHostingOn('2026-12-02')(ctx, ws);
        await spend(ctx, {
          from: ws.bank,
          category: ws.subscriptions,
          amount: 250_000,
          date: '2026-12-02',
          merchant: 'SAMPLE STREAMING',
        });
      });
      // (250,000.00 - 3,799.00) over 23 days, cut to whole rupees
      expect([safe.state, safe.upcomingBills, safe.today]).toStrictEqual([
        'normal',
        LKR(HOSTING + 250_000),
        LKR(1_070_400),
      ]);
      expect(safe.cycle?.spentToday).toStrictEqual(LKR(HOSTING + 250_000));
    });

    it('when it is tagged to a project: it still comes off once, as the bill', async () => {
      const safe = await onDec2(users, 'bills-project', async (ctx, ws) => {
        await confirmedMonthlyCharge(ctx, ws, '2026-11-02');
        await setPlan(ctx, { section: 'project', project: { name: 'Sample office' } });
        await spend(ctx, {
          from: ws.bank,
          category: ws.subscriptions,
          amount: HOSTING,
          date: '2026-12-02',
          merchant: 'SAMPLE HOSTING',
          projectId: await idByName(ctx, 'projects', 'Sample office'),
        });
      });
      expect([safe.state, safe.upcomingBills, safe.today]).toStrictEqual([
        'normal',
        LKR(HOSTING),
        LKR(1_081_300),
      ]);
    });
  });
});
