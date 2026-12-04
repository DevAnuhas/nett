/**
 * Review-25 of the refile ranking fix (src/refile-rule.ts), against the database. Refile runs
 * switched on (`features: { refile: true }`), as in refile-ranking.test.ts.
 *
 *   D1  a broad rule's copy: refiling one "Sample bakery" spend re-files the owner's other "SAMPLE"
 *       spends (fails on 99f590c);
 *   D2  a bounded rule's copy: the preview and the reply read like an unbounded rule (fails);
 *   D3  the rule saved is older than the rule it must beat when that rule appeared while the
 *       refile waited for its lock: created_at is the transaction's start (fails);
 *   D4  the choice moves under the lock three times: 409, nothing written (passes; was untested);
 *   D5  two refiles that copy the same rule, made to overlap: saved once, reused once (passes);
 *   D6  Undo of a copied rule that got hits since, and of the refile that reused it (passes).
 *
 * The races are deterministic: a rival connection, outside the API's pool, holds the advisory
 * key(s) the refile will take, waits until the refile is blocked on one, changes the rules, then
 * lets go. Each test seeds its own user. Synthetic data only.
 */
// oxlint-disable-next-line import/no-nodejs-modules -- tests run in Node; a real wait while the refile reaches its lock
import { setTimeout as sleep } from 'node:timers/promises';
import { afterAll, describe, expect, it } from 'vitest';
import { classify } from '@nett/core/rules/index.ts';
import type { ClassifySubject } from '@nett/core/rules/index.ts';
import type { Rule } from '@nett/core/types.ts';
import { createDb } from '@nett/server/db.ts';
import type { Sql } from '@nett/server/db.ts';
import { ruleFromRow } from '@nett/server/engine/context.ts';
import type { RuleDbRow } from '@nett/server/engine/context.ts';
import { refileRuleKey } from '../../src/refile-rule.ts';
import type { RefileRuleShape } from '../../src/refile-rule.ts';
import { TEST_DATABASE_URL, deleteTestUsers, testSql } from '../../../server/test/db/helpers.ts';
import type { TestUser } from '../../../server/test/db/helpers.ts';
import { appApi, errorCode, field, items, text, tickingClock } from './kit.ts';
import type { Api, Reply } from './kit.ts';
import { API_START, seedLightUser } from './seed.ts';
import type { Seeded } from './seed.ts';

interface Setup {
  seeded: Seeded;
  api: Api;
  cash: string;
  groceries: string;
  household: string;
}

/** An owner's rule on Cash, as the web's Rules page saves one; created now unless told otherwise. */
interface OwnerRule {
  matchOp: Rule['matchOp'];
  pattern: string;
  direction?: Rule['direction'];
  amountMaxMinor?: number;
  categoryId: string;
  createdAt?: string;
}

const SPEND_MINOR = 90_000;
const BLOCKED_WITHIN_MS = 10_000;
const POLL_MS = 20;

function ref(seeded: Seeded, name: string): string {
  const value = seeded.refs[name];
  if (value === undefined) throw new Error(`no ref ${name}`);
  return value;
}

async function placeNamed(user: TestUser, name: string): Promise<string> {
  const [row] = await testSql()<{ id: string }[]>`
    select id from nett.accounts where owner_id = ${user.userId} and name = ${name}`;
  if (row === undefined) throw new Error(`no place ${name}`);
  return row.id;
}

/** A Cash spend filed under Eating out by hand (no question). */
async function addSpend(s: Setup, description: string, minor = SPEND_MINOR): Promise<string> {
  const added = await s.api.call(s.seeded.user, 'POST', '/v1/transactions', {
    body: {
      amount: { minor, currency: 'LKR' },
      direction: 'out',
      description,
      categoryId: ref(s.seeded, 'category:eating-out'),
    },
  });
  if (added.status !== 200) throw new Error(`setup: add failed (${added.status})`);
  return text(added, 'id');
}

/** A Cash spend still waiting in Questions: an open categorize question on it. */
async function waitingSpend(s: Setup, description: string, minor = SPEND_MINOR): Promise<string> {
  const id = await addSpend(s, description, minor);
  await testSql()`
    insert into nett.questions (owner_id, kind, prompt, options, transaction_id)
    values (${s.seeded.user.userId}, 'categorize', 'What was this?', ${testSql().json([])}, ${id})`;
  return id;
}

