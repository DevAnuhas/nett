/**
 * The Subscriptions page's numbers (nett.admin_billing_snapshot, docs/admin.md §2-3): admins only,
 * aggregates only, never an id, and people counts under 5 hidden.
 *
 * The snapshot counts every account in the database, so it is read in one repeatable-read
 * transaction that is rolled back: the baseline, then rows added in two phases with a snapshot
 * after each, all in one consistent view, leaving nothing behind. Phase A leaves some cells small
 * (hidden, total rounded); phase B brings every cell to 5 or more, so each count is exact and a
 * miscount fails. Nothing here updates a row other files write (today's daily counters): a
 * repeatable-read transaction may not.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ENTITLEMENT } from '@nett/core/billing.ts';
import type { StoreEntitlement } from '@nett/core/billing.ts';
import type { Sql, TxSql } from '../../../src/db.ts';
import { asUser, createTestUser, deleteTestUsers, supabaseAdminSql } from '../helpers.ts';
import type { TestUser } from '../helpers.ts';
import { codeOf } from '../platform/outcomes.ts';
import { HOUR, entitlement, inRollback } from './kit.ts';

const UUID_ANYWHERE = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/iu;

interface Cell {
  state: string;
  environment: string | null;
  count: number | null;
}

interface Snapshot {
  people: Cell[];
  people_total: number;
  trials: { day: string; started: number | null; converted: number | null }[];
  events: { day: string; type: string; state: string; reason: string | null; count: number }[];
  last_event_at: string | null;
  read_errors: { day: string; count: number }[];
  customer_deletions: { waiting: number; retrying: number; given_up: number };
}

interface Deletions {
  waiting: number;
  retrying: number;
  given_up: number;
}

/** What one rolled-back run saw: the baseline, the days, the event type, and both snapshots. */
interface Run {
  base: number[];
  today: string;
  quietDay: string;
  deletions: Deletions;
  type: string;
  received: string;
  phaseA: Snapshot;
  phaseB: Snapshot;
}

type CellKey = readonly [state: string, environment: string | null];

const GRID: readonly CellKey[] = [
  ['trial', 'production'],
  ['active', 'production'],
  ['grace', 'production'],
  ['lapsed', 'production'],
  ['trial', 'sandbox'],
  ['active', 'sandbox'],
  ['grace', 'sandbox'],
  ['lapsed', 'sandbox'],
  ['none', null],
];

/** Rows each phase adds per grid cell. Phase A's one `none` is the admin. */
const PHASE_A = [1, 1, 3, 1, 5, 0, 0, 0, 1];
const PHASE_B = [4, 4, 2, 4, 0, 5, 5, 5, 4];

function small(n: number): number | null {
  return n < 5 ? null : n;
}

function plus(base: readonly number[], ...added: (readonly number[])[]): number[] {
  return base.map((n, i) => {
    let sum = n;
    for (const a of added) sum += a[i] ?? 0;
    return sum;
  });
}

function people(counts: readonly number[]): Cell[] {
  return GRID.map(([state, environment], i) => ({ state, environment, count: small(counts[i] ?? 0) }));
}

function total(counts: readonly number[]): number {
  let sum = 0;
  for (const n of counts) sum += n;
  return sum;
}

function roundedTotal(counts: readonly number[]): number {
  return counts.some((n) => n < 5) ? Math.round(total(counts) / 5) * 5 : total(counts);
}

/** A user inside the transaction (the bootstrap trigger makes its profile). */
async function userIn(tx: TxSql, label: string): Promise<string> {
  const id = crypto.randomUUID();
  await tx`
    insert into auth.users (id, instance_id, aud, role, email, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
    values (${id}, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
            ${`${label}-${id.slice(0, 8)}@nett.test`}, '{}', '{}', now(), now())`;
  return id;
}

/** The entitlement that puts its owner in a cell. */
function rowFor([state, environment]: CellKey): StoreEntitlement {
  const future = new Date(Date.now() + 10 * 24 * HOUR);
  const env = environment === 'sandbox' ? 'sandbox' : 'production';
  if (state === 'trial') return entitlement({ periodType: 'trial', environment: env, expiresAt: future });
  if (state === 'grace') return entitlement({ billingIssue: true, environment: env, expiresAt: future });
  if (state === 'lapsed') return entitlement({ environment: env, expiresAt: new Date(Date.now() - HOUR) });
  return entitlement({ environment: env, expiresAt: future });
}

/**
 * Inserted directly as the table's owner, not through billing_replace_entitlement: the writer also
 * bumps today's daily counters (other files bump them concurrently). Its counting is tested on its
 * own in schema.test.ts.
 */
