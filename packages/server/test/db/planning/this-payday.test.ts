/**
 * Plan's "This payday" and a removed cap's Undo, from the web (the iPhone app's, parity rule
 * 4 Dec). The section reads getSafeToSpend's cycle while its savings are proposed; Move and Skip send
 * set_plan savings_decision through audited('web.set_plan'), which also closes the payday question
 * in Questions. Removing a cap sends capMinor null and Undo sends the same cap again.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createAccount } from '../../../src/accounts.ts';
import type { SafeToSpend, SetPlanInput } from '../../../src/contracts.ts';
import { DEFAULT_PLANNING_HOOKS, setPlanningHooks } from '../../../src/planning/hooks.ts';
import type { PlanningHooks } from '../../../src/planning/hooks.ts';
import { getPlan, getSafeToSpend, onTransactionsPosted, setPlan } from '../../../src/planning.ts';
import { asUser, createTestUser, deleteTestUsers } from '../helpers.ts';
import type { TestUser } from '../helpers.ts';
import { outcomes } from '../platform/outcomes.ts';
import { asWeb, webAudit } from '../web-path.ts';
import { placeByName, postTxn } from './fixtures.ts';

/** 09:30 in Colombo on 26 Nov, the day after payday. */
const NOW = new Date('2026-11-26T04:00:00Z');

async function saveOnWeb(user: TestUser, input: SetPlanInput) {
  return asWeb(user, { action: 'set_plan', detail: { section: input.section }, now: NOW }, async (ctx) =>
    setPlan(ctx, input),
  );
}

async function savingsNow(user: TestUser): Promise<NonNullable<SafeToSpend['cycle']>['savings']> {
  const safe = await asUser(user, async (ctx) => getSafeToSpend(ctx), { now: NOW });
  return safe.cycle?.savings ?? null;
}

interface Payday {
  user: TestUser;
  cycleId: string;
  current: string;
  savings: string;
}

async function paydayQuestion(p: Payday): Promise<string[]> {
  return asUser(p.user, async (ctx) => {
    const rows = await ctx.tx<{ status: string }[]>`
      select status from nett.questions where kind = 'savings_transfer'`;
    return rows.map((r) => r.status);
  });
}

