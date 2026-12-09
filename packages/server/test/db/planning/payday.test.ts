/**
 * Payday: income landing → pay cycle → savings proposal → decision → Safe to spend (§5.8).
 * Every test gets its own workspace (user): cycles are per owner and order-sensitive.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createAccount } from '../../../src/accounts.ts';
import type { SafeToSpend } from '../../../src/contracts.ts';
import type { Ctx } from '../../../src/db.ts';
import type { NotificationInput } from '../../../src/notify.ts';
import { setPlanningHooks } from '../../../src/planning/hooks.ts';
import type { PlanningHooks } from '../../../src/planning/hooks.ts';
import {
  applySavingsDecision,
  getSafeToSpend,
  onTransactionsPosted,
  setPlan,
} from '../../../src/planning.ts';
import { asUser, createTestUser, deleteTestUsers } from '../helpers.ts';
import type { TestUser } from '../helpers.ts';
import { placeByName, placeByRole, postTxn, recordingHooks, spend } from './fixtures.ts';
import type { RecordedQuestion, Recorder } from './fixtures.ts';

/** 09:30 in Colombo on the given day. */
const at = (day: string) => ({ now: new Date(`${day}T04:00:00Z`) });

interface Workspace {
  user: TestUser;
  current: string;
  savings: string;
  salary: string;
  groceries: string;
  eatingOut: string;
}

interface CycleRow {
  id: string;
  starts_on: string;
  ends_on: string;
  income_transaction_id: string | null;
  income_minor: string;
  savings_proposed_minor: string;
  savings_status: string;
  savings_transaction_id: string | null;
}

async function cycles(ctx: Ctx): Promise<CycleRow[]> {
  const rows = await ctx.tx<CycleRow[]>`
    select id, starts_on::text, ends_on::text, income_transaction_id, income_minor::text,
           savings_proposed_minor::text, savings_status, savings_transaction_id
    from nett.pay_cycles order by starts_on`;
  return [...rows];
}

function nth(rows: readonly CycleRow[], index: number): CycleRow {
  const row = rows[index];
  if (!row) throw new Error(`no cycle #${index}`);
  return row;
}

async function salary(ctx: Ctx, ws: Workspace, date: string, amount = 25_000_000): Promise<string> {
  return postTxn(ctx, {
    kind: 'income',
    date,
    description: 'SAMPLE EMPLOYER SALARY',
    lines: [
      [ws.current, amount],
      [ws.salary, -amount],
    ],
  });
}

/** A user with a current account, a savings account, a salary on the 25th and 20 % savings. */
async function workspace(
  users: TestUser[],
  label: string,
  opts: { savingsPlan?: boolean } = {},
): Promise<Workspace> {
  const user = await createTestUser(label);
  users.push(user);
  return asUser(user, async (ctx) => {
    const current = await createAccount(ctx, { kind: 'bank', name: 'Sample current', currency: 'LKR' });
    const savings = await createAccount(ctx, {
      kind: 'bank',
      name: 'Sample savings',
      currency: 'LKR',
      isSpendable: false,
    });
    await setPlan(ctx, {
      section: 'income',
      name: 'Sample Employer salary',
      isSalary: true,
      expectedMinor: 25_000_000,
      expectedDay: 25,
    });
    if (opts.savingsPlan !== false) {
      await setPlan(ctx, {
        section: 'savings',
        mode: 'percent',
        value: 2000,
        fromAccountId: current.id,
        toAccountId: savings.id,
      });
    }
    await setPlan(ctx, { section: 'reserved', amountMinor: 4_000_000 });
    return {
      user,
      current: current.id,
      savings: savings.id,
      salary: await placeByName(ctx, 'Sample Employer salary'),
      groceries: await placeByName(ctx, 'Groceries'),
      eatingOut: await placeByName(ctx, 'Eating out'),
    };
  });
}

