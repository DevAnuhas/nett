/**
 * The AI gate and the spend cap against Postgres (docs/ai.md §8, §11, §13.9; ai/gate.ts,
 * nett.ai_gate and the reservation settlement): every reason AI may not run, and the cap's atomic
 * accounting and latch under concurrent calls.
 *
 * THE ONLY FILE THAT CHANGES NETT'S GLOBAL AI STATE (the one ai_settings row, ai_spend_daily). Each
 * test starts from a known state and puts back exactly what it found (beforeEach / afterEach), and
 * no other file may assert an enabled gate: files run in parallel against one database, so they
 * would race these tests. Tests in a file run one at a time, in random order.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { AI_DISCLOSURE_VERSION } from '@nett/core/ai-disclosure.ts';
import { AI_POLICY } from '../../../src/ai/config.ts';
import { checkAiGate, requireAiGate } from '../../../src/ai/gate.ts';
import type { AiPorts } from '../../../src/contracts-ai-model.ts';
import { access, ai, aiUnavailableReason, createDb, workspace } from '../../../src/index.ts';
import type { Sql } from '../../../src/index.ts';
import { asUser, createTestUser, deleteTestUsers, TEST_DATABASE_URL, testSql } from '../helpers.ts';
import type { TestUser } from '../helpers.ts';
import { codeOf } from '../platform/outcomes.ts';
import { halfWithAma, NOW, rendezvousModel, seedWorld } from './proposal-kit.ts';
import {
  categoryFixtureRef,
  claimAiCategories,
  enqueueCategoryJobs,
  feedQuietJobs,
  finalizePriorDay,
  fixtureLease,
  LAUNCH_SMOKE_ID,
  moveReservationBeforeMidnight,
  pruneFixtureReservation,
  readAiAdmin,
  removeFixtureReservations,
  reservationResult,
  reserveTestCategory,
  reserveTestExplanation,
  runCategoryLease,
  runAiLaunchSmoke,
  settleTestCategory,
  writeAiAdmin,
} from './category-gate-kit.ts';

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
  launch_smoke_admitted: boolean;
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
    select global_enabled, launch_smoke_admitted, disabled_reason, disabled_at, daily_cap_micro_usd, cap_reenables_next_day,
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
        launch_smoke_admitted = ${s.launch_smoke_admitted},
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
      await tx`select nett.ai_settle_call(${crypto.randomUUID()}, 'ok', 0, 0, 0, 10, null, null)`;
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

  // Here because a job needs the open gate (D-128): a hand-added purchase gets one, a bank feed
  // posting and the SMS that joins it never do.
  it('gives a bank feed posting, and the SMS that joins it, no AI job, while a hand-added purchase gets one', async () => {
    const user = await consentingUser('feed-quiet', users);
    await expect(feedQuietJobs(user)).resolves.toStrictEqual({ control: 1, feed: 1, join: 1 });
  });

  it('admits at most one synthetic smoke across consenting owners and books it against the cap', async () => {
    const owner = await consentingUser('launch-smoke-owner', users);
    const duplicate = await consentingUser('launch-smoke-duplicate', users);
    const readExplanation = vi.fn<AiPorts['model']['readExplanation']>().mockResolvedValue({
      value: {
        understood: true,
        category: 'c1',
        my_share: '500.00',
        shares: [],
        link_transaction_ids: [],
        new_cash_entries: [],
        remember: null,
        follow_up_question: null,
      },
      usage: { model: 'gpt-6-luna', inputTokens: 100, outputTokens: 50, latencyMs: 4 },
    });
    const ports: AiPorts = { model: { ...PORTS.model, readExplanation } };
    const before = await today();
    try {
      const results = await Promise.allSettled(
        [owner, duplicate].map(async ({ userId }) => runAiLaunchSmoke(testSql(), userId, ports)),
      );
      const success = results.find((result) => result.status === 'fulfilled');
      const resets = await Promise.all(
        [owner, duplicate].map(async (member) =>
          asUser(member, async (ctx) => workspace.resetWorkspace(ctx, { trackFrom: '2026-11-01' }), {
            now: NOW,
          }),
        ),
      );
      await pruneFixtureReservation(LAUNCH_SMOKE_ID);
      const replay = await outcomeOf(runAiLaunchSmoke(testSql(), duplicate.userId, ports));
      const after = await today();
      expect(results.map(({ status }) => status).toSorted()).toStrictEqual(['fulfilled', 'rejected']);
      expect({
        removedCalls: resets.map(({ deleted }) => Number(deleted.ai_calls)).toSorted((a, b) => a - b),
        replay,
      }).toStrictEqual({ removedCalls: [0, 1], replay: '23505' });
      expect(readExplanation.mock.calls.map(([payload]) => payload)).toMatchObject([
        { payment: { descriptor: 'SAMPLE CAFE' }, people: [], candidates: [], facts: [] },
      ]);
      expect(success?.value).toMatchObject({
        status: 'accepted',
        model: 'gpt-6-luna',
        inputTokens: 100,
        outputTokens: 50,
        costMicroUsd: 38,
      });
      expect({ spent: after.spent - before.spent, calls: after.calls - before.calls }).toStrictEqual({
        spent: 38,
        calls: 1,
      });
    } finally {
      await removeFixtureReservations([LAUNCH_SMOKE_ID], [owner, duplicate]);
    }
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

  it('refuses budget admission during an opt-out even if the earlier gate passed', async () => {
    const user = await consentingUser('gate-inflight-off', users);
    const before = await gate(user);
    const during = await asUser(user, async (ctx) => {
      await access.updateProfile(ctx, { aiEnabled: false });
      return reserveTestCategory(user);
    });
    const after = await reserveTestCategory(user);
    try {
      expect([before, during.refusal, after.refusal]).toStrictEqual([{ enabled: true }, 'off', 'off']);
    } finally {
      await removeFixtureReservations([during.id, after.id], [user]);
    }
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
  const reservationIds: string[] = [];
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
    await removeFixtureReservations(reservationIds, users);
    reservationIds.length = 0;
    await restore(snap);
  });

  afterAll(async () => {
    await wide.end({ timeout: 5 });
    await deleteTestUsers(...users);
  });

  it('settles concurrent admitted calls exactly once and latches at the cap', async () => {
    const user = await consentingUser('spend-race', users);
    const cost = 265_000;
    const before = await today();
    await capAt(before.spent + 10 * cost);
    const reservations = await Promise.all(Array.from({ length: 10 }, async () => reserveTestCategory(user)));
    reservationIds.push(...reservations.map(({ id }) => id));
    const first = await Promise.all(
      reservations.map(async (reservation) => settleTestCategory(reservation, cost)),
    );
    const repeated = await Promise.all(
      reservations.map(async (reservation) => settleTestCategory(reservation, cost)),
    );
    expect(first).toStrictEqual(Array.from({ length: 10 }, () => true));
    expect(repeated).toStrictEqual(Array.from({ length: 10 }, () => false));
    await expect(today()).resolves.toStrictEqual({
      spent: before.spent + 10 * cost,
      calls: before.calls + 10,
    });
    await expect(globalSettings()).resolves.toStrictEqual({ global_enabled: false, disabled_reason: 'cap' });
    await expect(gate(user)).resolves.toStrictEqual({ enabled: false, reason: 'cap', cause: 'cap' });
  });

  it('records the measured cost and stays on under the cap', async () => {
    const user = await consentingUser('spend-under', users);
    const before = await today();
    const reservation = await reserveTestCategory(user);
    reservationIds.push(reservation.id);
    await expect(settleTestCategory(reservation, 250)).resolves.toBe(true);
    await expect(today()).resolves.toStrictEqual({ spent: before.spent + 250, calls: before.calls + 1 });
    await expect(globalSettings()).resolves.toStrictEqual({ global_enabled: true, disabled_reason: null });
  });

  it('books the entire admitted ceiling for an ambiguous gateway failure', async () => {
    const user = await consentingUser('spend-ambiguous-http', users);
    const before = await today();
    const ceiling = 265_000;
    await capAt(before.spent + ceiling);
    const reservation = await reserveTestCategory(user);
    reservationIds.push(reservation.id);
    await asUser(user, async (ctx) => {
      await ctx.tx`select nett.ai_settle_call(${reservation.id}, 'outage', 20, 40, 0, 10,
        'http_503_estimated_cost', null)`;
    });
    await expect(today()).resolves.toStrictEqual({ spent: before.spent + ceiling, calls: before.calls + 1 });
    await expect(globalSettings()).resolves.toStrictEqual({ global_enabled: false, disabled_reason: 'cap' });
  });

  it('latches and settles the cap when a recipient is being deleted', async () => {
    const owner = await consentingUser('cap-admin-deleting', users);
    const other = await consentingUser('cap-admin-available', users);
    await testSql()`insert into nett.admins (user_id) values (${owner.userId}), (${other.userId})`;
    const before = await today();
    const ceiling = 265_000;
    await capAt(before.spent + ceiling);
    const reservation = await reserveTestCategory(owner);
    reservationIds.push(reservation.id);

    const settled = await testSql().begin(async (tx) => {
      await tx`select 1 from auth.users where id = ${owner.userId} for update`;
      const result = await settleTestCategory(reservation, ceiling);
      await tx`delete from auth.users where id = ${owner.userId}`;
      return result;
    });
    expect(settled).toBe(true);
    await expect(today()).resolves.toStrictEqual({ spent: before.spent + ceiling, calls: before.calls + 1 });
    await expect(globalSettings()).resolves.toStrictEqual({ global_enabled: false, disabled_reason: 'cap' });
    const notifications = await testSql()`select title from nett.notifications
      where owner_id = ${other.userId} and dedupe_key like 'ai-cap:%'`;
    expect([...notifications]).toStrictEqual([{ title: 'Nett AI reached its cap' }]);
  });

  it("leaves an admin's manual off in place when an admitted call settles", async () => {
    const user = await consentingUser('spend-manual', users);
    const { spent } = await today();
    const cost = 265_000;
    await capAt(spent + cost);
    const reservation = await reserveTestCategory(user);
    reservationIds.push(reservation.id);
    await switchedOff('manual', '2026-12-01T00:00:00Z');
    await expect(settleTestCategory(reservation, cost)).resolves.toBe(true);
    await expect(globalSettings()).resolves.toStrictEqual({
      global_enabled: false,
      disabled_reason: 'manual',
    });
  });

  it('keeps a prior-day cap latched and refuses admission after rollover', async () => {
    const user = await consentingUser('spend-latched', users);
    await switchedOff('cap', await colomboNoon(2));
    await testSql()`update nett.ai_settings set cap_reenables_next_day = false where id`;
    const before = await today();
    const reservation = await reserveTestCategory(user);
    expect(reservation.refusal).toBe('cap');
    await expect(today()).resolves.toStrictEqual(before);
    await expect(globalSettings()).resolves.toStrictEqual({ global_enabled: false, disabled_reason: 'cap' });
  });

  it('calls the model for two explains at once, with no lock held on the spend or the settings', async () => {
    const people = await Promise.all([
      consentingUser('spend-explain-a', users),
      consentingUser('spend-explain-b', users),
    ]);
    await testSql()`insert into nett.ai_spend_daily (day) values ((now() at time zone 'Asia/Colombo')::date)
      on conflict (day) do nothing`;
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

  it('admits only one concurrent live request under the remaining cap and alerts operators once', async () => {
    const amount = 265_000;
    const before = await today();
    await capAt(before.spent + amount);
    await testSql()`update nett.ai_settings set cap_reenables_next_day = false where id`;
    const [first, second] = await Promise.all([
      consentingUser('reserve-first', users),
      consentingUser('reserve-second', users),
    ]);
    await testSql()`insert into nett.admins (user_id) values (${first.userId})`;
    const reservations = await Promise.all([reserveTestCategory(first), reserveTestCategory(second)]);
    reservationIds.push(...reservations.map(({ id }) => id));
    expect(reservations.map((reservation) => reservationResult(reservation)).toSorted()).toStrictEqual([
      'admitted',
      'cap',
    ]);
    await Promise.all(
      reservations
        .filter(({ refusal }) => refusal === null)
        .map(async ({ person, id }) =>
          asUser(
            person,
            async (ctx) => ctx.tx`
          select nett.ai_settle_call(${id}, 'ok', 20, 42, 0, ${amount}, null, null)`,
          ),
        ),
    );
    await expect(globalSettings()).resolves.toStrictEqual({ global_enabled: false, disabled_reason: 'cap' });
    await expect(today()).resolves.toMatchObject({ spent: before.spent + amount, calls: before.calls + 1 });
    const notices = await testSql()<{ owner_id: string }[]>`
      select owner_id from nett.notifications where owner_id in (${first.userId}, ${second.userId})
        and kind = 'alert' and url = '/admin'`;
    expect([...notices]).toStrictEqual([{ owner_id: first.userId }]);
    await testSql()`update nett.ai_settings set disabled_at = now() - interval '2 days' where id`;
    await expect(gate(first)).resolves.toMatchObject({ reason: 'cap' });
  });

  it('books the charge once when the owner call row is removed during a request', async () => {
    const member = await consentingUser('reserve-reset-safe', users);
    const before = await today();
    const reservation = await reserveTestCategory(member);
    reservationIds.push(reservation.id);
    expect(reservation.refusal).toBeNull();
    await testSql()`delete from nett.ai_calls where owner_id = ${member.userId} and id = ${reservation.id}`;
    const first = await settleTestCategory(reservation, 225);
    const repeated = await settleTestCategory(reservation, 225);
    expect([first, repeated]).toStrictEqual([true, false]);
    await expect(today()).resolves.toStrictEqual({ spent: before.spent + 225, calls: before.calls + 1 });
  });

  it.each(['answered', 'abandoned'] as const)(
    'latches the cap when a prior-day request is %s',
    async (outcome) => {
      const member = await consentingUser('reserve-late', users);
      const amount = 265_000;
      const before = await today();
      await capAt(before.spent + amount);
      await testSql()`update nett.ai_settings set cap_reenables_next_day = false where id`;
      const reservation = await reserveTestCategory(member);
      reservationIds.push(reservation.id);
      expect(reservation.refusal).toBeNull();
      await moveReservationBeforeMidnight(reservation.id);
      // Exhaust the applicable cap at the point when the older claim settles.
      await capAt(amount);
      await finalizePriorDay(outcome, reservation);
      await expect(globalSettings()).resolves.toStrictEqual({
        global_enabled: false,
        disabled_reason: 'cap',
      });
      await expect(today()).resolves.toStrictEqual(before);
    },
  );

  it('counts a reserved explanation in the rolling rate window after Start over removed its log', async () => {
    const member = await consentingUser('rate-reset-safe', users);
    const reserved = await reserveTestExplanation(member, NOW);
    reservationIds.push(reserved.id);
    expect(reserved.refusal).toBeNull();
    await testSql()`delete from nett.ai_calls where owner_id = ${member.userId} and id = ${reserved.id}`;
    await expect(reserveTestExplanation(member, NOW)).rejects.toMatchObject({
      code: 'rate_limited',
      detail: { retryAfter: 3600 },
    });
  });

  it('limits the admin snapshot and controls to operators with only aggregate data', async () => {
    const [operator, member] = await Promise.all([
      consentingUser('admin-operator', users),
      consentingUser('admin-member', users),
    ]);
    await testSql()`insert into nett.admins (user_id) values (${operator.userId})`;
    await testSql()`
      insert into nett.ai_calls (owner_id, kind, model, prompt_version, price_version, started_at,
        latency_ms, outcome, error_code, cost_micro_usd)
      values (${member.userId}, 'category', 'sample internal label', 'sample private prompt',
        'test', now(), 20, 'outage', 'sample error content', 17)`;
    await expect(asUser(member, readAiAdmin)).rejects.toMatchObject({ code: 'not_found' });
    await expect(asUser(member, async (ctx) => writeAiAdmin(ctx, { enabled: false }))).rejects.toMatchObject({
      code: 'not_found',
    });
    const view = await asUser(operator, readAiAdmin);
    expect(view.calls).toContainEqual(
      expect.objectContaining({
        kind: 'category',
        model: 'other',
        prompt_version: 'other',
      }),
    );
    const response = JSON.stringify(view);
    expect([
      /sample private prompt|sample internal label|sample error content/u.test(response),
      response.includes(member.userId),
    ]).toStrictEqual([false, false]);
    await asUser(operator, async (ctx) => writeAiAdmin(ctx, { enabled: false, capMicroUsd: 4_000_000 }));
    await expect(gate(member)).resolves.toMatchObject({ cause: 'global' });
  });

  it('files a high-confidence category outside the model transaction and preserves the money line', async () => {
    const user = await consentingUser('category-lease', users);
    const world = await asUser(user, async (ctx) => seedWorld(ctx), { now: NOW });
    const moneyLines = async () => [
      ...(await testSql()`
      select id, account_id, amount_minor, currency from nett.ledger_lines
      where transaction_id = ${world.bill} and account_id = ${world.cash}`),
    ];
    const original = await moneyLines();
    await asUser(user, async (ctx) => enqueueCategoryJobs(ctx, [world.bill], true), { now: NOW });
    const leases = await claimAiCategories(testSql(), NOW, 4);
    const lease = fixtureLease(leases, user);
    const ports: AiPorts = {
      model: {
        ...PORTS.model,
        async decideCategory(input, signal) {
          expect(signal.aborted).toBe(false);
          await expect(lockProbe()).resolves.toBe('ok');
          const categoryRef = categoryFixtureRef(input.categories);
          return {
            value: {
              needsOwnerBps: 0,
              businessKnownBps: 10_000,
              categories: [{ ref: categoryRef, scoreBps: 8500 }],
            },
            usage: { model: 'gpt-6-luna', inputTokens: 100, outputTokens: 0, latencyMs: 20 },
          };
        },
      },
    };
    await runCategoryLease(testSql(), lease, ports, () => NOW);
    await expect(moneyLines()).resolves.toStrictEqual(original);
    const [row] = await testSql()`
      select t.classified_via, q.status, d.outcome, d.top_category_id
      from nett.questions q join nett.transactions t on t.id = q.transaction_id
      join nett.ai_decisions d on d.question_id = q.id
      where q.id = ${world.billQuestion}`;
    expect(row).toMatchObject({
      classified_via: 'ai',
      status: 'auto_resolved',
      outcome: 'auto_filed',
      top_category_id: world.subscriptions,
    });
  });

  it('yields to hard account deletion before locking a category payment or calling the model', async () => {
    const user = await consentingUser('category-hard-delete', users);
    const world = await asUser(user, async (ctx) => seedWorld(ctx), { now: NOW });
    await asUser(user, async (ctx) => enqueueCategoryJobs(ctx, [world.bill], true), { now: NOW });
    const lease = fixtureLease(await claimAiCategories(testSql(), NOW, 4), user);
    const decideCategory = vi.fn<AiPorts['model']['decideCategory']>(PORTS.model.decideCategory);

    const ownerGone = await testSql().begin(async (tx) => {
      await tx`select 1 from auth.users where id = ${user.userId} for update`;
      await runCategoryLease(testSql(), lease, { model: { ...PORTS.model, decideCategory } }, () => NOW);
      const deleted = await tx`delete from auth.users where id = ${user.userId}`;
      return deleted.count;
    });
    expect(ownerGone).toBe(1);
    expect(decideCategory).not.toHaveBeenCalled();
  });

  it('refuses a negative or absurd cost and a caller who is not signed in, writing nothing', async () => {
    const user = await consentingUser('spend-refused', users);
    const before = await today();
    const reservation = await reserveTestCategory(user);
    reservationIds.push(reservation.id);
    const negative = await outcomeOf(settleTestCategory(reservation, -1));
    const absurd = await outcomeOf(settleTestCategory(reservation, 100_000_001));
    const anonymous = await anonymousSpend();
    expect({ negative, absurd, anonymous, after: await today() }).toStrictEqual({
      negative: '22023',
      absurd: '22023',
      anonymous: '42501',
      after: before,
    });
  });
});
