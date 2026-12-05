/**
 * The AI schema (docs/ai.md §13, migration 20261205500000): owner-only RLS between two users on
 * every new owner table, composite keys that refuse another owner's rows, the checks that pin the
 * contract's pairings, and admin and spend tables no signed-in user can reach. Nett's global AI
 * state is only read here; ai/gate.test.ts is the one file that changes it.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { one } from '../../../src/db.ts';
import { asUser, createTestUser, deleteTestUsers, testSql } from '../helpers.ts';
import type { TestUser } from '../helpers.ts';
import { codeOf } from '../platform/outcomes.ts';
import { seedEverything } from '../rls/fixture.ts';
import {
  attempt,
  catalog,
  foreignInsertsAllowed,
  foreignRowsVisible,
  foreignRowsWritable,
  handOverAllowed,
  ownRowsInvisible,
  rowCounts,
  SYSTEM_TABLES,
} from '../rls/probes.ts';
import { evenSplit, insertFact, seedSubject } from './ai-kit.ts';
import type { AiSubject } from './ai-kit.ts';

const AI_OWNER_TABLES = [
  'ai_calls',
  'ai_decisions',
  'ai_jobs',
  'ai_proposals',
  'memory_facts',
  'memory_fact_people',
] as const;
const AI_SYSTEM_TABLES = ['admins', 'ai_settings', 'ai_spend_daily', 'ai_daily_stats'] as const;

/** 'ok', or the code a piece of work failed with. */
async function outcomeOf(work: Promise<unknown>): Promise<string> {
  try {
    await work;
    return 'ok';
  } catch (error) {
    return codeOf(error);
  }
}

/** The id of one of the owner's rows in an AI table (read past RLS). */
async function anyId(table: 'ai_calls' | 'ai_decisions', owner: TestUser): Promise<string> {
  const rows = await testSql()<{ id: string }[]>`
    select id from ${testSql()(`nett.${table}`)} where owner_id = ${owner.userId} limit 1`;
  return one(rows, table).id;
}

interface DecisionRefs {
  call: string | null;
  transaction: string;
  question: string | null;
  category: string | null;
}

/** An unavailable decision naming these rows, as the user. */
async function insertDecision(user: TestUser, refs: DecisionRefs): Promise<string> {
  return attempt(
    user,
    async (tx) => tx`
      insert into nett.ai_decisions (call_id, transaction_id, question_id, top_category_id, thresholds,
                                     threshold_version, outcome, unavailable_reason)
      values (${refs.call}, ${refs.transaction}, ${refs.question}, ${refs.category}, '{}', 't1',
              'unavailable', 'off')`,
  );
}

async function setProvenance(
  user: TestUser,
  question: string,
  provenance: string,
  option: string | null,
): Promise<string> {
  return attempt(
    user,
    async (tx) => tx`
      update nett.questions set provenance = ${provenance}::nett.question_provenance,
        preselected_option_id = ${option}
      where id = ${question}`,
  );
}

async function setConsent(user: TestUser, version: string | null, at: string | null): Promise<string> {
  return attempt(
    user,
    async (tx) =>
      tx`update nett.profiles set ai_consent_version = ${version}, ai_consent_at = ${at}::timestamptz`,
  );
}

interface ExplainRow {
  status: 'open' | 'confirmed';
  confirmedAt: string | null;
  expiresAt: string | null;
}

async function insertExplain(user: TestUser, s: AiSubject, row: ExplainRow): Promise<string> {
  return attempt(
    user,
    async (tx) => tx`
      insert into nett.ai_proposals (question_id, transaction_id, source, subject_fingerprint, expires_at,
                                     status, confirmed_at)
      values (${s.question}, ${s.transaction}, 'explain', 'f', ${row.expiresAt}::timestamptz, ${row.status},
              ${row.confirmedAt}::timestamptz)`,
  );
}

const OPEN: ExplainRow = { status: 'open', confirmedAt: null, expiresAt: '2026-12-05T10:30:00Z' };
const CONFIRMED: ExplainRow = {
  status: 'confirmed',
  confirmedAt: '2026-12-05T10:00:00Z',
  expiresAt: '2026-12-05T10:30:00Z',
};

async function insertJob(user: TestUser, question: string): Promise<string> {
  return attempt(user, async (tx) => tx`insert into nett.ai_jobs (question_id) values (${question})`);
}

async function isAdmin(user: TestUser): Promise<boolean> {
  const rows = await asUser(user, async (ctx) => ctx.tx<{ yes: boolean }[]>`select nett.is_admin() as yes`);
  return one(rows).yes;
}