/** The category a payment is filed under (its expense line's place). */
async function filedUnder(transactionId: string): Promise<string> {
  const rows = await testSql()<{ name: string }[]>`
    select a.name from nett.ledger_lines l join nett.accounts a on a.id = l.account_id
    where l.transaction_id = ${transactionId} and a.kind = 'expense'`;
  return rows.map((r) => r.name).join(', ');
}

async function openQuestions(transactionId: string): Promise<number> {
  const [row] = await testSql()<{ n: number }[]>`
    select count(*)::int as n from nett.questions where transaction_id = ${transactionId} and status = 'open'`;
  return row?.n ?? 0;
}

/** Saves an owner's rule on Cash through `sql` (the rival's pool or the test's); created_at = now() unless given. */
async function saveOwnerRule(sql: Sql, s: Setup, rule: OwnerRule): Promise<string> {
  const action = sql.json({ type: 'categorize', categoryId: rule.categoryId });
  const [row] = await sql<{ id: string }[]>`
    insert into nett.rules (owner_id, account_id, match_field, match_op, pattern, direction,
                            amount_max_minor, action, created_via, created_at)
    values (${s.seeded.user.userId}, ${s.cash}, 'description', ${rule.matchOp}, ${rule.pattern},
            ${rule.direction ?? 'debit'}, ${rule.amountMaxMinor ?? null}, ${action}, 'manual',
            coalesce(${rule.createdAt ?? null}::timestamptz, now()))
    returning id`;
  if (row === undefined) throw new Error('setup: rule not saved');
  return row.id;
}

async function activeRules(user: TestUser): Promise<Rule[]> {
  const rows = await testSql()<RuleDbRow[]>`
    select id, account_id, match_field, match_op, pattern, direction, amount_min_minor, amount_max_minor,
           action, active, created_at
    from nett.rules where owner_id = ${user.userId} and active`;
  return rows.map((r) => ruleFromRow(r));
}

/** The category the owner's active rules file a new Cash spend like `description` under (ingest's classify). */
async function nextSpendFiledUnder(s: Setup, description: string, minor = SPEND_MINOR): Promise<string> {
  const subject: ClassifySubject = {
    accountId: s.cash,
    direction: 'debit',
    amountMinor: minor,
    merchant: null,
    description,
  };
  const result = classify(subject, {
    rules: await activeRules(s.seeded.user),
    templates: [],
    history: new Map(),
    placeCurrencies: new Map(),
  });
  if (result.source !== 'rule' || result.action.type !== 'categorize') return 'no rule';
  const [row] = await testSql()<
    { name: string }[]
  >`select name from nett.accounts where id = ${result.action.categoryId}`;
  return row?.name ?? 'no rule';
}

async function preview(s: Setup, transactionId: string, categoryId: string): Promise<Reply> {
  return s.api.call(s.seeded.user, 'GET', `/v1/transactions/${transactionId}/refile-preview`, {
    query: { categoryId },
  });
}

async function refile(s: Setup, transactionId: string, categoryId: string): Promise<Reply> {
  return s.api.call(s.seeded.user, 'POST', `/v1/transactions/${transactionId}/refile`, {
    body: { categoryId },
  });
}

function ids(reply: Reply, key: string): string[] {
  return items(reply, key).map(String).toSorted();
}

/** The lock key of a description rule on Cash filing under Groceries, as the refile computes it. */
function keyOf(s: Setup, shape: Partial<RefileRuleShape>): string {
  return refileRuleKey(s.seeded.user.userId, {
    accountId: s.cash,
    matchField: 'description',
    matchOp: 'contains',
    pattern: 'SAMPLE BAKERY',
    direction: 'debit',
    amountMinMinor: null,
    amountMaxMinor: null,
    action: { type: 'categorize', categoryId: s.groceries },
    ...shape,
  });
}

/** Whether the rule in a preview or reply names an amount bound of Rs 1,000.00 (100000 minor). */
function namesBound(reply: Reply): boolean {
  return /1,?000|100000/u.test(JSON.stringify(field(reply, 'rule')));
}

/** A rule saved with an amount bound that the app's reply does not mention. */
function hidesBound(savedMaxMinor: number | null | undefined, reply: Reply): boolean {
  return savedMaxMinor !== null && savedMaxMinor !== undefined && !namesBound(reply);
}

function filesUnder(rule: Rule, categoryId: string): boolean {
  return rule.action.type === 'categorize' && rule.action.categoryId === categoryId;
}

/**
 * A connection of its own (outside the API's pool) that holds refile rule keys as session locks,
 * so a refile blocks on them exactly where the test wants it to.
 */
