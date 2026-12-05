/**
 * The AI gate and the spend cap against Postgres (docs/ai.md §8, §11, §13.9; ai/gate.ts,
 * nett.ai_gate, nett.ai_record_spend): every reason AI may not run, the cap's atomic add and
 * switch-off under concurrent calls, and its next-day lift.
 *
 * THE ONLY FILE THAT CHANGES NETT'S GLOBAL AI STATE (the one ai_settings row, ai_spend_daily). Each
 * test starts from a known state and puts back exactly what it found (beforeEach / afterEach), and
 * no other file may assert an enabled gate: files run in parallel against one database, so they
 * would race these tests. Tests in a file run one at a time, in random order.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { AI_DISCLOSURE_VERSION } from '@nett/core/ai-disclosure.ts';
import { AI_POLICY } from '../../../src/ai/config.ts';
import { checkAiGate, requireAiGate } from '../../../src/ai/gate.ts';
import type { AiPorts } from '../../../src/contracts-ai-model.ts';
import { access, ai, aiUnavailableReason, createDb, withUser } from '../../../src/index.ts';
import type { Sql } from '../../../src/index.ts';
import { asUser, createTestUser, deleteTestUsers, TEST_DATABASE_URL, testSql } from '../helpers.ts';
import type { TestUser } from '../helpers.ts';
import { codeOf } from '../platform/outcomes.ts';
import { halfWithAma, NOW, rendezvousModel, seedWorld } from './proposal-kit.ts';

/** A model that must never be called: the gate decides before any call. */
const PORTS: AiPorts = {
  model: {
    decideCategory: async () => {
      throw new Error('the gate called the model');
    },
    readExplanation: async () => {
      throw new Error('the gate called the model');
    },
  },
};

/** Room under the cap for any test's spend. */
const HEADROOM = 1_000_000_000;

interface SettingsRow {
  global_enabled: boolean;
  disabled_reason: string | null;
  disabled_at: Date | null;
  daily_cap_micro_usd: number;
  cap_reenables_next_day: boolean;
  updated_at: Date;
  updated_by: string | null;
}

interface SpendRow {
  day: string;
  cost_micro_usd: number;
  calls: number;
}

interface Snapshot {
  settings: SettingsRow;
  spend: SpendRow[];
}

async function snapshot(): Promise<Snapshot> {
  const [row] = await testSql()<SettingsRow[]>`
    select global_enabled, disabled_reason, disabled_at, daily_cap_micro_usd, cap_reenables_next_day,
           updated_at, updated_by
    from nett.ai_settings where id`;
  if (row === undefined) throw new Error('nett.ai_settings has no row');
  const spend = await testSql()<SpendRow[]>`select day, cost_micro_usd, calls from nett.ai_spend_daily`;
  return { settings: row, spend: [...spend] };
}

async function restore(snap: Snapshot): Promise<void> {
  const s = snap.settings;
  await testSql().begin(async (tx) => {
    await tx`
      update nett.ai_settings set global_enabled = ${s.global_enabled}, disabled_reason = ${s.disabled_reason},
        disabled_at = ${s.disabled_at}, daily_cap_micro_usd = ${s.daily_cap_micro_usd},
        cap_reenables_next_day = ${s.cap_reenables_next_day}, updated_at = ${s.updated_at},
        updated_by = ${s.updated_by}
      where id`;
    const days = snap.spend.map((r) => r.day);
    await tx`delete from nett.ai_spend_daily where day <> all(${days}::date[])`;
    await tx`
      update nett.ai_spend_daily d set cost_micro_usd = r.cost, calls = r.calls
      from unnest(${days}::date[], ${snap.spend.map((r) => r.cost_micro_usd)}::bigint[],
                  ${snap.spend.map((r) => r.calls)}::int[]) as r(day, cost, calls)
      where d.day = r.day`;
  });
}