/** Asks for Nett's gate with no signed-in owner (no claims), as only a bug could. */
async function anonymousGate(): Promise<string> {
  return outcomeOf(
    testSql().begin(async (tx) => {
      await tx.unsafe(
        "select set_config('request.jwt.claims', '{}', true), set_config('request.jwt.claim.sub', '', true)",
      );
      await tx.unsafe('select nett.ai_gate()');
    }),
  );
}

describe('the AI owner tables, between two users', () => {
  let alice: TestUser;
  let bob: TestUser;

  beforeAll(async () => {
    alice = await createTestUser('ai-rls-alice');
    bob = await createTestUser('ai-rls-bob');
    await asUser(alice, async (ctx) => seedEverything(ctx));
    await asUser(bob, async (ctx) => seedEverything(ctx));
  });

  afterAll(async () => {
    await deleteTestUsers(alice, bob);
  });

  it('are per-owner tables the isolation suite attacks, each with rows for both users', async () => {
    const tables = await catalog('BASE TABLE');
    const counts = await Promise.all([alice, bob].map(async (u) => rowCounts(u, AI_OWNER_TABLES)));
    expect({
      attacked: AI_OWNER_TABLES.filter((t) => !tables.includes(t)),
      empty: counts.flatMap((c) => AI_OWNER_TABLES.filter((t) => c[t] === 0)),
    }).toStrictEqual({ attacked: [], empty: [] });
  });

  it("let B read B's own rows and none of A's", async () => {
    await expect(ownRowsInvisible(bob, AI_OWNER_TABLES)).resolves.toStrictEqual([]);
    await expect(foreignRowsVisible(bob, AI_OWNER_TABLES)).resolves.toStrictEqual([]);
  });

  it("refuse B writing A's rows: insert, update, delete or hand over", async () => {
    const before = await rowCounts(alice, AI_OWNER_TABLES);
    await expect(foreignInsertsAllowed(bob, alice, AI_OWNER_TABLES)).resolves.toStrictEqual([]);
    await expect(foreignRowsWritable(bob, alice, AI_OWNER_TABLES)).resolves.toStrictEqual([]);
    await expect(handOverAllowed(bob, alice, AI_OWNER_TABLES)).resolves.toStrictEqual([]);
    await expect(rowCounts(alice, AI_OWNER_TABLES)).resolves.toStrictEqual(before);
  });

  it('let the owner write their own rows as each table allows: the call log is add-only', async () => {
    const call = await anyId('ai_calls', bob);
    const decision = await anyId('ai_decisions', bob);
    expect({
      callUpdate: await attempt(
        bob,
        async (tx) => tx`update nett.ai_calls set latency_ms = 1 where id = ${call}`,
      ),
      callDelete: await attempt(bob, async (tx) => tx`delete from nett.ai_calls where id = ${call}`),
      decisionCorrected: await attempt(
        bob,
        async (tx) => tx`update nett.ai_decisions set corrected_at = now() where id = ${decision}`,
      ),
      decisionOutcome: await attempt(
        bob,
        async (tx) => tx`update nett.ai_decisions set outcome = 'asked' where id = ${decision}`,
      ),
      factEdit: await attempt(
        bob,
        async (tx) => tx`update nett.memory_facts set fact = 'Edited by the owner.'`,
      ),
    }).toStrictEqual({
      callUpdate: '42501',
      callDelete: '42501',
      decisionCorrected: 'ok',
      decisionOutcome: '42501',
      factEdit: 'ok',
    });
  });
});