interface Rival {
  sql: Sql;
  hold: (key: string) => Promise<void>;
  release: (key: string) => Promise<void>;
  /** Resolves once `count` sessions wait for `key`; fails the test after BLOCKED_WITHIN_MS. */
  blockedOn: (key: string, count?: number) => Promise<void>;
  end: () => Promise<void>;
}

async function rival(): Promise<Rival> {
  const sql = createDb(TEST_DATABASE_URL, { max: 2 });
  const holder = await sql.reserve();
  const waiting = async (key: string): Promise<number> => {
    const [row] = await sql<{ n: number }[]>`
      select count(*)::int as n from pg_locks l
      where l.locktype = 'advisory' and not l.granted and l.objsubid = 1
        and ((l.classid::bigint << 32) | l.objid::bigint) = hashtextextended(${key}, 0)`;
    return row?.n ?? 0;
  };
  return {
    sql,
    hold: async (key) => {
      await holder`select pg_advisory_lock(hashtextextended(${key}, 0))`;
    },
    release: async (key) => {
      await holder`select pg_advisory_unlock(hashtextextended(${key}, 0))`;
    },
    blockedOn: async (key, count = 1) => {
      const until = Date.now() + BLOCKED_WITHIN_MS;
      // oxlint-disable-next-line no-await-in-loop -- polls pg_locks until the refile waits on the key
      while ((await waiting(key)) < count) {
        if (Date.now() > until) throw new Error(`no refile blocked on ${key}`);
        // oxlint-disable-next-line no-await-in-loop -- see above
        await sleep(POLL_MS);
      }
    },
    end: async () => {
      holder.release();
      await sql.end({ timeout: 5 });
    },
  };
}

