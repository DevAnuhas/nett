/**
 * Calls out of a use-case (planning's payday hooks, the notification outbox) run in the use-case's
 * transaction and their errors propagate: a failing hook rolls the whole use-case back, so the
 * ledger never keeps a posting that planning or the outbox did not see.
 */
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createAccount } from '../../../src/accounts.ts';
import { addTransaction } from '../../../src/entries.ts';
import { ingestSms } from '../../../src/ingest.ts';
import { setPlan } from '../../../src/planning.ts';
import { DEFAULT_PLANNING_HOOKS, setPlanningHooks } from '../../../src/planning/hooks.ts';
import type { PlanningHooks } from '../../../src/planning/hooks.ts';
import { swapParsersForTests } from '../../../src/engine/parsers.ts';
import { asUser, createTestUser, deleteTestUsers, testSql } from '../helpers.ts';
import type { TestUser } from '../helpers.ts';
import { createBank, placeId } from './helpers.ts';
import { sms, testBank } from './testbank.ts';

const PAYDAY = new Date('2026-11-25T04:00:00Z');
const SALARY = { minor: 25_000_000, currency: 'LKR' };

interface Footprint {
  originals: number;
  transactions: number;
  cycles: number;
  questions: number;
  notifications: number;
}

/** Everything a use-case could have left behind, read through RLS. */
async function footprint(user: TestUser): Promise<Footprint> {
  const [row] = await asUser(
    user,
    async (ctx) => ctx.tx<{ [K in keyof Footprint]: string }[]>`
      select (select count(*) from nett.originals)::text as originals,
             (select count(*) from nett.transactions)::text as transactions,
             (select count(*) from nett.pay_cycles)::text as cycles,
             (select count(*) from nett.questions)::text as questions,
             (select count(*) from nett.notifications)::text as notifications`,
  );
  return {
    originals: Number(row?.originals),
    transactions: Number(row?.transactions),
    cycles: Number(row?.cycles),
    questions: Number(row?.questions),
    notifications: Number(row?.notifications),
  };
}

const NOTHING: Footprint = { originals: 0, transactions: 0, cycles: 0, questions: 0, notifications: 0 };

async function rejectHook(): Promise<never> {
  throw new Error('hook down');
}

interface Salaried {
  user: TestUser;
  current: string;
  salary: string;
}

async function postSalary(ws: Salaried) {
  return asUser(
    ws.user,
    async (ctx) =>
      addTransaction(ctx, {
        amount: SALARY,
        direction: 'in',
        description: 'SAMPLE EMPLOYER SALARY',
        date: '2026-11-25',
        accountId: ws.current,
        incomeAccountId: ws.salary,
      }),
    { now: PAYDAY },
  );
}

/** Rs 25,000.00 at an unknown merchant: over the push threshold, so the question is urgent. */
async function bigPurchase(user: TestUser, merchant: string) {
  return asUser(user, async (ctx) =>
    ingestSms(ctx, {
      text: sms({
        type: 'purchase',
        card: '1234',
        amount: '25,000.00',
        ccy: 'LKR',
        merchant,
        at: '2026-11-20T18:15:00+05:30',
      }),
      sender: 'TESTBANK',
      receivedAt: '2026-11-20T18:15:30+05:30',
      via: 'test',
    }),
  );
}

/**
 * A per-user failure in the outbox (other users' inserts pass). The returned callback drops it:
 * the test role owns the function but not the table, so the trigger goes with the function (cascade).
 */
async function breakOutboxFor(user: TestUser): Promise<() => Promise<void>> {
  const name = `nett_test_outbox_down_${user.userId.replaceAll('-', '')}`;
  const sql = testSql();
  await sql.unsafe(`
    create function public.${name}() returns trigger language plpgsql as $fn$
    begin
      if new.owner_id = '${user.userId}'::uuid then raise exception 'outbox down'; end if;
      return new;
    end $fn$`);
  await sql.unsafe(
    `create trigger ${name} before insert on nett.notifications for each row execute function public.${name}()`,
  );
  return async () => {
    await sql.unsafe(`drop function if exists public.${name}() cascade`);
  };
}