describe('the AI composite keys: never another owner’s rows', () => {
  let alice: TestUser;
  let bob: TestUser;
  let a: AiSubject;
  let b: AiSubject;
  let aliceFact: string;
  let aliceCall: string;
  let bobFact: string;

  beforeAll(async () => {
    alice = await createTestUser('ai-fk-alice');
    bob = await createTestUser('ai-fk-bob');
    a = await asUser(alice, async (ctx) => seedSubject(ctx));
    b = await asUser(bob, async (ctx) => seedSubject(ctx));
    aliceFact = await asUser(alice, async (ctx) => insertFact(ctx));
    bobFact = await asUser(bob, async (ctx) => insertFact(ctx, { merchant: null }));
    const rows = await testSql()<{ id: string }[]>`
      insert into nett.ai_calls (owner_id, kind, model, prompt_version, price_version, started_at, latency_ms, outcome)
      values (${alice.userId}, 'category', 'gpt-6-luna', 'p1', 'c1', now(), 10, 'ok') returning id`;
    aliceCall = one(rows).id;
  });

  afterAll(async () => {
    await deleteTestUsers(alice, bob);
  });

  it("refuse a decision naming A's transaction, question, category or call", async () => {
    const own: DecisionRefs = { call: null, transaction: b.transaction, question: null, category: null };
    expect({
      own: await insertDecision(bob, own),
      transaction: await insertDecision(bob, { ...own, transaction: a.transaction }),
      question: await insertDecision(bob, { ...own, question: a.question }),
      category: await insertDecision(bob, { ...own, category: a.eatingOut }),
      call: await insertDecision(bob, { ...own, call: aliceCall }),
    }).toStrictEqual({
      own: 'ok',
      transaction: '23503',
      question: '23503',
      category: '23503',
      call: '23503',
    });
  });

  it("refuse a job, a proposal or a fact naming A's question, fact, transaction or person", async () => {
    expect({
      job: await insertJob(bob, a.question),
      proposalQuestion: await attempt(
        bob,
        async (tx) => tx`
          insert into nett.ai_proposals (question_id, transaction_id, source, subject_fingerprint, expires_at)
          values (${a.question}, ${b.transaction}, 'explain', 'f', now())`,
      ),
      proposalFact: await attempt(
        bob,
        async (tx) => tx`
          insert into nett.ai_proposals (question_id, transaction_id, source, memory_fact_id, subject_fingerprint)
          values (${b.question}, ${b.transaction}, 'memory', ${aliceFact}, 'f')`,
      ),
      factSource: await attempt(
        bob,
        async (tx) => tx`
          insert into nett.memory_facts (fact, original_words, source_transaction_id, source_date, created_via)
          values ('A fact.', 'words', ${a.transaction}, '2026-11-20', 'seed')`,
      ),
      factPerson: await attempt(
        bob,
        async (tx) =>
          tx`insert into nett.memory_fact_people (fact_id, person_id) values (${bobFact}, ${a.ama})`,
      ),
      foreignFact: await attempt(
        bob,
        async (tx) =>
          tx`insert into nett.memory_fact_people (fact_id, person_id) values (${aliceFact}, ${b.ama})`,
      ),
    }).toStrictEqual({
      job: '23503',
      proposalQuestion: '23503',
      proposalFact: '23503',
      factSource: '23503',
      factPerson: '23503',
      foreignFact: '23503',
    });
  });
});

describe('the AI checks that pin the contract', () => {
  let user: TestUser;
  let s: AiSubject;

  beforeAll(async () => {
    user = await createTestUser('ai-checks');
    s = await asUser(user, async (ctx) => seedSubject(ctx));
  });

  afterAll(async () => {
    await deleteTestUsers(user);
  });

  it('stamp every transaction classified_via unknown until phase B3 says otherwise', async () => {
    const rows = await testSql()<{ via: string }[]>`
      select classified_via::text as via from nett.transactions where id = ${s.transaction}`;
    expect(one(rows).via).toBe('unknown');
  });

  it('pre-select an option exactly when a question has a provenance', async () => {
    const fresh = await testSql()<{ provenance: string; option: string | null }[]>`
      select provenance::text, preselected_option_id as option from nett.questions where id = ${s.question}`;
    expect({
      fresh: [...fresh],
      suggestedWithOption: await setProvenance(user, s.question, 'suggested', 'a'),
      suggestedWithout: await setProvenance(user, s.question, 'suggested', null),
      noneWithOption: await setProvenance(user, s.question, 'none', 'a'),
      noneWithout: await setProvenance(user, s.question, 'none', null),
      unknownProvenance: await setProvenance(user, s.question, 'guessed', 'a'),
    }).toStrictEqual({
      fresh: [{ provenance: 'none', option: null }],
      suggestedWithOption: 'ok',
      suggestedWithout: '23514',
      noneWithOption: '23514',
      noneWithout: 'ok',
      unknownProvenance: '22P02',
    });
  });

  it('keep consent whole: a version and a time, or neither', async () => {
    expect([
      await setConsent(user, 'v1', null),
      await setConsent(user, null, '2026-12-05T00:00:00Z'),
      await setConsent(user, 'v1', '2026-12-05T00:00:00Z'),
      await setConsent(user, null, null),
    ]).toStrictEqual(['23514', '23514', 'ok', 'ok']);
  });

  it('allow one split per merchant, and no split without a merchant', async () => {
    const split = evenSplit(s);
    expect({
      first: await outcomeOf(asUser(user, async (ctx) => insertFact(ctx, { split }))),
      second: await outcomeOf(asUser(user, async (ctx) => insertFact(ctx, { split }))),
      plain: await outcomeOf(asUser(user, async (ctx) => insertFact(ctx))),
      noMerchant: await outcomeOf(asUser(user, async (ctx) => insertFact(ctx, { merchant: null, split }))),
    }).toStrictEqual({ first: 'ok', second: '23505', plain: 'ok', noMerchant: '23514' });
  });

  it('allow one open proposal per question and source, with status, times and expiry consistent', async () => {
    expect({
      first: await insertExplain(user, s, OPEN),
      secondOpen: await insertExplain(user, s, OPEN),
      confirmed: await insertExplain(user, s, CONFIRMED),
      confirmedWithoutTime: await insertExplain(user, s, { ...CONFIRMED, confirmedAt: null }),
      explainWithoutExpiry: await insertExplain(user, s, { ...CONFIRMED, expiresAt: null }),
    }).toStrictEqual({
      first: 'ok',
      secondOpen: '23505',
      confirmed: 'ok',
      confirmedWithoutTime: '23514',
      explainWithoutExpiry: '23514',
    });
  });

  it('allow one open job per question', async () => {
    expect([await insertJob(user, s.question), await insertJob(user, s.question)]).toStrictEqual([
      'ok',
      '23505',
    ]);
  });
});