/**
 * Today's spend. The day is the Asia/Colombo day, written out here because nett.ai_spend_day is
 * internal (the test connection may not execute it).
 */
async function today(): Promise<{ spent: number; calls: number }> {
  const [row] = await testSql()<{ spent: number; calls: number }[]>`
    select coalesce(sum(cost_micro_usd), 0)::bigint as spent, coalesce(sum(calls), 0)::int as calls
    from nett.ai_spend_daily where day = (now() at time zone 'Asia/Colombo')::date`;
  return row ?? { spent: 0, calls: 0 };
}

async function globalSettings(): Promise<{ global_enabled: boolean; disabled_reason: string | null }> {
  const [row] = await testSql()<{ global_enabled: boolean; disabled_reason: string | null }[]>`
    select global_enabled, disabled_reason from nett.ai_settings where id`;
  if (row === undefined) throw new Error('nett.ai_settings has no row');
  return row;
}

/** Nett on, no reason, the cap well above today's spend, the next-day lift on. */
async function nettOn(): Promise<void> {
  const { spent } = await today();
  await testSql()`
    update nett.ai_settings set global_enabled = true, disabled_reason = null, disabled_at = null,
      daily_cap_micro_usd = ${spent + HEADROOM}, cap_reenables_next_day = true
    where id`;
}

async function capAt(micro: number): Promise<void> {
  await testSql()`update nett.ai_settings set daily_cap_micro_usd = ${micro} where id`;
}

/**
 * Noon, Asia/Colombo, `daysAgo` days before today there, from the database's clock: a cap time that
 * falls on the day it means whatever the time of day the test runs.
 */
async function colomboNoon(daysAgo: number): Promise<string> {
  const [row] = await testSql()<{ at: Date }[]>`
    select ((now() at time zone 'Asia/Colombo')::date - ${daysAgo}::int + time '12:00')
             at time zone 'Asia/Colombo' as at`;
  if (row === undefined) throw new Error('no clock');
  return row.at.toISOString();
}

/** How close to Colombo midnight a test may start (well inside the 30 s hook timeout). */
const MIDNIGHT_MARGIN_S = 20;

/**
 * Waits out the last seconds before Asia/Colombo midnight, so a test's spend reads before and after
 * its calls fall on one spend day (the day turns in the database's clock, which nothing can pin).
 */
async function clearOfColomboMidnight(): Promise<void> {
  const [row] = await testSql()<{ left: number }[]>`
    select extract(epoch from ((now() at time zone 'Asia/Colombo')::date + 1 - (now() at time zone 'Asia/Colombo')))::float8 as left`;
  const left = row?.left ?? 86_400;
  if (left > MIDNIGHT_MARGIN_S) return;
  // oxlint-disable-next-line promise/avoid-new -- a plain delay until the day has turned
  await new Promise<void>((resolve) => {
    setTimeout(resolve, Math.ceil(left * 1000) + 500);
  });
}

async function switchedOff(reason: 'manual' | 'cap', at: string): Promise<void> {
  await testSql()`
    update nett.ai_settings set global_enabled = false, disabled_reason = ${reason}, disabled_at = ${at}::timestamptz
    where id`;
}

/** A person who has seen the current disclosure, through the use-case PATCH /v1/me runs. */
async function consentingUser(label: string, users: TestUser[]): Promise<TestUser> {
  const user = await createTestUser(label);
  users.push(user);
  await asUser(user, async (ctx) =>
    access.updateProfile(ctx, { aiConsent: { version: AI_DISCLOSURE_VERSION } }),
  );
  return user;
}

async function gate(user: TestUser, ports: AiPorts | null = PORTS) {
  return asUser(user, async (ctx) => checkAiGate(ctx, ports));
}

interface SpendResult {
  spent_micro_usd: number;
  cap_micro_usd: number;
  switched_off: boolean;
}