describe('review-25: refile ranking fix, adversarial', () => {
  const users: TestUser[] = [];

  afterAll(async () => {
    await deleteTestUsers(...users);
  });

  async function setup(label: string): Promise<Setup> {
    const seeded = await seedLightUser(label);
    users.push(seeded.user);
    return {
      seeded,
      api: await appApi({ now: tickingClock(API_START), features: { refile: true } }),
      cash: ref(seeded, 'account:cash'),
      groceries: ref(seeded, 'category:groceries'),
      household: await placeNamed(seeded.user, 'Household'),
    };
  }

  it("leaves the owner's other SAMPLE spends where his rule files them when one Sample bakery spend is refiled (D1)", async () => {
    const s = await setup('r25-broad-copy');
    // The owner's broad rule: every Cash spend starting "SAMPLE" is Household.
    await saveOwnerRule(testSql(), s, {
      matchOp: 'starts_with',
      pattern: 'SAMPLE',
      categoryId: s.household,
      createdAt: '2026-10-01T09:00:00Z',
    });
    const bakery = await addSpend(s, 'Sample bakery');
    const pharmacyWaiting = await waitingSpend(s, 'Sample pharmacy');
    const pharmacyFiled = await addSpend(s, 'Sample pharmacy 2');
    const told = await preview(s, bakery, s.groceries);
    const done = await refile(s, bakery, s.groceries);
    expect({
      status: done.status,
      previewSaysSame: field(told, 'rule', 'summary') === field(done, 'rule', 'summary'),
      alsoFiled: ids(done, 'alsoFiledTransactionIds'),
      pharmacyWaitingStill: await openQuestions(pharmacyWaiting),
      pharmacyFiledStays: await filedUnder(pharmacyFiled),
      nextBakery: await nextSpendFiledUnder(s, 'Sample bakery'),
      nextPharmacy: await nextSpendFiledUnder(s, 'Sample pharmacy'),
    }).toStrictEqual({
      status: 200,
      previewSaysSame: true,
      alsoFiled: [],
      pharmacyWaitingStill: 1,
      pharmacyFiledStays: 'Eating out',
      nextBakery: 'Groceries',
      nextPharmacy: 'Household',
    });
  });

  it('says so in the preview and the reply when the rule saved carries amount bounds (D2)', async () => {
    const s = await setup('r25-bounds-summary');
    await saveOwnerRule(testSql(), s, {
      matchOp: 'starts_with',
      pattern: 'SAMPLE GROCER',
      amountMaxMinor: 100_000,
      categoryId: s.household,
      createdAt: '2026-10-01T09:00:00Z',
    });
    const id = await addSpend(s, 'Sample grocer');
    const told = await preview(s, id, s.groceries);
    const done = await refile(s, id, s.groceries);
    const [saved] = await testSql()<{ max: number | null }[]>`
      select amount_max_minor::int as max from nett.rules where id = ${text(done, 'rule', 'id')}`;
    // Either the rule saved files every amount, or what the app shows names its bound (Rs 1,000.00).
    expect({
      previewHidesBound: hidesBound(saved?.max, told),
      replyHidesBound: hidesBound(saved?.max, done),
    }).toStrictEqual({ previewHidesBound: false, replyHidesBound: false });
  });

  it('saves a rule that outranks one that appeared while the refile waited for its lock (D3)', async () => {
    const s = await setup('r25-recency-race');
    await saveOwnerRule(testSql(), s, {
      matchOp: 'starts_with',
      pattern: 'SAMPLE BAKERY',
      categoryId: s.household,
      createdAt: '2026-10-01T09:00:00Z',
    });
    const id = await addSpend(s, 'Sample bakery');
    const copied = keyOf(s, { matchOp: 'starts_with' });
    const r = await rival();
    try {
      await r.hold(copied);
      const pending = refile(s, id, s.groceries);
      await r.blockedOn(copied);
      // Meanwhile on the web: the same match, filing under Eating out. Committed before the refile reads again.
      const rivalRule = await saveOwnerRule(r.sql, s, {
        matchOp: 'starts_with',
        pattern: 'SAMPLE BAKERY',
        categoryId: ref(s.seeded, 'category:eating-out'),
      });
      await r.release(copied);
      const done = await pending;
      const [order] = await testSql()<{ saved_after_rival: boolean }[]>`
        select (select created_at from nett.rules where id = ${text(done, 'rule', 'id')})
             > (select created_at from nett.rules where id = ${rivalRule}) as saved_after_rival`;
      expect({
        status: done.status,
        created: field(done, 'rule', 'created'),
        savedAfterRival: order?.saved_after_rival,
        next: await nextSpendFiledUnder(s, 'Sample bakery'),
      }).toStrictEqual({ status: 200, created: true, savedAfterRival: true, next: 'Groceries' });
    } finally {
      await r.end();
    }
  });

  it('refuses a choice that moves under the lock three times (409) and writes nothing (D4)', async () => {
    const s = await setup('r25-three-keys');
    const id = await addSpend(s, 'Sample bakery');
    const draft = keyOf(s, {}); // the draft: no rule files it yet
    const startsWith = keyOf(s, { matchOp: 'starts_with' }); // a starts_with rule outranks the draft
    const equals = keyOf(s, { matchOp: 'equals' }); // an equals rule outranks that
    const keys = [draft, startsWith, equals];
    const r = await rival();
    try {
      for (const key of keys) {
        // oxlint-disable-next-line no-await-in-loop -- one session lock after another, on one connection
        await r.hold(key);
      }
      const pending = refile(s, id, s.groceries);
      // Each step: once the refile waits on `key`, a rule that moves its choice, then `key` goes.
      const steps: { key: string; move: OwnerRule }[] = [
        { key: draft, move: { matchOp: 'starts_with', pattern: 'SAMPLE BAKERY', categoryId: s.household } },
        { key: startsWith, move: { matchOp: 'equals', pattern: 'SAMPLE BAKERY', categoryId: s.household } },
        // Ties with the equals rule and wins as the newer: its copy runs on 'any' direction, a fourth key.
        {
          key: equals,
          move: { matchOp: 'equals', pattern: 'SAMPLE BAKERY', direction: 'any', categoryId: s.household },
        },
      ];
      for (const step of steps) {
        // oxlint-disable-next-line no-await-in-loop -- each step waits for the refile to block on the next key
        await r.blockedOn(step.key);
        // oxlint-disable-next-line no-await-in-loop -- see above
        await saveOwnerRule(r.sql, s, step.move);
        // oxlint-disable-next-line no-await-in-loop -- see above
        await r.release(step.key);
      }
      const done = await pending;
      const [groceriesRules] = await testSql()<{ n: number }[]>`
        select count(*)::int as n from nett.rules
        where owner_id = ${s.seeded.user.userId} and action->>'categoryId' = ${s.groceries}`;
      const rules = await activeRules(s.seeded.user);
      expect({
        status: done.status,
        code: errorCode(done),
        filedUnder: await filedUnder(id),
        groceriesRules: groceriesRules?.n,
        rules: rules.length,
      }).toStrictEqual({
        status: 409,
        code: 'conflict',
        filedUnder: 'Eating out',
        groceriesRules: 0,
        rules: 3,
      });
    } finally {
      await r.end();
    }
  });

  it('saves the copied rule once and reuses it once when two refiles are made to overlap on it (D5)', async () => {
    const s = await setup('r25-overlap');
    await saveOwnerRule(testSql(), s, {
      matchOp: 'starts_with',
      pattern: 'SAMPLE BAKERY',
      categoryId: s.household,
      createdAt: '2026-10-01T09:00:00Z',
    });
    const [a, b] = [await addSpend(s, 'Sample bakery'), await addSpend(s, 'Sample bakery annex')];
    const copied = keyOf(s, { matchOp: 'starts_with' });
    const r = await rival();
    try {
      await r.hold(copied);
      const pending = Promise.all([refile(s, a, s.groceries), refile(s, b, s.groceries)]);
      await r.blockedOn(copied, 2);
      await r.release(copied);
      const [one, two] = await pending;
      const rules = await activeRules(s.seeded.user);
      const groceries = rules.filter((rule) => filesUnder(rule, s.groceries));
      expect({
        statuses: [one.status, two.status],
        created: [field(one, 'rule', 'created'), field(two, 'rule', 'created')].map(String).toSorted(),
        sameRule: text(one, 'rule', 'id') === text(two, 'rule', 'id'),
        groceriesRules: groceries.length,
      }).toStrictEqual({
        statuses: [200, 200],
        created: ['false', 'true'],
        sameRule: true,
        groceriesRules: 1,
      });
    } finally {
      await r.end();
    }
  });

  it("undoes a copied rule with everything it filed since, and keeps it on the reusing refile's Undo (D6)", async () => {
    const s = await setup('r25-undo-copy');
    const owner = await saveOwnerRule(testSql(), s, {
      matchOp: 'starts_with',
      pattern: 'SAMPLE BAKERY',
      categoryId: s.household,
      createdAt: '2026-10-01T09:00:00Z',
    });
    const first = await addSpend(s, 'Sample bakery');
    const second = await addSpend(s, 'Sample bakery 2');
    const w1 = await waitingSpend(s, 'Sample bakery annex');
    const copiedBy = await refile(s, first, s.groceries);
    const copy = text(copiedBy, 'rule', 'id');
    // A hit since: another waiting spend, filed by the next refile that reuses the copy.
    const w2 = await waitingSpend(s, 'Sample bakery corner');
    const reusedBy = await refile(s, second, s.groceries);
    const eatingOut = ref(s.seeded, 'category:eating-out');
    const patchBack = async (id: string): Promise<number> => {
      const back = await s.api.call(s.seeded.user, 'PATCH', `/v1/transactions/${id}`, {
        body: { classify: { type: 'categorize', categoryId: eatingOut }, saveAsRule: false },
      });
      return back.status;
    };
    // The app's Undo of the reusing refile (created: false): only the PATCH, the rule stays.
    const secondBack = await patchBack(second);
    const afterSecondUndo = await activeRules(s.seeded.user);
    const copyAfterSecondUndo = afterSecondUndo.some((rule) => rule.id === copy);
    // The app's Undo of the copying refile (created: true): undo the rule, then the PATCH.
    const undone = await s.api.call(s.seeded.user, 'POST', `/v1/rules/${copy}/undo`);
    const firstBack = await patchBack(first);
    const afterFirstUndo = await activeRules(s.seeded.user);
    const active = new Set(afterFirstUndo.map((rule) => rule.id));
    expect({
      created: [field(copiedBy, 'rule', 'created'), field(reusedBy, 'rule', 'created')],
      reusedTheCopy: text(reusedBy, 'rule', 'id') === copy,
      alsoFiled: [ids(copiedBy, 'alsoFiledTransactionIds'), ids(reusedBy, 'alsoFiledTransactionIds')],
      secondBack,
      copyAfterSecondUndo,
      undo: undone.status,
      reverted: ids(undone, 'revertedTransactionIds'),
      firstBack,
      ownerRuleActive: active.has(owner),
      copyActive: active.has(copy),
      waitingAgain: [await openQuestions(w1), await openQuestions(w2)],
      payments: [await filedUnder(first), await filedUnder(second)],
      next: await nextSpendFiledUnder(s, 'Sample bakery'),
    }).toStrictEqual({
      created: [true, false],
      reusedTheCopy: true,
      alsoFiled: [[w1], [w2]],
      secondBack: 200,
      copyAfterSecondUndo: true,
      undo: 200,
      reverted: [w1, w2].toSorted(),
      firstBack: 200,
      ownerRuleActive: true,
      copyActive: false,
      waitingAgain: [1, 1],
      payments: ['Eating out', 'Eating out'],
      next: 'Household',
    });
  });
});
