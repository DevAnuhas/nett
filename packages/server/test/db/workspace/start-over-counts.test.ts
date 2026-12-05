/**
 * What Start over would delete, counted in things a person recognises (countStartOverThings): their
 * accounts, categories and people (never the places every owner starts with), transactions,
 * statements, texts and photos, questions and rules, their plan, investments and cash counts, and
 * alerts. Each test makes its own users.
 */
import { afterAll, describe, expect, it } from 'vitest';
import {
  NEW_OWNER_CATEGORIES,
  START_OVER_THINGS,
  countStartOverThings,
  resetWorkspace,
} from '../../../src/workspace.ts';
import type { StartOverThing, StartOverThingCounts } from '../../../src/workspace.ts';
import { asUser, createTestUser, deleteTestUsers, testSql } from '../helpers.ts';
import type { TestUser } from '../helpers.ts';
import { replay, scenarioLedger } from '../engine/scenario-kit.ts';

const NOW = new Date('2027-02-02T10:00:00+05:30');
const NOTHING = Object.fromEntries(START_OVER_THINGS.map((thing) => [thing, 0]));

async function counted(user: TestUser): Promise<StartOverThingCounts> {
  return asUser(user, async (ctx) => countStartOverThings(ctx), { readOnly: true });
}

/** Rows the owner can see in one table, optionally narrowed: what a thing that is a whole table counts. */
async function rows(user: TestUser, table: string, where = 'true'): Promise<number> {
  return asUser(
    user,
    async (ctx) => {
      const [row] = await ctx.tx.unsafe<{ n: number }[]>(
        `select count(*)::int as n from nett.${table} where ${where}`,
      );
      return row?.n ?? 0;
    },
    { readOnly: true },
  );
}

function pick(all: StartOverThingCounts, things: readonly StartOverThing[]): Record<string, number> {
  return Object.fromEntries(things.map((thing) => [thing, all[thing]]));
}

/** The id of one of the owner's places, found by a condition the test writes. */
async function placeId(owner: string, where: string): Promise<string> {
  const [row] = await testSql().unsafe<{ id: string }[]>(
    `select id from nett.accounts where owner_id = $1 and ${where} limit 1`,
    [owner],
  );
  if (row === undefined) throw new Error(`no place where ${where}`);
  return row.id;
}

async function insertedPlace(
  owner: string,
  kind: string,
  name: string,
  currency: string | null,
): Promise<string> {
  const [row] = await testSql()<{ id: string }[]>`
    insert into nett.accounts (owner_id, kind, name, currency) values (${owner}, ${kind}, ${name}, ${currency})
    returning id`;
  if (row === undefined) throw new Error('no place inserted');
  return row.id;
}

/** A receipt photo and a rule of the person's own, beside the scenario's month. */
async function addPhotoAndRule(owner: string): Promise<void> {
  await testSql()`
    insert into nett.originals (owner_id, kind, fingerprint, received_at, storage_path, via) values
      (${owner}, 'photo', ${`photo-${owner}`}, now(), ${`${owner}/receipt.jpg`}, 'test')`;
  const groceries = await placeId(owner, `kind = 'expense' and name = 'Groceries'`);
  await testSql()`
    insert into nett.rules (owner_id, match_field, match_op, pattern, action, created_via)
    values (${owner}, 'merchant', 'contains', 'SAMPLE SHOP',
            ${testSql().json({ type: 'categorize', categoryId: groceries })}, 'manual')`;
}

/** One cap, one income source, two goals, a project, an investment, a cash count and two alerts. */
async function addPlan(owner: string): Promise<void> {
  const groceries = await placeId(owner, `kind = 'expense' and name = 'Groceries'`);
  const cash = await placeId(owner, `system_role = 'cash_wallet'`);
  const salary = await insertedPlace(owner, 'income', 'Salary', null);
  const fund = await insertedPlace(owner, 'investment', 'Sample fund', 'LKR');
  await testSql()`
    insert into nett.category_caps (owner_id, category_account_id, cap_minor, currency)
    values (${owner}, ${groceries}, 2500000, 'LKR')`;
  await testSql()`
    insert into nett.income_profiles (owner_id, account_id, expected_minor, expected_day)
    values (${owner}, ${salary}, 25000000, 25)`;
  await testSql()`
    insert into nett.goals (owner_id, name, currency, target_mode, target_minor) values
      (${owner}, 'Sample goal', 'LKR', 'fixed', 100000000), (${owner}, 'Second goal', 'LKR', 'fixed', 5000000)`;
  await testSql()`insert into nett.projects (owner_id, name) values (${owner}, 'Sample project')`;
  await testSql()`
    insert into nett.holdings (owner_id, account_id, kind, name, currency, manual_value_minor, valued_on)
    values (${owner}, ${fund}, 'manual_asset', 'Sample asset', 'LKR', 100000, '2026-11-30')`;
  await testSql()`
    insert into nett.cash_counts (owner_id, account_id, counted_minor, expected_minor, gap_minor)
    values (${owner}, ${cash}, 0, 0, 0)`;
  await testSql()`
    insert into nett.notifications (owner_id, kind, title, body) values
      (${owner}, 'digest', 'Sample', 'Sample'), (${owner}, 'alert', 'Sample', 'Sample')`;
}