async function insertRow(tx: TxSql, owner: string, e: StoreEntitlement): Promise<void> {
  await tx`
    insert into nett.entitlements (owner_id, entitlement, active, period_type, store, environment,
      product_id, expires_at, will_renew, billing_issue_at, refreshed_at)
    values (${owner}, ${ENTITLEMENT}, ${e.active}, ${e.periodType}, ${e.store}, ${e.environment}, ${e.productId},
      ${e.expiresAt}, ${e.willRenew}, ${e.billingIssue ? new Date() : null}, now())`;
}

/** Adds `counts[i]` people to grid cell i: an entitlement each, or no row for `none`. */
async function addPeople(tx: TxSql, counts: readonly number[]): Promise<void> {
  for (const [i, cell] of GRID.entries()) {
    for (let n = 0; n < (counts[i] ?? 0); n += 1) {
      // oxlint-disable-next-line no-await-in-loop -- one transaction: its statements run in order
      const owner = await userIn(tx, `snap-${cell[0]}`);
      // oxlint-disable-next-line no-await-in-loop -- one transaction: its statements run in order
      if (cell[0] !== 'none') await insertRow(tx, owner, rowFor(cell));
    }
  }
}

/** Each grid cell's raw count, read directly (the state rule itself is tested in schema.test.ts). */
async function rawCells(tx: TxSql): Promise<number[]> {
  const rows = await tx<{ state: string; environment: string | null; n: number }[]>`
    select s.state, s.environment, count(*)::int as n from (
      select e.environment, nett.billing_state(e.active, e.period_type, e.expires_at, e.billing_issue_at, now()) as state
      from nett.entitlements e join nett.profiles p on p.owner_id = e.owner_id where not p.is_demo
      union all
      select null, 'none' from nett.profiles p
      where not p.is_demo and not exists (select 1 from nett.entitlements e where e.owner_id = p.owner_id)
    ) s group by 1, 2`;
  return GRID.map(([state, env]) => rows.find((r) => r.state === state && r.environment === env)?.n ?? 0);
}

async function days(tx: TxSql): Promise<{ today: string; quiet: string; received: string }> {
  // 20 days back: inside the snapshot's 30 days, and a day no other test writes.
  const [row] = await tx<{ today: string; quiet: string; received: string }[]>`
    select nett.billing_day(now())::text as today, (nett.billing_day(now()) - 20)::text as quiet,
           now()::text as received`;
  if (row === undefined) throw new Error('no days');
  return row;
}

async function deletionCounts(tx: TxSql): Promise<Deletions> {
  const [row] = await tx<Deletions[]>`
    select count(*) filter (where given_up_at is null and attempts = 0)::int as waiting,
           count(*) filter (where given_up_at is null and attempts > 0)::int as retrying,
           count(*) filter (where given_up_at is not null)::int as given_up
    from nett.deletion_followups where kind = 'revenuecat_customer'`;
  if (row === undefined) throw new Error('no counts');
  return row;
}

/**
 * The rest of what phase B adds: a demo with no row (never counted), two events of a type only this
 * run uses, the quiet day's counters (3 trials started, 6 converted, 7 read errors), and two
 * RevenueCat deletions, one given up. The event type.
 */
async function addTheRest(tx: TxSql, quietDay: string): Promise<string> {
  const demo = await userIn(tx, 'snap-demo');
  await tx`update nett.profiles set is_demo = true where owner_id = ${demo}`;
  const type = `ZZSNAP_${crypto.randomUUID().replaceAll('-', '').slice(0, 12).toUpperCase()}`;
  await tx`select nett.billing_event_begin(${`evt-${crypto.randomUUID()}`}, ${type}, 'sandbox', now())`;
  const ignored = `evt-${crypto.randomUUID()}`;
  await tx`select nett.billing_event_begin(${ignored}, ${type}, 'sandbox', now())`;
  await tx`select nett.billing_event_finish(${ignored}, 'ignored', 'not_a_person', now())`;
  await tx`
    insert into nett.billing_daily (day, read_errors, trials_started, trials_converted)
    values (${quietDay}::date, 7, 3, 6)`;
  await tx`select nett.queue_deletion_followup('revenuecat_customer', ${crypto.randomUUID()}, now())`;
  const stuck = crypto.randomUUID();
  await tx`select nett.queue_deletion_followup('revenuecat_customer', ${stuck}, now())`;
  await tx`select nett.give_up_deletion_followup('revenuecat_customer', ${stuck}, now(), 'http_500')`;
  return type;
}

/** The snapshot as `userId`, then back to the owner's role for more writes. */
async function snapshotAs(tx: TxSql, userId: string): Promise<Snapshot> {
  await tx`select set_config('request.jwt.claims', ${JSON.stringify({ sub: userId, role: 'authenticated' })}, true),
                  set_config('request.jwt.claim.sub', ${userId}, true)`;
  await tx.unsafe('set local role authenticated');
  const [row] = await tx<{ s: Snapshot }[]>`select nett.admin_billing_snapshot() as s`;
  await tx.unsafe('reset role');
  if (row === undefined) throw new Error('no snapshot');
  return row.s;
}

