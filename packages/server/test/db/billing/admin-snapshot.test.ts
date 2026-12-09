/**
 * The Subscriptions page's numbers (nett.admin_billing_snapshot, docs/admin.md §2-3): admins only,
 * aggregates only, never an id, and people counts under 5 hidden.
 *
 * The snapshot counts every account in the database, so it is read in one repeatable-read
 * transaction that is rolled back: it reads the baseline, adds known rows, and takes the snapshot,
 * all in one consistent view, leaving nothing behind. The tests then compare the snapshot with
 * baseline + what was added.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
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

interface Counters {
  day: string;
  read_errors: number;
  trials_started: number;
  trials_converted: number;
}

interface Deletions {
  waiting: number;
  retrying: number;
  given_up: number;
}

/** What one rolled-back run saw: the baseline, what it added, and the snapshot. */
interface Run {
  base: number[];
  counters: Counters;
  deletions: Deletions;
  type: string;
  received: string;
  snapshot: Snapshot;
}

const GRID: readonly [string, string | null][] = [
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

/** What the run adds per grid cell (see addRows): the admin and the converted one are counted too. */
const ADDED = [1, 1, 3, 1, 5, 0, 0, 0, 1];

function small(n: number): number | null {
  return n < 5 ? null : n;
}

function expectedCells(run: Run): number[] {
  return run.base.map((n, i) => n + (ADDED[i] ?? 0));
}

function expectedPeople(run: Run): Cell[] {
  const cells = expectedCells(run);
  return GRID.map(([state, environment], i) => ({ state, environment, count: small(cells[i] ?? 0) }));
}

function roundedTotal(cells: number[]): number {
  const total = cells.reduce((a, b) => a + b, 0);
  return cells.some((n) => n < 5) ? Math.round(total / 5) * 5 : total;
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

async function write(tx: TxSql, owner: string, e: StoreEntitlement): Promise<void> {
  await tx`
    select nett.billing_replace_entitlement(${owner}, ${e.active}, ${e.periodType}, ${e.store},
      ${e.environment}, ${e.productId}, ${e.expiresAt}, ${e.willRenew}, ${e.billingIssue}, now())`;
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

async function todayCounters(tx: TxSql): Promise<Counters> {
  const [row] = await tx<Counters[]>`
    select nett.billing_day(now())::text as day,
      coalesce(b.read_errors, 0) as read_errors, coalesce(b.trials_started, 0) as trials_started,
      coalesce(b.trials_converted, 0) as trials_converted
    from (select 1) one left join nett.billing_daily b on b.day = nett.billing_day(now())`;
  if (row === undefined) throw new Error('no counters');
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

/** Owners with these entitlements, one each, written in order. */
async function ownersWith(tx: TxSql, label: string, rows: StoreEntitlement[]): Promise<string[]> {
  const owners: string[] = [];
  for (const row of rows) {
    // oxlint-disable-next-line no-await-in-loop -- one transaction: its statements run in order
    const owner = await userIn(tx, label);
    // oxlint-disable-next-line no-await-in-loop -- one transaction: its statements run in order
    await write(tx, owner, row);
    owners.push(owner);
  }
  return owners;
}

/**
 * Adds, per cell (ADDED): an admin with no row (none); a demo with no row (not counted); five sandbox
 * trials, the first written twice (counted once); three production grace rows; one lapsed; one
 * trial converted to a paid period (production active); two events of a type only this run uses;
 * two read errors; two RevenueCat deletions, one given up. Returns the admin's id and the type.
 */
async function addRows(tx: TxSql): Promise<{ operator: string; type: string }> {
  const operator = await userIn(tx, 'snap-admin');
  await tx`insert into nett.admins (user_id) values (${operator})`;
  const demo = await userIn(tx, 'snap-demo');
  await tx`update nett.profiles set is_demo = true where owner_id = ${demo}`;
  const future = new Date(Date.now() + 10 * 24 * HOUR);
  const trial = entitlement({ periodType: 'trial', environment: 'sandbox', expiresAt: future });
  const [first = ''] = await ownersWith(
    tx,
    'snap-trial',
    Array.from({ length: 5 }, () => trial),
  );
  await write(tx, first, trial);
  await ownersWith(
    tx,
    'snap-grace',
    Array.from({ length: 3 }, () => entitlement({ billingIssue: true, expiresAt: future })),
  );
  await ownersWith(tx, 'snap-lapsed', [entitlement({ expiresAt: new Date(Date.now() - HOUR) })]);
  const [converted = ''] = await ownersWith(tx, 'snap-convert', [
    entitlement({ periodType: 'trial', expiresAt: future }),
  ]);
  await write(tx, converted, entitlement({ periodType: 'normal', expiresAt: future }));
  const type = `ZZSNAP_${crypto.randomUUID().replaceAll('-', '').slice(0, 12).toUpperCase()}`;
  await tx`select nett.billing_event_begin(${`evt-${crypto.randomUUID()}`}, ${type}, 'sandbox', now())`;
  const ignored = `evt-${crypto.randomUUID()}`;
  await tx`select nett.billing_event_begin(${ignored}, ${type}, 'sandbox', now())`;
  await tx`select nett.billing_event_finish(${ignored}, 'ignored', 'not_a_person', now())`;
  await tx`select nett.billing_record_read_error(now()), nett.billing_record_read_error(now())`;
  await tx`select nett.queue_deletion_followup('revenuecat_customer', ${crypto.randomUUID()}, now())`;
  const stuck = crypto.randomUUID();
  await tx`select nett.queue_deletion_followup('revenuecat_customer', ${stuck}, now())`;
  await tx`select nett.give_up_deletion_followup('revenuecat_customer', ${stuck}, now(), 'http_500')`;
  return { operator, type };
}

/** Calls the snapshot as `userId` (claims and role set for the rest of the transaction). */
async function snapshotAs(tx: TxSql, userId: string): Promise<Snapshot> {
  await tx`select set_config('request.jwt.claims', ${JSON.stringify({ sub: userId, role: 'authenticated' })}, true),
                  set_config('request.jwt.claim.sub', ${userId}, true)`;
  await tx.unsafe('set local role authenticated');
  const [row] = await tx<{ s: Snapshot }[]>`select nett.admin_billing_snapshot() as s`;
  if (row === undefined) throw new Error('no snapshot');
  return row.s;
}

async function takeRun(admin: Sql): Promise<Run> {
  return inRollback(
    async (tx) => {
      const base = await rawCells(tx);
      const counters = await todayCounters(tx);
      const deletions = await deletionCounts(tx);
      const { operator, type } = await addRows(tx);
      const [now] = await tx<{ received: string }[]>`select now()::text as received`;
      return {
        base,
        counters,
        deletions,
        type,
        received: now?.received ?? '',
        snapshot: await snapshotAs(tx, operator),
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

  it('counts people in every state and environment, hiding cells under 5, demo left out', () => {
    expect(run.snapshot.people).toStrictEqual(expectedPeople(run));
  });

  it('rounds the people total to 5 when a cell is hidden', () => {
    expect(run.snapshot.people_total).toBe(roundedTotal(expectedCells(run)));
  });

  it('counts trials started (a trial written twice once) and converted, per Colombo day', () => {
    expect(run.snapshot.trials).toHaveLength(30);
    expect(run.snapshot.trials[0]).toStrictEqual({
      day: run.counters.day,
      started: small(run.counters.trials_started + 6),
      converted: small(run.counters.trials_converted + 1),
    });
  });

  it('counts RevenueCat read errors per day, exactly', () => {
    expect(run.snapshot.read_errors).toHaveLength(30);
    expect(run.snapshot.read_errors[0]).toStrictEqual({
      day: run.counters.day,
      count: run.counters.read_errors + 2,
    });
  });

  it('counts webhook events by day, type, state and reason, exactly, with the newest one’s time', () => {
    expect(run.snapshot.events.filter((e) => e.type === run.type)).toStrictEqual([
      { day: run.counters.day, type: run.type, state: 'ignored', reason: 'not_a_person', count: 1 },
      { day: run.counters.day, type: run.type, state: 'processing', reason: null, count: 1 },
    ]);
    expect(Date.parse(String(run.snapshot.last_event_at))).toBeGreaterThanOrEqual(Date.parse(run.received));
  });

  it('counts the RevenueCat customers deleted accounts left: waiting, retrying, given up', () => {
    expect(run.snapshot.customer_deletions).toStrictEqual({
      waiting: run.deletions.waiting + 1,
      retrying: run.deletions.retrying,
      given_up: run.deletions.given_up + 1,
    });
  });

  it('never returns an id', () => {
    expect(UUID_ANYWHERE.test(JSON.stringify(run.snapshot))).toBe(false);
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