async function recordSpend(sql: Sql, user: TestUser, cost: number): Promise<SpendResult> {
  return withUser(sql, { type: 'web', userId: user.userId }, async (ctx) => {
    const [row] = await ctx.tx<SpendResult[]>`
      select spent_micro_usd, cap_micro_usd, switched_off from nett.ai_record_spend(${cost})`;
    if (row === undefined) throw new Error('nett.ai_record_spend returned no row');
    return row;
  });
}

/** What a call failed with: its code, or 'ok'. */
async function outcomeOf(work: Promise<unknown>): Promise<string> {
  try {
    await work;
    return 'ok';
  } catch (error) {
    return codeOf(error);
  }
}

/** The error a call was refused with (null when it was not). */
async function refusalOf(work: Promise<unknown>): Promise<unknown> {
  try {
    await work;
    return null;
  } catch (error) {
    return error;
  }
}

/** Records spend with no signed-in owner (no claims), as only a bug could. */
async function anonymousSpend(): Promise<string> {
  return outcomeOf(
    testSql().begin(async (tx) => {
      await tx.unsafe(
        "select set_config('request.jwt.claims', '{}', true), set_config('request.jwt.claim.sub', '', true)",
      );
      await tx.unsafe('select * from nett.ai_record_spend(10)');
    }),
  );
}

/** Whether the day's spend row and the settings row can be locked right now (no one holds them). */
async function lockProbe(): Promise<string> {
  return outcomeOf(
    testSql().begin(async (tx) => {
      await tx`select 1 from nett.ai_spend_daily where day = (now() at time zone 'Asia/Colombo')::date for update nowait`;
      await tx`select 1 from nett.ai_settings where id for update nowait`;
    }),
  );
}