describe('this payday and a cap’s Undo on the web', () => {
  const users: TestUser[] = [];
  let previousHooks: PlanningHooks;

  /** An owner whose 25 Nov salary opened a cycle proposing Rs 50,000 to savings, asked in Questions. */
  async function payday(label: string): Promise<Payday> {
    const user = await createTestUser(label);
    users.push(user);
    return asUser(
      user,
      async (ctx) => {
        const current = await createAccount(ctx, { kind: 'bank', name: 'Sample current', currency: 'LKR' });
        const savings = await createAccount(ctx, {
          kind: 'bank',
          name: 'Sample savings',
          currency: 'LKR',
          isSpendable: false,
        });
        await setPlan(ctx, { section: 'income', name: 'Sample salary', isSalary: true, expectedDay: 25 });
        await setPlan(ctx, {
          section: 'savings',
          mode: 'fixed',
          value: 5_000_000,
          fromAccountId: current.id,
          toAccountId: savings.id,
        });
        const income = await postTxn(ctx, {
          kind: 'income',
          date: '2026-11-25',
          description: 'SAMPLE EMPLOYER SALARY',
          lines: [
            [current.id, 25_000_000],
            [await placeByName(ctx, 'Sample salary'), -25_000_000],
          ],
        });
        await onTransactionsPosted(ctx, [income]);
        const [cycle] = await ctx.tx<{ id: string }[]>`select id from nett.pay_cycles`;
        if (cycle === undefined) throw new Error('no cycle opened');
        return { user, cycleId: cycle.id, current: current.id, savings: savings.id };
      },
      { now: new Date('2026-11-25T04:00:00Z') },
    );
  }

  beforeAll(() => {
    // The payday question is raised for real, so the decision has one to close.
    previousHooks = setPlanningHooks(DEFAULT_PLANNING_HOOKS);
  });

  afterAll(async () => {
    setPlanningHooks(previousHooks);
    await deleteTestUsers(...users);
  });

  it('offers the proposal while the payday question is open', async () => {
    const p = await payday('payday-offer');
    await expect(savingsNow(p.user)).resolves.toStrictEqual({
      proposed: { minor: 5_000_000, currency: 'LKR' },
      status: 'proposed',
    });
    await expect(paydayQuestion(p)).resolves.toStrictEqual(['open']);
  });

  it('move records the estimated transfer and closes the question', async () => {
    const p = await payday('payday-move');
    await saveOnWeb(p.user, { section: 'savings_decision', cycleId: p.cycleId, decision: 'confirm' });
    await expect(savingsNow(p.user)).resolves.toMatchObject({ status: 'confirmed' });
    await expect(paydayQuestion(p)).resolves.toStrictEqual(['auto_resolved']);
    const lines = await asUser(p.user, async (ctx) => {
      const rows = await ctx.tx<{ account_id: string; amount: string; state: string }[]>`
        select l.account_id, l.amount_minor::text as amount, t.state::text as state
        from nett.pay_cycles c
        join nett.transactions t on t.id = c.savings_transaction_id
        join nett.ledger_lines l on l.transaction_id = t.id
        order by l.amount_minor`;
      return [...rows];
    });
    expect(lines).toStrictEqual([
      { account_id: p.current, amount: '-5000000', state: 'estimated' },
      { account_id: p.savings, amount: '5000000', state: 'estimated' },
    ]);
    const audit = await webAudit(p.user, 'set_plan');
    expect(audit.map((a) => [a.outcome, a.detail])).toStrictEqual([['ok', { section: 'savings_decision' }]]);
  });

  it('skip moves nothing and closes the question', async () => {
    const p = await payday('payday-skip');
    await saveOnWeb(p.user, { section: 'savings_decision', cycleId: p.cycleId, decision: 'skip' });
    await expect(savingsNow(p.user)).resolves.toMatchObject({ status: 'skipped' });
    await expect(paydayQuestion(p)).resolves.toStrictEqual(['auto_resolved']);
    const transfers = await asUser(p.user, async (ctx) => {
      const rows = await ctx.tx<{ id: string }[]>`
        select savings_transaction_id as id from nett.pay_cycles where savings_transaction_id is not null`;
      return rows.length;
    });
    expect(transfers).toBe(0);
  });

  it('refuses Skip on a page left open after the money moved, and audits the refusal', async () => {
    const p = await payday('payday-stale');
    await saveOnWeb(p.user, { section: 'savings_decision', cycleId: p.cycleId, decision: 'confirm' });
    await expect(
      outcomes([saveOnWeb(p.user, { section: 'savings_decision', cycleId: p.cycleId, decision: 'skip' })]),
    ).resolves.toStrictEqual(['conflict']);
    const audit = await webAudit(p.user, 'set_plan');
    expect(audit.map((a) => [a.outcome, a.detail.error])).toStrictEqual([
      ['ok', undefined],
      ['error', 'conflict'],
    ]);
    await expect(savingsNow(p.user)).resolves.toMatchObject({ status: 'confirmed' });
  });

  it('moves once on a double click and a retry: one transfer, the question closed once', async () => {
    const p = await payday('payday-twice');
    const move: SetPlanInput = { section: 'savings_decision', cycleId: p.cycleId, decision: 'confirm' };
    // Two clicks racing each other, then a retry after both have landed.
    await Promise.all([saveOnWeb(p.user, move), saveOnWeb(p.user, move)]);
    await saveOnWeb(p.user, move);
    const transfers = await asUser(p.user, async (ctx) => {
      const rows = await ctx.tx<{ amount: string }[]>`
        select l.amount_minor::text as amount
        from nett.transactions t join nett.ledger_lines l on l.transaction_id = t.id
        where t.kind = 'transfer' and l.amount_minor > 0`;
      return rows.map((r) => r.amount);
    });
    expect(transfers).toStrictEqual(['5000000']);
    await expect(paydayQuestion(p)).resolves.toStrictEqual(['auto_resolved']);
    const audit = await webAudit(p.user, 'set_plan');
    expect(audit.map((a) => a.outcome)).toStrictEqual(['ok', 'ok', 'ok']);
  });

  it('skips once on a double click: nothing moves and the question closes once', async () => {
    const p = await payday('payday-skip-twice');
    const skip: SetPlanInput = { section: 'savings_decision', cycleId: p.cycleId, decision: 'skip' };
    await Promise.all([saveOnWeb(p.user, skip), saveOnWeb(p.user, skip)]);
    await expect(savingsNow(p.user)).resolves.toMatchObject({ status: 'skipped' });
    await expect(paydayQuestion(p)).resolves.toStrictEqual(['auto_resolved']);
    const transfers = await asUser(p.user, async (ctx) => {
      const rows = await ctx.tx<{ n: number }[]>`
        select count(*)::integer as n from nett.transactions where kind = 'transfer'`;
      return rows[0]?.n;
    });
    expect(transfers).toBe(0);
  });

  it('refuses another owner’s cycle as not found, and their question stays open', async () => {
    const p = await payday('payday-mine');
    const stranger = await createTestUser('payday-stranger');
    users.push(stranger);
    await expect(
      outcomes([
        saveOnWeb(stranger, { section: 'savings_decision', cycleId: p.cycleId, decision: 'confirm' }),
      ]),
    ).resolves.toStrictEqual(['not_found']);
    await expect(savingsNow(p.user)).resolves.toMatchObject({ status: 'proposed' });
    await expect(paydayQuestion(p)).resolves.toStrictEqual(['open']);
  });

  it('removes a cap, and Undo sets the same cap again', async () => {
    const user = await createTestUser('cap-undo');
    users.push(user);
    const groceries = await asUser(user, async (ctx) => placeByName(ctx, 'Groceries'));
    await saveOnWeb(user, { section: 'cap', categoryId: groceries, capMinor: 4_000_000 });
    const removed = await saveOnWeb(user, { section: 'cap', categoryId: groceries, capMinor: null });
    expect(removed.caps).toStrictEqual([]);
    await saveOnWeb(user, { section: 'cap', categoryId: groceries, capMinor: 4_000_000 });
    const plan = await asUser(user, async (ctx) => getPlan(ctx), { now: NOW });
    expect(plan.caps.map((c) => [c.categoryId, c.name, c.cap])).toStrictEqual([
      [groceries, 'Groceries', { minor: 4_000_000, currency: 'LKR' }],
    ]);
    const audit = await webAudit(user, 'set_plan');
    expect(audit.map((a) => a.outcome)).toStrictEqual(['ok', 'ok', 'ok']);
  });
});