const LEDGER_THINGS: readonly StartOverThing[] = [
  'transaction',
  'statement',
  'text',
  'photo',
  'question',
  'rule',
];
const PLAN_THINGS: readonly StartOverThing[] = [
  'cap',
  'shared_bill',
  'income_source',
  'goal',
  'project',
  'investment',
  'cash_count',
  'alert',
];

describe('countStartOverThings', () => {
  const users: TestUser[] = [];
  afterAll(async () => {
    await deleteTestUsers(...users);
  });

  async function newOwner(label: string): Promise<TestUser> {
    const user = await createTestUser(label);
    users.push(user);
    return user;
  }

  /** Two banks, three people and a real month on the ledger (the scenarios' setup). */
  async function busyOwner(label: string): Promise<TestUser> {
    const ledger = await scenarioLedger(label);
    users.push(ledger.user);
    await replay(ledger, 'two-bank-nov-2026');
    return ledger.user;
  }

  it('counts nothing for a new owner: the places and categories every owner starts with are not theirs to lose', async () => {
    const user = await newOwner('counts-new');
    const defaults = await rows(user, 'accounts', `kind = 'expense' and system_role is null`);
    expect({ counts: await counted(user), defaults }).toStrictEqual({
      counts: NOTHING,
      defaults: NEW_OWNER_CATEGORIES,
    });
  });

  it('counts nothing right after a reset, whatever there was', async () => {
    const user = await busyOwner('counts-reset');
    await asUser(user, async (ctx) => resetWorkspace(ctx, { trackFrom: '2026-11-01' }), { now: NOW });
    await expect(counted(user)).resolves.toStrictEqual(NOTHING);
  });

  it('counts the person’s own accounts, categories and people, archived ones too', async () => {
    const user = await busyOwner('counts-places');
    await testSql()`
      insert into nett.accounts (owner_id, kind, name, currency, archived_at) values
        (${user.userId}, 'cash', 'Travel cash', 'LKR', null),
        (${user.userId}, 'wallet', 'Old wallet', 'LKR', now()),
        (${user.userId}, 'expense', 'Pets', null, null),
        (${user.userId}, 'income', 'Freelance', null, null)`;
    // Two banks, the PayPal wallet the month's purchases opened, the cash and the old wallet; two
    // categories of the person's own, Pets and the Freelance income no income source uses; three
    // people. The places every owner has are not counted.
    expect(pick(await counted(user), ['account', 'category', 'person'])).toStrictEqual({
      account: 5,
      category: 2,
      person: 3,
    });
  });

  it('counts the ledger, its statements, texts and photos, and its questions and rules', async () => {
    const user = await busyOwner('counts-ledger');
    await addPhotoAndRule(user.userId);
    const expected = {
      transaction: await rows(user, 'transactions'),
      statement: await rows(user, 'statement_imports'),
      text: await rows(user, 'originals', `kind = 'sms'`),
      photo: 1,
      question: await rows(user, 'questions'),
      rule: 1,
    };
    expect(pick(await counted(user), LEDGER_THINGS)).toStrictEqual(expected);
    // A real month: every one of these is there (the photo and the rule were added by hand).
    expect(Object.entries(expected).filter(([, n]) => n === 0)).toStrictEqual([]);
  });

  it('counts the plan, investments, cash counts and alerts', async () => {
    const user = await busyOwner('counts-plan');
    await addPlan(user.userId);
    expect(pick(await counted(user), PLAN_THINGS)).toStrictEqual({
      cap: 1,
      shared_bill: await rows(user, 'shared_bill_templates'),
      income_source: 1,
      goal: 2,
      project: 1,
      investment: 1,
      cash_count: 1,
      // The month's own alert (a question) and the two added.
      alert: await rows(user, 'notifications'),
    });
    await expect(rows(user, 'notifications')).resolves.toBe(3);
  });

  it('counts only the signed-in owner’s things', async () => {
    const busy = await busyOwner('counts-other-busy');
    const quiet = await newOwner('counts-other-quiet');
    const busyCounts = await counted(busy);
    expect(busyCounts.transaction).toBeGreaterThan(0);
    await expect(counted(quiet)).resolves.toStrictEqual(NOTHING);
  });
});