describe('the AI gate', () => {
  const users: TestUser[] = [];
  let snap: Snapshot;

  beforeEach(async () => {
    await clearOfColomboMidnight();
    snap = await snapshot();
    await nettOn();
  });

  afterEach(async () => {
    await restore(snap);
  });

  afterAll(async () => {
    await deleteTestUsers(...users);
  });

  it('runs AI for a person who consented, while Nett is on and under its cap', async () => {
    const user = await consentingUser('gate-on', users);
    await expect(gate(user)).resolves.toStrictEqual({ enabled: true });
    await expect(asUser(user, async (ctx) => requireAiGate(ctx, PORTS))).resolves.toBe(PORTS);
  });

  it("is off when the person's switch is off", async () => {
    const user = await consentingUser('gate-switch', users);
    await asUser(user, async (ctx) => access.updateProfile(ctx, { aiEnabled: false }));
    await expect(gate(user)).resolves.toStrictEqual({ enabled: false, reason: 'off', cause: 'switch' });
  });

  it('is off for someone who never consented, and for a consent to an older disclosure', async () => {
    const never = await createTestUser('gate-never');
    users.push(never);
    const older = await consentingUser('gate-older', users);
    await testSql()`update nett.profiles set ai_consent_version = '2026-11-01-draft' where owner_id = ${older.userId}`;
    await expect(gate(never)).resolves.toMatchObject({ reason: 'off', cause: 'consent' });
    await expect(gate(older)).resolves.toMatchObject({ reason: 'off', cause: 'consent' });
    // The proposal for existing people is config: without it, no consent at all would do.
    await expect(
      asUser(never, async (ctx) =>
        checkAiGate(ctx, PORTS, { ...AI_POLICY, existingPeopleNeedNotice: false }),
      ),
    ).resolves.toStrictEqual({ enabled: true });
  });

  it('is off in the demo workspace', async () => {
    const user = await consentingUser('gate-demo', users);
    await testSql()`update nett.profiles set is_demo = true where owner_id = ${user.userId}`;
    await expect(gate(user)).resolves.toMatchObject({ reason: 'off', cause: 'demo' });
  });

  it('is off when the runtime has no model (no OPENAI_API_KEY)', async () => {
    const user = await consentingUser('gate-no-key', users);
    await expect(gate(user, null)).resolves.toMatchObject({ reason: 'off', cause: 'no_model' });
    const error = await refusalOf(asUser(user, async (ctx) => requireAiGate(ctx, null)));
    expect(aiUnavailableReason(error)).toBe('off');
  });

  it("is off when an admin switched Nett's AI off", async () => {
    const user = await consentingUser('gate-manual', users);
    await switchedOff('manual', '2026-12-01T00:00:00Z');
    await expect(gate(user)).resolves.toMatchObject({ reason: 'off', cause: 'global' });
  });

  it("is cap once today's spend reaches the cap, and raises ai_unavailable cap", async () => {
    const user = await consentingUser('gate-cap', users);
    const { spent } = await today();
    await capAt(spent);
    await expect(gate(user)).resolves.toStrictEqual({ enabled: false, reason: 'cap', cause: 'cap' });
    const error = await refusalOf(asUser(user, async (ctx) => requireAiGate(ctx, PORTS)));
    expect([codeOf(error), aiUnavailableReason(error)]).toStrictEqual(['ai_unavailable', 'cap']);
  });

  it('keeps a cap switched on today, and lifts one from an earlier day only when configured', async () => {
    const user = await consentingUser('gate-lift', users);
    await switchedOff('cap', await colomboNoon(0));
    const capToday = await gate(user);
    await switchedOff('cap', await colomboNoon(2));
    const capEarlier = await gate(user);
    await testSql()`update nett.ai_settings set cap_reenables_next_day = false where id`;
    const capEarlierNoLift = await gate(user);
    expect([capToday, capEarlier, capEarlierNoLift]).toStrictEqual([
      { enabled: false, reason: 'cap', cause: 'cap' },
      { enabled: true },
      { enabled: false, reason: 'cap', cause: 'cap' },
    ]);
  });

  it("answers the person's reasons first, even while Nett is capped", async () => {
    const user = await consentingUser('gate-order', users);
    await asUser(user, async (ctx) => access.updateProfile(ctx, { aiEnabled: false }));
    await capAt(0);
    await expect(gate(user)).resolves.toMatchObject({ reason: 'off', cause: 'switch' });
  });

  it('works in a read-only transaction (a read-scoped call may ask)', async () => {
    const user = await consentingUser('gate-read-only', users);
    await expect(
      asUser(user, async (ctx) => checkAiGate(ctx, PORTS), { readOnly: true }),
    ).resolves.toStrictEqual({ enabled: true });
  });
});