async function takeRun(admin: Sql): Promise<Run> {
  return inRollback(
    async (tx) => {
      const base = await rawCells(tx);
      const when = await days(tx);
      const deletions = await deletionCounts(tx);
      const operator = await userIn(tx, 'snap-admin');
      await tx`insert into nett.admins (user_id) values (${operator})`;
      // The admin is phase A's one `none`.
      await addPeople(tx, [...PHASE_A.slice(0, 8), 0]);
      const phaseA = await snapshotAs(tx, operator);
      await addPeople(tx, PHASE_B);
      const type = await addTheRest(tx, when.quiet);
      const phaseB = await snapshotAs(tx, operator);
      return {
        base,
        today: when.today,
        quietDay: when.quiet,
        received: when.received,
        deletions,
        type,
        phaseA,
        phaseB,
      };
    },
    { sql: admin, isolation: 'repeatable read' },
  );
}

describe('nett.admin_billing_snapshot', () => {
  let admin: Sql;
  let run: Run;
  const users: TestUser[] = [];

  beforeAll(async () => {
    admin = supabaseAdminSql();
    run = await takeRun(admin);
  });

  afterAll(async () => {
    await deleteTestUsers(...users);
    await admin.end({ timeout: 5 });
  });

  it('refuses anyone who is not an admin', async () => {
    const member = await createTestUser('snap-member');
    users.push(member);
    await expect(
      asUser(member, async ({ tx }) => tx`select nett.admin_billing_snapshot()`).catch(codeOf),
    ).resolves.toBe('42501');
  });

  it('refuses anonymous callers', async () => {
    const outcome = await inRollback(
      async (tx) => {
        await tx.unsafe('set local role anon');
        return tx`select nett.admin_billing_snapshot()`.catch(codeOf);
      },
      { sql: admin },
    );
    expect(outcome).toBe('42501');
  });

  it('counts people in every state and environment exactly once each cell holds 5, demo left out', () => {
    const counts = plus(run.base, PHASE_A, PHASE_B);
    expect(counts.every((n) => n >= 5)).toBe(true);
    expect(run.phaseB.people).toStrictEqual(people(counts));
    expect(run.phaseB.people_total).toBe(total(counts));
  });

  it('hides cells under 5 and rounds the total to 5 while any is hidden', () => {
    const counts = plus(run.base, PHASE_A);
    expect(run.phaseA.people).toStrictEqual(people(counts));
    expect(run.phaseA.people_total).toBe(roundedTotal(counts));
  });

  it('shows 30 days of trials, hiding counts under 5', () => {
    expect(run.phaseB.trials).toHaveLength(30);
    expect(run.phaseB.trials[0]?.day).toBe(run.today);
    expect(run.phaseB.trials.find((t) => t.day === run.quietDay)).toStrictEqual({
      day: run.quietDay,
      started: null,
      converted: 6,
    });
  });

  it('shows 30 days of RevenueCat read errors, exactly', () => {
    expect(run.phaseB.read_errors).toHaveLength(30);
    expect(run.phaseB.read_errors.find((r) => r.day === run.quietDay)).toStrictEqual({
      day: run.quietDay,
      count: 7,
    });
  });

  it('counts webhook events by day, type, state and reason, exactly, with the newest one’s time', () => {
    expect(run.phaseB.events.filter((e) => e.type === run.type)).toStrictEqual([
      { day: run.today, type: run.type, state: 'ignored', reason: 'not_a_person', count: 1 },
      { day: run.today, type: run.type, state: 'processing', reason: null, count: 1 },
    ]);
    expect(Date.parse(String(run.phaseB.last_event_at))).toBeGreaterThanOrEqual(Date.parse(run.received));
  });

  it('counts the RevenueCat customers deleted accounts left: waiting, retrying, given up', () => {
    expect(run.phaseB.customer_deletions).toStrictEqual({
      waiting: run.deletions.waiting + 1,
      retrying: run.deletions.retrying,
      given_up: run.deletions.given_up + 1,
    });
  });

  it('never returns an id', () => {
    expect(UUID_ANYWHERE.test(JSON.stringify([run.phaseA, run.phaseB]))).toBe(false);
  });

  it('hides people counts under 5, zero included', async () => {
    const hidden = await inRollback(
      async (tx) => [
        ...(await tx<{ n: number | null }[]>`
          select nett.billing_small(0) as n union all select nett.billing_small(4)
          union all select nett.billing_small(5) union all select nett.billing_small(12)`),
      ],
      { sql: admin },
    );
    expect(hidden.map((r) => r.n)).toStrictEqual([null, null, 5, 12]);
  });
});