describe('the admin and spend tables', () => {
  let user: TestUser;

  beforeAll(async () => {
    user = await createTestUser('ai-system');
  });

  afterAll(async () => {
    await deleteTestUsers(user);
  });

  it('are project-wide: no owner_id, RLS forced, no policies', () => {
    expect(AI_SYSTEM_TABLES.filter((t) => !SYSTEM_TABLES.has(t))).toStrictEqual([]);
  });

  it('give a signed-in user no way to read or write them directly', async () => {
    const results = await Promise.all(
      AI_SYSTEM_TABLES.map(async (t): Promise<[string, string[]]> => [
        t,
        [
          await attempt(user, async (tx) => tx`select * from ${tx(`nett.${t}`)} limit 1`),
          await attempt(user, async (tx) => tx`delete from ${tx(`nett.${t}`)}`),
        ],
      ]),
    );
    expect({
      tables: Object.fromEntries(results),
      settingsUpdate: await attempt(
        user,
        async (tx) => tx`update nett.ai_settings set global_enabled = true`,
      ),
      selfAdmin: await attempt(
        user,
        async (tx) => tx`insert into nett.admins (user_id) values (${user.userId})`,
      ),
    }).toStrictEqual({
      tables: Object.fromEntries(AI_SYSTEM_TABLES.map((t) => [t, ['42501', '42501']])),
      settingsUpdate: '42501',
      selfAdmin: '42501',
    });
  });

  it('hold exactly one settings row', async () => {
    const rows = await testSql()<{ n: number }[]>`select count(*)::int as n from nett.ai_settings`;
    expect({
      rows: one(rows).n,
      duplicate: await outcomeOf(testSql()`insert into nett.ai_settings (id) values (true)`.execute()),
      notTrue: await outcomeOf(testSql()`insert into nett.ai_settings (id) values (false)`.execute()),
    }).toStrictEqual({ rows: 1, duplicate: '23505', notTrue: '23514' });
  });

  it('keep the internal day function from signed-in users', async () => {
    await expect(attempt(user, async (tx) => tx`select nett.ai_spend_day(now())`)).resolves.toBe('42501');
  });

  it('say whether the caller is an admin, and forget an admin with their account', async () => {
    const admin = await createTestUser('ai-admin');
    let seen: boolean[];
    try {
      const before = await isAdmin(admin);
      await testSql()`insert into nett.admins (user_id) values (${admin.userId})`;
      seen = [before, await isAdmin(admin), await isAdmin(user)];
    } finally {
      // The admin row goes with the account (on delete cascade), whatever failed above.
      await deleteTestUsers(admin);
    }
    const left = await testSql()<{ n: number }[]>`
      select count(*)::int as n from nett.admins where user_id = ${admin.userId}`;
    expect([...seen, one(left).n]).toStrictEqual([false, true, false, 0]);
  });

  it('refuse the gate to a caller who is not signed in (the spend function: ai/gate.test.ts)', async () => {
    await expect(anonymousGate()).resolves.toBe('42501');
  });
});