describe('the spend cap', () => {
  const users: TestUser[] = [];
  let snap: Snapshot;
  let wide: Sql;

  beforeAll(() => {
    // Its own pool, wide enough that the concurrent calls really run at once.
    wide = createDb(TEST_DATABASE_URL, { max: 10 });
  });

  beforeEach(async () => {
    await clearOfColomboMidnight();
    snap = await snapshot();
    await nettOn();
  });

  afterEach(async () => {
    await restore(snap);
  });

  afterAll(async () => {
    await wide.end({ timeout: 5 });
    await deleteTestUsers(...users);
  });

  it('adds every concurrent call exactly once, and switches AI off at the call that reaches the cap', async () => {
    const user = await consentingUser('spend-race', users);
    const cost = 1000;
    const before = await today();
    await capAt(before.spent + 5 * cost);
    const results = await Promise.all(Array.from({ length: 10 }, async () => recordSpend(wide, user, cost)));
    const after = await today();
    const totals = results.map((r) => r.spent_micro_usd).toSorted((x, y) => x - y);
    expect({
      totals,
      switchedOff: results.filter((r) => r.switched_off).map((r) => r.spent_micro_usd),
      after,
      settings: await globalSettings(),
      gate: await gate(user),
    }).toStrictEqual({
      // Each call saw a distinct running total: none was lost or counted twice.
      totals: Array.from({ length: 10 }, (_, i) => before.spent + (i + 1) * cost),
      switchedOff: [before.spent + 5 * cost],
      after: { spent: before.spent + 10 * cost, calls: before.calls + 10 },
      settings: { global_enabled: false, disabled_reason: 'cap' },
      gate: { enabled: false, reason: 'cap', cause: 'cap' },
    });
  });

  it('reports the total and the cap, and leaves AI on under the cap', async () => {
    const user = await consentingUser('spend-under', users);
    const before = await today();
    const row = await recordSpend(testSql(), user, 250);
    expect({ row, settings: await globalSettings() }).toStrictEqual({
      row: {
        spent_micro_usd: before.spent + 250,
        cap_micro_usd: before.spent + HEADROOM,
        switched_off: false,
      },
      settings: { global_enabled: true, disabled_reason: null },
    });
  });

  it("leaves an admin's manual off alone when spend reaches the cap", async () => {
    const user = await consentingUser('spend-manual', users);
    await switchedOff('manual', '2026-12-01T00:00:00Z');
    const { spent } = await today();
    await capAt(spent);
    const row = await recordSpend(testSql(), user, 10);
    expect([row.switched_off, await globalSettings()]).toStrictEqual([
      false,
      { global_enabled: false, disabled_reason: 'manual' },
    ]);
  });

  it('writes the lift of an earlier day’s cap, then counts today against the cap', async () => {
    const user = await consentingUser('spend-lift', users);
    await switchedOff('cap', await colomboNoon(2));
    const lifted = await recordSpend(testSql(), user, 10);
    const afterLift = await globalSettings();
    await testSql()`update nett.ai_settings set global_enabled = false, disabled_reason = 'cap',
                      disabled_at = now() - interval '2 days', cap_reenables_next_day = false where id`;
    const kept = await recordSpend(testSql(), user, 10);
    expect([lifted.switched_off, afterLift, kept.switched_off, await globalSettings()]).toStrictEqual([
      false,
      { global_enabled: true, disabled_reason: null },
      false,
      { global_enabled: false, disabled_reason: 'cap' },
    ]);
  });

  it('calls the model for two explains at once, with no lock held on the spend or the settings', async () => {
    const people = await Promise.all([
      consentingUser('spend-explain-a', users),
      consentingUser('spend-explain-b', users),
    ]);
    const [first] = people;
    await recordSpend(testSql(), first, 0);
    const before = await today();
    // While both calls are inside the model, nothing may hold the day's spend row or the settings row.
    // One probe, shared by both calls (two probes would lock against each other), run once both are in.
    let probe: Promise<string> | null = null;
    const inside = async (): Promise<void> => {
      probe ??= lockProbe();
      await probe;
    };
    const ports = rendezvousModel(2, { inside, script: halfWithAma, waitMs: 10_000 });
    const results = await Promise.all(
      people.map(async (user) => {
        const world = await asUser(user, async (ctx) => seedWorld(ctx), { now: NOW });
        return ai.explainQuestion(
          wide,
          { actor: { type: 'web', userId: user.userId }, audit: { action: 'web.explain_question' } },
          ports,
          {
            questionId: world.billQuestion,
            text: 'Ama owes me half',
            now: NOW,
          },
        );
      }),
    );
    expect(results.map((r) => r.understood)).toStrictEqual([true, true]);
    await expect(probe).resolves.toBe('ok');
    await expect(today()).resolves.toMatchObject({ calls: before.calls + 2 });
  });

  it('refuses a negative or absurd cost and a caller who is not signed in, writing nothing', async () => {
    const user = await consentingUser('spend-refused', users);
    const before = await today();
    const negative = await outcomeOf(recordSpend(testSql(), user, -1));
    const absurd = await outcomeOf(recordSpend(testSql(), user, 100_000_001));
    const anonymous = await anonymousSpend();
    expect({ negative, absurd, anonymous, after: await today() }).toStrictEqual({
      negative: '22023',
      absurd: '22023',
      anonymous: '42501',
      after: before,
    });
  });
});