/** A workspace whose 25 Nov salary has opened a cycle with a proposal. */
async function proposedCycle(users: TestUser[], label: string): Promise<{ ws: Workspace; cycleId: string }> {
  const ws = await workspace(users, label);
  const found = await asUser(
    ws.user,
    async (ctx) => {
      await onTransactionsPosted(ctx, [await salary(ctx, ws, '2026-11-25')]);
      return cycles(ctx);
    },
    at('2026-11-25'),
  );
  return { ws, cycleId: nth(found, 0).id };
}

interface Journey {
  ws: Workspace;
  income1: string;
  income2: string;
  cycle1: CycleRow;
  afterPayday: CycleRow[];
  questions: RecordedQuestion[];
  notifications: NotificationInput[];
  confirm: { first: string | null; again: string | null };
  transfer: { txn: unknown[]; lines: unknown[] };
  final: CycleRow[];
  dec2: SafeToSpend;
  nov10: SafeToSpend;
}

/** J7 end to end: two paydays, a skip, a confirm, personal + project spending, an asset sale. */
async function runJourney(users: TestUser[], recorder: Recorder): Promise<Journey> {
  const ws = await workspace(users, 'j7');
  const refs = await asUser(ws.user, async (ctx) => {
    await setPlan(ctx, { section: 'project', project: { name: 'Kitchen', budgetMinor: 50_000_000 } });
    const project = await ctx.tx<{ id: string }[]>`select id from nett.projects where name = 'Kitchen'`;
    return {
      opening: await placeByRole(ctx, 'opening_balances'),
      asset: await placeByRole(ctx, 'asset_sales'),
      kitchen: project[0]?.id ?? null,
    };
  });
  // October: opening balance, first salary → cycle 1 (proposed), then skipped.
  const income1 = await asUser(
    ws.user,
    async (ctx) => {
      await postTxn(ctx, {
        kind: 'opening_balance',
        date: '2026-10-01',
        lines: [
          [ws.current, 10_000_000],
          [refs.opening, -10_000_000],
        ],
      });
      const id = await salary(ctx, ws, '2026-10-25');
      await onTransactionsPosted(ctx, [id]);
      return id;
    },
    at('2026-10-25'),
  );
  const cycle1 = nth(await asUser(ws.user, cycles), 0);
  await asUser(
    ws.user,
    async (ctx) => applySavingsDecision(ctx, { cycleId: cycle1.id, decision: 'skip' }),
    at('2026-10-25'),
  );
  await asUser(ws.user, async (ctx) => {
    await spend(ctx, { from: ws.current, category: ws.groceries, amount: 3_000_000, date: '2026-11-01' });
    await spend(ctx, { from: ws.current, category: ws.eatingOut, amount: 500_000, date: '2026-11-10' });
  });
  // 25 November: second salary (seen twice: SMS, then statement) → cycle 2.
  const income2 = await asUser(
    ws.user,
    async (ctx) => {
      const id = await salary(ctx, ws, '2026-11-25');
      await onTransactionsPosted(ctx, [id]);
      await onTransactionsPosted(ctx, [id]);
      return id;
    },
    at('2026-11-25'),
  );
  const afterPayday = await asUser(ws.user, cycles);
  const cycle2 = nth(afterPayday, 1);
  const confirm = await asUser(
    ws.user,
    async (ctx) => {
      const first = await applySavingsDecision(ctx, { cycleId: cycle2.id, decision: 'confirm' });
      const again = await applySavingsDecision(ctx, { cycleId: cycle2.id, decision: 'confirm' });
      return { first: first.transactionId, again: again.transactionId };
    },
    at('2026-11-25'),
  );
  const transfer = await asUser(ws.user, async (ctx) => {
    const txn =
      await ctx.tx`select kind, state, purchase_date::text from nett.transactions where id = ${confirm.first}`;
    const lines = await ctx.tx`
      select account_id, amount_minor::text as amount, clear_state from nett.ledger_lines
      where transaction_id = ${confirm.first} order by amount_minor`;
    return { txn: [...txn], lines: [...lines] };
  });
  // Cycle 2: personal groceries, a project purchase (excluded), an asset sale (never income), lunch today.
  await asUser(ws.user, async (ctx) => {
    await spend(ctx, { from: ws.current, category: ws.groceries, amount: 1_200_000, date: '2026-11-26' });
    await spend(ctx, {
      from: ws.current,
      category: ws.groceries,
      amount: 8_000_000,
      date: '2026-11-27',
      projectId: refs.kitchen,
    });
    const sale = await postTxn(ctx, {
      kind: 'asset_sale',
      date: '2026-11-28',
      description: 'CAR SALE',
      lines: [
        [ws.current, 30_000_000],
        [refs.asset, -30_000_000],
      ],
    });
    await onTransactionsPosted(ctx, [sale]);
    await spend(ctx, { from: ws.current, category: ws.eatingOut, amount: 250_000, date: '2026-12-02' });
  });
  return {
    ws,
    income1,
    income2,
    cycle1,
    afterPayday,
    questions: recorder.questions.filter((q) => q.draft.dedupeKey === `cycle:${cycle2.id}:savings_transfer`),
    notifications: recorder.notifications.filter((n) => n.dedupeKey === `payday:${cycle2.id}`),
    confirm,
    transfer,
    final: await asUser(ws.user, cycles),
    dec2: await asUser(ws.user, getSafeToSpend, at('2026-12-02')),
    nov10: await asUser(ws.user, getSafeToSpend, at('2026-11-10')),
  };
}