describe('a failing planning hook rolls back the posting that triggered it', () => {
  const users: TestUser[] = [];
  let previous: PlanningHooks;
  beforeAll(() => {
    previous = setPlanningHooks(DEFAULT_PLANNING_HOOKS);
  });
  afterEach(() => {
    setPlanningHooks(DEFAULT_PLANNING_HOOKS);
  });
  afterAll(async () => {
    setPlanningHooks(previous);
    await deleteTestUsers(...users);
  });

  /** A salaried user with a savings plan: a salary posting opens a pay cycle and asks about savings. */
  async function salaried(label: string): Promise<Salaried> {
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
        expectedMinor: SALARY.minor,
        expectedDay: 25,
      });
      await setPlan(ctx, {
        section: 'savings',
        mode: 'percent',
        value: 2000,
        fromAccountId: current.id,
        toAccountId: savings.id,
      });
      return { user, current: current.id, salary: await placeId(ctx, 'Sample Employer salary') };
    });
  }

  it('posts, opens the cycle, asks and notifies when every hook works', async () => {
    const ws = await salaried('hook-ok');
    await postSalary(ws);
    await expect(footprint(ws.user)).resolves.toStrictEqual({
      ...NOTHING,
      transactions: 1,
      cycles: 1,
      questions: 1,
      notifications: 1,
    });
  });

  it('keeps nothing when raising the savings question fails', async () => {
    const ws = await salaried('hook-question');
    setPlanningHooks({ ...DEFAULT_PLANNING_HOOKS, raiseQuestion: rejectHook });
    await expect(postSalary(ws)).rejects.toThrow('hook down');
    await expect(footprint(ws.user)).resolves.toStrictEqual(NOTHING);
  });

  it('keeps nothing (not even the question) when the payday notification fails', async () => {
    const ws = await salaried('hook-notify');
    setPlanningHooks({ ...DEFAULT_PLANNING_HOOKS, enqueueNotification: rejectHook });
    await expect(postSalary(ws)).rejects.toThrow('hook down');
    await expect(footprint(ws.user)).resolves.toStrictEqual(NOTHING);
  });
});

describe("the engine's urgent-question notification", () => {
  const users: TestUser[] = [];
  let restore: () => void;
  beforeAll(() => {
    restore = swapParsersForTests([testBank]);
  });
  afterAll(async () => {
    restore();
    await deleteTestUsers(...users);
  });

  async function cardholder(label: string): Promise<TestUser> {
    const user = await createTestUser(label);
    users.push(user);
    await createBank(user, { name: 'Test card', aliases: [{ kind: 'card_last4', value: '1234' }] });
    return user;
  }

  it('rolls the whole SMS back when the outbox insert fails', async () => {
    const user = await cardholder('outbox-down');
    const repair = await breakOutboxFor(user);
    try {
      await expect(bigPurchase(user, 'SAMPLE ELECTRONICS')).rejects.toThrow('outbox down');
    } finally {
      await repair();
    }
    await expect(footprint(user)).resolves.toStrictEqual(NOTHING);
  });

  it('never fails an SMS over control characters in the merchant (the push body drops them)', async () => {
    const user = await cardholder('outbox-ctrl');
    await expect(bigPurchase(user, 'SAMPLE\u0007ELECTRONICS\u0001')).resolves.toMatchObject({
      status: 'accepted',
    });
    const bodies = await asUser(
      user,
      async (ctx) => ctx.tx<{ body: string }[]>`select body from nett.notifications`,
    );
    expect(bodies.map((n) => n.body)).toStrictEqual([expect.stringContaining('SAMPLE ELECTRONICS')]);
  });
});
