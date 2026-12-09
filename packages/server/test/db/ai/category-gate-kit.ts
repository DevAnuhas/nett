import { one } from '../../../src/db.ts';
import { reserveLiveBudget } from '../../../src/ai/budget.ts';
import type { CategoryLease } from '../../../src/ai/category-queue.ts';
import { EXPLAIN_SETTINGS } from '../../../src/ai/config.ts';
import { reserveCall } from '../../../src/ai/rate.ts';
import { finalizeAbandonedAiBudget } from '../../../src/system.ts';
import type { TestUser } from '../helpers.ts';
import { asUser, supabaseAdminSql } from '../helpers.ts';

export { readAiAdmin, writeAiAdmin } from '../../../src/ai/admin.ts';
export { enqueueCategoryJobs } from '../../../src/ai/category-queue.ts';
export { feedQuietJobs } from './feed-quiet-kit.ts';
export { runCategoryLease } from '../../../src/ai/category-worker.ts';
export { LAUNCH_SMOKE_ID, runAiLaunchSmoke } from '../../../src/ai/launch-smoke.ts';
export { claimAiCategories } from '../../../src/system.ts';

export interface TestReservation {
  person: TestUser;
  id: string;
  refusal: 'off' | 'cap' | null;
}

export function reservationResult(reservation: TestReservation): string {
  return reservation.refusal ?? 'admitted';
}

export async function removeFixtureReservations(
  ids: readonly string[],
  owners: readonly TestUser[],
): Promise<void> {
  const admin = supabaseAdminSql();
  try {
    await admin`delete from nett.ai_budget_reservations r where r.call_id = any(${[...ids]}::uuid[])
      or exists (select 1 from nett.ai_calls c where c.id = r.call_id and c.owner_id = any(${owners.map((u) => u.userId)}::uuid[]))`;
  } finally {
    await admin.end({ timeout: 5 });
  }
}

export async function moveReservationBeforeMidnight(id: string): Promise<void> {
  const admin = supabaseAdminSql();
  try {
    await admin`update nett.ai_budget_reservations set
      day = (now() at time zone 'Asia/Colombo')::date - 1,
      created_at = now() - interval '2 hours'
      where call_id = ${id}`;
  } finally {
    await admin.end({ timeout: 5 });
  }
}

export async function pruneFixtureReservation(id: string): Promise<void> {
  const admin = supabaseAdminSql();
  try {
    await admin`update nett.ai_budget_reservations
      set settled_at = now() - interval '31 days' where call_id = ${id}`;
    await finalizeAbandonedAiBudget(admin, new Date());
  } finally {
    await admin.end({ timeout: 5 });
  }
}

export async function finalizePriorDay(
  outcome: 'answered' | 'abandoned',
  reservation: TestReservation,
): Promise<void> {
  if (outcome === 'answered') {
    await settleTestCategory(reservation, 265_000);
    return;
  }
  const admin = supabaseAdminSql();
  try {
    const { now } = one(await admin<{ now: Date }[]>`select now()`);
    await finalizeAbandonedAiBudget(admin, now);
  } finally {
    await admin.end({ timeout: 5 });
  }
}

export async function settleTestCategory(reservation: TestReservation, amount: number): Promise<boolean> {
  return asUser(
    reservation.person,
    async (ctx) =>
      one(
        await ctx.tx<{ settled: boolean }[]>`
    select nett.ai_settle_call(${reservation.id}, 'ok', 20, 42, 0, ${amount}, null, null) as settled`,
      ).settled,
  );
}

export async function reserveTestCategory(person: TestUser): Promise<TestReservation> {
  return asUser(person, async (ctx) => {
    const row = one(
      await ctx.tx<{ id: string }[]>`
      insert into nett.ai_calls (kind, model, prompt_version, price_version, started_at, latency_ms, outcome, error_code)
      values ('category', 'gpt-6-luna', 'category-1', 'test', now(), 0, 'outage', 'in_flight') returning id`,
    );
    return { person, id: row.id, refusal: await reserveLiveBudget(ctx, row.id) };
  });
}

export async function reserveTestExplanation(person: TestUser, now: Date): Promise<TestReservation> {
  return asUser(
    person,
    async (ctx) => {
      const id = await reserveCall(ctx, EXPLAIN_SETTINGS, 1);
      return { person, id, refusal: await reserveLiveBudget(ctx, id) };
    },
    { now },
  );
}

export function fixtureLease(leases: readonly CategoryLease[], user: TestUser): CategoryLease {
  const lease = leases.find(({ owner_id }) => owner_id === user.userId);
  if (lease === undefined) throw new Error('expected the synthetic category lease');
  return lease;
}

export function categoryFixtureRef(categories: readonly { name: string; ref: string }[]): string {
  const category = categories.find(({ name }) => name === 'Subscriptions');
  if (category === undefined) throw new Error('expected the seeded account category');
  return category.ref;
}