describe('payday', () => {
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

  describe('journey J7: income lands → cycle → savings → Safe to spend', () => {
    let j: Journey;

    beforeAll(async () => {
      j = await runJourney(users, recorder);
    });

    it('opens cycle 1 on the October salary with a 20 % proposal', () => {
      expect(j.cycle1).toMatchObject({
        starts_on: '2026-10-25',
        ends_on: '2026-11-24',
        income_transaction_id: j.income1,
        income_minor: '25000000',
        savings_proposed_minor: '5000000',
        savings_status: 'proposed',
      });
    });

    it('opens exactly one more cycle for the November salary, even when posted twice', () => {
      expect(j.afterPayday).toHaveLength(2);
      expect(j.afterPayday[1]).toMatchObject({
        starts_on: '2026-11-25',
        ends_on: '2026-12-24',
        income_transaction_id: j.income2,
        savings_proposed_minor: '5000000',
        savings_status: 'proposed',
      });
    });

    it('asks once whether to move the savings, best guess first', () => {
      expect(j.questions).toHaveLength(1);
      expect(j.questions[0]?.transactionId).toBe(j.income2);
      expect(j.questions[0]?.draft).toMatchObject({
        kind: 'savings_transfer',
        prompt: 'Payday: Rs 250,000.00 on 25 Nov. Move Rs 50,000.00 to Sample savings first?',
        bestOptionId: 'a',
        urgent: false,
        context: { incomeTransactionId: j.income2, fromAccountId: j.ws.current, toAccountId: j.ws.savings },
      });
    });

    it('sends one payday notification that links to the question', () => {
      expect(j.notifications).toStrictEqual([
        {
          kind: 'payday',
          title: 'Payday',
          body: 'Rs 250,000.00 landed. Move Rs 50,000.00 to savings first?',
          url: `/questions?q=${j.questions[0]?.id}`,
          dedupeKey: `payday:${j.afterPayday[1]?.id}`,
        },
      ]);
    });

    it('confirming records an estimated transfer with both lines pending, once', () => {
      expect(j.confirm.again).toBe(j.confirm.first);
      expect(j.transfer.txn).toStrictEqual([
        { kind: 'transfer', state: 'estimated', purchase_date: '2026-11-25' },
      ]);
      expect(j.transfer.lines).toStrictEqual([
        { account_id: j.ws.current, amount: '-5000000', clear_state: 'pending' },
        { account_id: j.ws.savings, amount: '5000000', clear_state: 'pending' },
      ]);
    });

    it('marks cycle 1 skipped and cycle 2 confirmed; the asset sale opened nothing', () => {
      expect(j.final.map((c) => [c.starts_on, c.savings_status, c.savings_transaction_id])).toStrictEqual([
        ['2026-10-25', 'skipped', null],
        ['2026-11-25', 'confirmed', j.confirm.first],
      ]);
    });

    it('safe to spend on 2 Dec runs on cycle 2 without the project spending', () => {
      // pay left 250,000 − 50,000 − 40,000 − 12,000 spent before today = 148,000, under the
      // spending accounts' 723,000 at the start of the day; 23 days left
      // daily = 14,800,000 / 23 = 643,478.2…, cut to whole rupees = 643,400; today = 643,400 − 250,000
      expect(j.dec2).toStrictEqual({
        today: { minor: 393_400, currency: 'LKR' },
        overBy: null,
        cycle: {
          id: j.afterPayday[1]?.id,
          startsOn: '2026-11-25',
          endsOn: '2026-12-24',
          daysLeft: 23,
          income: { minor: 25_000_000, currency: 'LKR' },
          savings: { proposed: { minor: 5_000_000, currency: 'LKR' }, status: 'confirmed' },
          reserved: { minor: 4_000_000, currency: 'LKR' },
          spentPersonal: { minor: 1_450_000, currency: 'LKR' },
          spentToday: { minor: 250_000, currency: 'LKR' },
          remaining: { minor: 14_550_000, currency: 'LKR' },
        },
        provisional: false,
        spendableBalance: { minor: 72_050_000, currency: 'LKR' },
        explanation:
          'Rs 6,434 a day until 24 Dec: Rs 148,000.00 left after savings and set-asides, over 23 days.',
        state: 'normal',
        upcomingBills: { minor: 0, currency: 'LKR' },
      });
    });

    it('the same ledger on 10 Nov runs on cycle 1: skipped savings, its own days and spending', () => {
      // pool 250,000 − 0 − 40,000 = 210,000; spent before today 30,000; 15 days left → 12,000 a day
      expect(j.nov10.cycle).toMatchObject({
        id: j.cycle1.id,
        endsOn: '2026-11-24',
        daysLeft: 15,
        savings: { proposed: { minor: 5_000_000, currency: 'LKR' }, status: 'skipped' },
        spentPersonal: { minor: 3_500_000, currency: 'LKR' },
      });
      expect(j.nov10.today).toStrictEqual({ minor: 700_000, currency: 'LKR' });
      expect(j.nov10.cycle?.id).not.toBe(j.dec2.cycle?.id);
    });
  });

  describe('income landing', () => {
    it('is a cheap no-op for non-income transactions and empty lists', async () => {
      const ws = await workspace(users, 'noop');
      const found = await asUser(
        ws.user,
        async (ctx) => {
          const purchase = await spend(ctx, {
            from: ws.current,
            category: ws.groceries,
            amount: 1000,
            date: '2026-12-01',
          });
          const transfer = await postTxn(ctx, {
            kind: 'transfer',
            date: '2026-12-01',
            lines: [
              [ws.current, -500],
              [ws.savings, 500],
            ],
          });
          await onTransactionsPosted(ctx, []);
          await onTransactionsPosted(ctx, [purchase, transfer]);
          return cycles(ctx);
        },
        at('2026-12-02'),
      );
      expect(found).toStrictEqual([]);
    });

    it('the database refuses a second cycle for the same income transaction', async () => {
      const { ws, cycleId } = await proposedCycle(users, 'unique');
      await expect(
        asUser(ws.user, async (ctx) => {
          await ctx.tx`
            insert into nett.pay_cycles (starts_on, ends_on, income_transaction_id, income_minor, currency)
            select starts_on + 30, ends_on + 30, income_transaction_id, income_minor, currency
            from nett.pay_cycles where id = ${cycleId}`;
        }),
      ).rejects.toMatchObject({ code: '23505' });
    });

    it('rejects ids that are not ids', async () => {
      const ws = await workspace(users, 'badid');
      await expect(asUser(ws.user, async (ctx) => onTransactionsPosted(ctx, ['nope']))).rejects.toMatchObject(
        {
          code: 'invalid_input',
        },
      );
    });

    it('never treats an asset sale as income, even when misfiled against an income place', async () => {
      const ws = await workspace(users, 'asset');
      const found = await asUser(
        ws.user,
        async (ctx) => {
          const asset = await placeByRole(ctx, 'asset_sales');
          const sale = await postTxn(ctx, {
            kind: 'asset_sale',
            date: '2026-11-25',
            lines: [
              [ws.current, 30_000_000],
              [asset, -30_000_000],
            ],
          });
          const misfiled = await postTxn(ctx, {
            kind: 'asset_sale',
            date: '2026-11-25',
            lines: [
              [ws.current, 25_000_000],
              [ws.salary, -25_000_000],
            ],
          });
          await onTransactionsPosted(ctx, [sale, misfiled]);
          return cycles(ctx);
        },
        at('2026-11-25'),
      );
      expect(found).toStrictEqual([]);
    });

    it('ignores non-salary sources, interest and void income', async () => {
      const ws = await workspace(users, 'nonsalary');
      const found = await asUser(
        ws.user,
        async (ctx) => {
          await setPlan(ctx, { section: 'income', name: 'Freelance', isSalary: false });
          const freelance = await placeByName(ctx, 'Freelance');
          const interest = await placeByRole(ctx, 'interest');
          const a = await postTxn(ctx, {
            kind: 'income',
            date: '2026-11-25',
            lines: [
              [ws.current, 25_000_000],
              [freelance, -25_000_000],
            ],
          });
          const b = await postTxn(ctx, {
            kind: 'interest',
            date: '2026-11-25',
            lines: [
              [ws.current, 25_000_000],
              [interest, -25_000_000],
            ],
          });
          const c = await postTxn(ctx, {
            kind: 'income',
            state: 'void',
            date: '2026-11-25',
            lines: [
              [ws.current, 25_000_000],
              [ws.salary, -25_000_000],
            ],
          });
          await onTransactionsPosted(ctx, [a, b, c]);
          return cycles(ctx);
        },
        at('2026-11-25'),
      );
      expect(found).toStrictEqual([]);
    });

    it('recognises salary filed under Other income by payer pattern or expected amount ±15 %', async () => {
      const ws = await workspace(users, 'fallback');
      const r = await asUser(
        ws.user,
        async (ctx) => {
          await setPlan(ctx, {
            section: 'income',
            accountId: ws.salary,
            isSalary: true,
            payerPattern: 'sample employer',
          });
          const other = await placeByRole(ctx, 'other_income');
          const deposit = async (date: string, amount: number, description: string) =>
            postTxn(ctx, {
              kind: 'income',
              date,
              description,
              lines: [
                [ws.current, amount],
                [other, -amount],
              ],
            });
          const far = await deposit('2026-09-25', 29_000_000, 'DEPOSIT');
          const byAmount = await deposit('2026-10-25', 28_750_000, 'DEPOSIT');
          const byPattern = await deposit('2026-11-25', 100_000, 'CEFT SAMPLE EMPLOYER PVT');
          await onTransactionsPosted(ctx, [far, byAmount, byPattern]);
          return { found: await cycles(ctx), byAmount, byPattern };
        },
        at('2026-12-02'),
      );
      expect(r.found.map((c) => c.income_transaction_id)).toStrictEqual([r.byAmount, r.byPattern]);
    });

    it('opens one cycle per payday: a credit within 10 days does not, one later does and ends the previous', async () => {
      const ws = await workspace(users, 'tenday');
      const found = await asUser(
        ws.user,
        async (ctx) => {
          await setPlan(ctx, { section: 'income', accountId: ws.salary, isSalary: true, expectedDay: null });
          const first = await salary(ctx, ws, '2026-11-01');
          const repeat = await salary(ctx, ws, '2026-11-10', 1_000_000);
          await onTransactionsPosted(ctx, [first, repeat]);
          await onTransactionsPosted(ctx, [await salary(ctx, ws, '2026-11-11')]);
          return cycles(ctx);
        },
        at('2026-11-11'),
      );
      expect(found.map((c) => [c.starts_on, c.ends_on])).toStrictEqual([
        ['2026-11-01', '2026-11-10'],
        ['2026-11-11', '2026-12-10'],
      ]);
    });

    it('uses the default cycle length when the salary has no expected day', async () => {
      const ws = await workspace(users, 'default');
      const found = await asUser(
        ws.user,
        async (ctx) => {
          await setPlan(ctx, { section: 'income', accountId: ws.salary, isSalary: true, expectedDay: null });
          await onTransactionsPosted(ctx, [await salary(ctx, ws, '2026-11-03')]);
          return cycles(ctx);
        },
        at('2026-11-03'),
      );
      expect(found.map((c) => c.ends_on)).toStrictEqual(['2026-12-02']);
    });

    it('back-fills cycles from imported history without asking, and never reopens the past', async () => {
      const ws = await workspace(users, 'history');
      const found = await asUser(
        ws.user,
        async (ctx) => {
          await onTransactionsPosted(ctx, [
            await salary(ctx, ws, '2026-08-25'),
            await salary(ctx, ws, '2026-09-25'),
          ]);
          await onTransactionsPosted(ctx, [await salary(ctx, ws, '2026-07-25')]);
          return cycles(ctx);
        },
        at('2026-12-02'),
      );
      expect(found.map((c) => [c.starts_on, c.savings_status])).toStrictEqual([
        ['2026-08-25', 'none'],
        ['2026-09-25', 'none'],
      ]);
      const keys = new Set(found.map((c) => `cycle:${c.id}:savings_transfer`));
      expect(recorder.questions.filter((q) => keys.has(q.draft.dedupeKey))).toStrictEqual([]);
    });

    it('opens the cycle without a proposal when there is no savings plan', async () => {
      const ws = await workspace(users, 'noplan', { savingsPlan: false });
      const found = await asUser(
        ws.user,
        async (ctx) => {
          await onTransactionsPosted(ctx, [await salary(ctx, ws, '2026-11-25')]);
          return cycles(ctx);
        },
        at('2026-11-25'),
      );
      expect(found).toMatchObject([{ savings_status: 'none', savings_proposed_minor: '0' }]);
      const key = `cycle:${nth(found, 0).id}:savings_transfer`;
      expect(recorder.questions.filter((q) => q.draft.dedupeKey === key)).toStrictEqual([]);
    });
  });

  describe('applySavingsDecision', () => {
    it('skips idempotently and can still confirm after a skip', async () => {
      const { ws, cycleId } = await proposedCycle(users, 'skip');
      const r = await asUser(
        ws.user,
        async (ctx) => {
          const skip1 = await applySavingsDecision(ctx, { cycleId, decision: 'skip' });
          const skip2 = await applySavingsDecision(ctx, { cycleId, decision: 'skip' });
          const confirm = await applySavingsDecision(ctx, { cycleId, decision: 'confirm' });
          return { skip1, skip2, confirm, found: await cycles(ctx) };
        },
        at('2026-11-26'),
      );
      expect([r.skip1, r.skip2]).toStrictEqual([{ transactionId: null }, { transactionId: null }]);
      expect(r.found[0]).toMatchObject({
        savings_status: 'confirmed',
        savings_transaction_id: r.confirm.transactionId,
      });
    });

    it('refuses to skip once the money moved', async () => {
      const { ws, cycleId } = await proposedCycle(users, 'skip-after');
      await asUser(
        ws.user,
        async (ctx) => applySavingsDecision(ctx, { cycleId, decision: 'confirm' }),
        at('2026-11-25'),
      );
      await expect(
        asUser(ws.user, async (ctx) => applySavingsDecision(ctx, { cycleId, decision: 'skip' })),
      ).rejects.toMatchObject({ code: 'conflict' });
    });

    it('moves a custom amount and records it as the cycle’s savings', async () => {
      const { ws, cycleId } = await proposedCycle(users, 'custom');
      const r = await asUser(
        ws.user,
        async (ctx) => {
          const { transactionId } = await applySavingsDecision(ctx, {
            cycleId,
            decision: 'confirm',
            amountMinor: 7_500_000,
          });
          const lines = await ctx.tx<{ amount: string }[]>`
            select amount_minor::text as amount from nett.ledger_lines where transaction_id = ${transactionId} order by amount_minor`;
          return { lines: [...lines], found: await cycles(ctx), sts: await getSafeToSpend(ctx) };
        },
        at('2026-11-25'),
      );
      expect(r.lines).toStrictEqual([{ amount: '-7500000' }, { amount: '7500000' }]);
      expect(r.found[0]).toMatchObject({ savings_proposed_minor: '7500000', savings_status: 'confirmed' });
      expect(r.sts.cycle?.savings).toStrictEqual({
        proposed: { minor: 7_500_000, currency: 'LKR' },
        status: 'confirmed',
      });
    });

    it('asks for an amount when nothing was proposed, and for accounts when the plan has none', async () => {
      const ws = await workspace(users, 'noamount', { savingsPlan: false });
      const cycleId = await asUser(
        ws.user,
        async (ctx) => {
          await onTransactionsPosted(ctx, [await salary(ctx, ws, '2026-11-25')]);
          return nth(await cycles(ctx), 0).id;
        },
        at('2026-11-25'),
      );
      await expect(
        asUser(ws.user, async (ctx) => applySavingsDecision(ctx, { cycleId, decision: 'confirm' })),
      ).rejects.toThrow('Say how much to move to savings (amountMinor).');
      await expect(
        asUser(ws.user, async (ctx) =>
          applySavingsDecision(ctx, { cycleId, decision: 'confirm', amountMinor: 100 }),
        ),
      ).rejects.toThrow('Choose where savings move from and to first (Plan → Savings).');
    });

    it('closes the open payday question when decided through set_plan', async () => {
      const { ws, cycleId } = await proposedCycle(users, 'setplan');
      const status = await asUser(
        ws.user,
        async (ctx) => {
          await ctx.tx`
            insert into nett.questions (kind, prompt, options, dedupe_key)
            values ('savings_transfer', 'Payday?', '[]'::jsonb, ${`cycle:${cycleId}:savings_transfer`})`;
          await setPlan(ctx, { section: 'savings_decision', cycleId, decision: 'skip' });
          const rows = await ctx.tx<{ status: string }[]>`
            select status from nett.questions where dedupe_key = ${`cycle:${cycleId}:savings_transfer`}`;
          return [...rows];
        },
        at('2026-11-25'),
      );
      expect(status).toStrictEqual([{ status: 'auto_resolved' }]);
    });

    it('is not_found for an unknown cycle', async () => {
      const ws = await workspace(users, 'unknown');
      await expect(
        asUser(ws.user, async (ctx) =>
          applySavingsDecision(ctx, { cycleId: crypto.randomUUID(), decision: 'skip' }),
        ),
      ).rejects.toMatchObject({ code: 'not_found' });
    });
  });

  describe('isolation', () => {
    it('another user cannot open cycles from my transactions or decide my savings', async () => {
      const { ws, cycleId } = await proposedCycle(users, 'iso-a');
      const stranger = await workspace(users, 'iso-b');
      const mineLater = await asUser(ws.user, async (ctx) => salary(ctx, ws, '2026-12-25'), at('2026-12-25'));
      const strangerCycles = await asUser(
        stranger.user,
        async (ctx) => {
          await onTransactionsPosted(ctx, [mineLater]);
          return cycles(ctx);
        },
        at('2026-12-25'),
      );
      expect(strangerCycles).toStrictEqual([]);
      await expect(asUser(ws.user, cycles)).resolves.toHaveLength(1);
      await expect(
        asUser(stranger.user, async (ctx) => applySavingsDecision(ctx, { cycleId, decision: 'confirm' })),
      ).rejects.toMatchObject({ code: 'not_found' });
      await expect(
        asUser(stranger.user, async (ctx) =>
          setPlan(ctx, { section: 'savings_decision', cycleId, decision: 'skip' }),
        ),
      ).rejects.toMatchObject({ code: 'not_found' });
    });
  });
});
