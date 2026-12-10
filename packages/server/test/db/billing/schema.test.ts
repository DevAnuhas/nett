/**
 * The billing tables and their system functions (migration 20261210121000, docs/billing.md §3, §5):
 * who reads entitlements, who writes them, the once-per-event record, and the hourly jobs' queries.
 * Every test makes its own users; synthetic data only.
 */
import { afterAll, describe, expect, it, onTestFinished, vi } from 'vitest';
import { ENTITLEMENT, accessFrom } from '@nett/core/billing.ts';
import {
  beginBillingEvent,
  billingSubjects,
  finishBillingEvent,
  forgetBillingEvent,
  listMissedRenewals,
  writeEntitlement,
} from '../../../src/system.ts';
import { asUser, createTestUser, deleteTestUsers, supabaseAdminSql, testSql } from '../helpers.ts';
import type { TestUser } from '../helpers.ts';
import { codeOf, outcomes } from '../platform/outcomes.ts';
import { HOUR, MINUTE, entitlement, eventId, inRollback } from './kit.ts';

interface RowView {
  active: boolean;
  period_type: string;
  store: string;
  environment: string;
  product_id: string | null;
  expires_at: Date | null;
  will_renew: boolean;
  billing_issue_at: Date | null;
  refreshed_at: Date;
}

async function rowOf(user: TestUser): Promise<RowView | null> {
  const [row] = await testSql()<RowView[]>`
    select active, period_type, store, environment, product_id, expires_at, will_renew,
           billing_issue_at, refreshed_at
    from nett.entitlements where owner_id = ${user.userId}`;
  return row ?? null;
}

/**
 * Resolves once a backend waits on a lock inside the entitlement writer (its insert blocked by an
 * uncommitted one). The statement text holds parameters, not the owner, so the name is the match.
 */
async function writerWaitsOnLock(): Promise<void> {
  await vi.waitFor(async () => {
    const [row] = await testSql()<{ n: number }[]>`
      select count(*)::int as n from pg_stat_activity
      where wait_event_type = 'Lock' and query like '%billing_replace_entitlement%'`;
    expect(row?.n).toBeGreaterThan(0);
  });
}

/** Every entitlement row the person can read, through RLS. */
async function entitlementsSeenBy(u: TestUser): Promise<{ owner_id: string; period_type: string }[]> {
  return asUser(u, async ({ tx }) => [
    ...(await tx<{ owner_id: string; period_type: string }[]>`
      select owner_id, period_type from nett.entitlements`),
  ]);
}

/** The writer called with raw column values, as a buggy caller might send them. */
async function replaceRaw(
  ownerId: string,
  values: { periodType?: string; store?: string; environment?: string; productId?: string | null },
): Promise<unknown> {
  return testSql()`
    select nett.billing_replace_entitlement(${ownerId}, true, ${values.periodType ?? 'normal'},
      ${values.store ?? 'app_store'}, ${values.environment ?? 'production'},
      ${values.productId === undefined ? 'nett.monthly.sample' : values.productId}, null, true, false, now())`;
}

function firstState(rows: readonly { state: string }[]): string | undefined {
  return rows[0]?.state;
}

interface DailyRow {
  trials_started: number;
  trials_converted: number;
}

function dailyRow(rows: readonly DailyRow[]): DailyRow | null {
  return rows[0] ?? null;
}

/** The first row's `n`, or 0. */
function firstCount(rows: readonly { n: number }[]): number {
  return rows[0]?.n ?? 0;
}

async function eventRow(id: string) {
  const [row] = await testSql()<{ state: string; reason: string | null; claimed_at: Date }[]>`
    select state, reason, claimed_at from nett.billing_events where event_id = ${id}`;
  return row ?? null;
}

describe('nett.entitlements', () => {
  const users: TestUser[] = [];
  afterAll(async () => {
    await deleteTestUsers(...users);
  });

  async function user(label: string): Promise<TestUser> {
    const u = await createTestUser(label);
    users.push(u);
    return u;
  }

  it('shows each person only their own row', async () => {
    const [alice, bob] = await Promise.all([user('ent-alice'), user('ent-bob')]);
    const now = new Date();
    await writeEntitlement(testSql(), alice.userId, entitlement({ periodType: 'trial' }), now);
    await writeEntitlement(testSql(), bob.userId, entitlement({ store: 'promotional' }), now);
    await expect(entitlementsSeenBy(alice)).resolves.toStrictEqual([
      { owner_id: alice.userId, period_type: 'trial' },
    ]);
    await expect(entitlementsSeenBy(bob)).resolves.toStrictEqual([
      { owner_id: bob.userId, period_type: 'normal' },
    ]);
  });

  it('lets nobody insert, update or delete rows through the app role, their own included', async () => {
    const owner = await user('ent-writer');
    await writeEntitlement(testSql(), owner.userId, entitlement(), new Date());
    const attempts = await outcomes([
      asUser(
        owner,
        async ({ tx }) => tx`
        insert into nett.entitlements (owner_id, entitlement, active, period_type, store, environment,
          will_renew, refreshed_at)
        values (${owner.userId}, ${ENTITLEMENT}, true, 'normal', 'app_store', 'production', true, now())`,
      ),
      asUser(
        owner,
        async ({ tx }) => tx`update nett.entitlements set active = true where owner_id = ${owner.userId}`,
      ),
      asUser(owner, async ({ tx }) => tx`delete from nett.entitlements where owner_id = ${owner.userId}`),
    ]);
    expect(outcomesWithoutOk(attempts)).toStrictEqual(['42501', '42501', '42501']);
    await expect(rowOf(owner)).resolves.toMatchObject({ active: true });
  });

  it('keeps the billing tables and every system function out of the app role', async () => {
    const owner = await user('ent-system');
    const attempts = await outcomes([
      asUser(owner, async ({ tx }) => tx`select * from nett.billing_events`),
      asUser(owner, async ({ tx }) => tx`select * from nett.billing_daily`),
      asUser(owner, async ({ tx }) => tx`select nett.billing_event_begin('evt-x', 'TEST', 'sandbox', now())`),
      asUser(
        owner,
        async ({ tx }) => tx`
        select nett.billing_replace_entitlement(${owner.userId}, true, 'normal', 'app_store',
          'production', null, null, true, false, now())`,
      ),
      asUser(owner, async ({ tx }) => tx`select nett.billing_entitlement_absent(${owner.userId}, now())`),
      asUser(
        owner,
        async ({ tx }) => tx`select * from nett.billing_subjects(array[${owner.userId}]::uuid[])`,
      ),
      asUser(owner, async ({ tx }) => tx`select * from nett.billing_missed_renewals(now(), 10)`),
      asUser(owner, async ({ tx }) => tx`select nett.billing_prune(now())`),
      asUser(owner, async ({ tx }) => tx`select nett.billing_record_read_error(now())`),
    ]);
    expect(attempts).toStrictEqual(Array.from({ length: 9 }, () => '42501'));
  });

  it('grants the system functions to the runtime role, and nothing in the tables', async () => {
    const [row] = await testSql()<{ fns: boolean; tables: boolean }[]>`
      select
        bool_and(has_function_privilege('nett_app', f, 'execute')) as fns,
        bool_or(has_table_privilege('nett_app', t, 'select, insert, update, delete')) as tables
      from unnest(array[
        'nett.billing_event_begin(text, text, text, timestamptz)',
        'nett.billing_event_finish(text, text, text, timestamptz, timestamptz)',
        'nett.billing_event_forget(text, timestamptz)',
        'nett.billing_replace_entitlement(uuid, boolean, text, text, text, text, timestamptz, boolean, boolean, timestamptz)',
        'nett.billing_entitlement_absent(uuid, timestamptz)',
        'nett.billing_subjects(uuid[])',
        'nett.billing_missed_renewals(timestamptz, integer)',
        'nett.billing_prune(timestamptz)',
        'nett.billing_record_read_error(timestamptz)'
      ]) f, unnest(array['nett.entitlements', 'nett.billing_events', 'nett.billing_daily']) t`;
    expect(row).toStrictEqual({ fns: true, tables: false });
  });

  it('replaces the row as a whole, and says whether it changed', async () => {
    const owner = await user('ent-replace');
    const first = new Date('2026-12-10T08:00:00.000Z');
    const second = new Date('2026-12-10T09:00:00.000Z');
    const expiresAt = new Date('2027-01-10T08:00:00.000Z');
    await expect(
      writeEntitlement(testSql(), owner.userId, entitlement({ periodType: 'trial', expiresAt }), first),
    ).resolves.toBe('changed');
    await expect(
      writeEntitlement(testSql(), owner.userId, entitlement({ periodType: 'trial', expiresAt }), second),
    ).resolves.toBe('unchanged');
    await expect(rowOf(owner)).resolves.toMatchObject({ refreshed_at: second, period_type: 'trial' });
    await expect(
      writeEntitlement(
        testSql(),
        owner.userId,
        entitlement({
          store: 'play_store',
          environment: 'sandbox',
          productId: null,
          expiresAt: null,
          willRenew: false,
        }),
        second,
      ),
    ).resolves.toBe('changed');
    await expect(rowOf(owner)).resolves.toStrictEqual({
      active: true,
      period_type: 'normal',
      store: 'play_store',
      environment: 'sandbox',
      product_id: null,
      expires_at: null,
      will_renew: false,
      billing_issue_at: null,
      refreshed_at: second,
    });
  });

  it('keeps when Nett first saw a billing issue while it lasts, and clears it after', async () => {
    const owner = await user('ent-issue');
    const t1 = new Date('2026-12-10T08:00:00.000Z');
    const t2 = new Date('2026-12-10T10:00:00.000Z');
    const expiresAt = new Date('2026-12-26T08:00:00.000Z');
    await writeEntitlement(testSql(), owner.userId, entitlement({ billingIssue: true, expiresAt }), t1);
    await expect(
      writeEntitlement(testSql(), owner.userId, entitlement({ billingIssue: true, expiresAt }), t2),
    ).resolves.toBe('unchanged');
    await expect(rowOf(owner)).resolves.toMatchObject({ billing_issue_at: t1, refreshed_at: t2 });
    await expect(writeEntitlement(testSql(), owner.userId, entitlement({ expiresAt }), t2)).resolves.toBe(
      'changed',
    );
    await expect(rowOf(owner)).resolves.toMatchObject({ billing_issue_at: null });
  });

  it('marks a row inactive when RevenueCat knows no entitlement, and writes nothing without one', async () => {
    const [had, never] = await Promise.all([user('ent-had'), user('ent-never')]);
    const now = new Date('2026-12-10T08:00:00.000Z');
    await writeEntitlement(testSql(), had.userId, entitlement({ billingIssue: true }), now);
    await expect(writeEntitlement(testSql(), had.userId, null, now)).resolves.toBe('changed');
    await expect(rowOf(had)).resolves.toMatchObject({
      active: false,
      will_renew: false,
      billing_issue_at: null,
      store: 'app_store',
      product_id: 'nett.monthly.sample',
    });
    await expect(writeEntitlement(testSql(), had.userId, null, now)).resolves.toBe('unchanged');
    await expect(writeEntitlement(testSql(), never.userId, null, now)).resolves.toBe('unchanged');
    await expect(rowOf(never)).resolves.toBeNull();
  });

  it('refuses an owner that does not exist and the demo workspace, which the writer answers as gone', async () => {
    const demo = await user('ent-demo');
    await testSql()`update nett.profiles set is_demo = true where owner_id = ${demo.userId}`;
    const gone = crypto.randomUUID();
    await expect(
      Promise.all([
        writeEntitlement(testSql(), gone, entitlement(), new Date()),
        writeEntitlement(testSql(), gone, null, new Date()),
        writeEntitlement(testSql(), demo.userId, entitlement(), new Date()),
        writeEntitlement(testSql(), demo.userId, null, new Date()),
      ]),
    ).resolves.toStrictEqual(['gone', 'gone', 'gone', 'gone']);
    await expect(
      outcomes([
        testSql()`select nett.billing_replace_entitlement(${gone}, true, 'normal', 'app_store', 'production',
          null, null, true, false, now())`,
        testSql()`select nett.billing_entitlement_absent(${demo.userId}, now())`,
      ]),
    ).resolves.toStrictEqual(['23503', '42501']);
    await expect(rowOf(demo)).resolves.toBeNull();
  });

  it('refuses values outside the contract in every enum column', async () => {
    const owner = await user('ent-checks');
    const bad = await outcomes([
      replaceRaw(owner.userId, { periodType: 'lifetime' }),
      replaceRaw(owner.userId, { store: 'stripe' }),
      replaceRaw(owner.userId, { environment: 'staging' }),
      replaceRaw(owner.userId, { productId: '' }),
      replaceRaw(owner.userId, { productId: 'x'.repeat(256) }),
      replaceRaw(owner.userId, { productId: 'bad\nproduct' }),
    ]);
    expect(bad).toStrictEqual(['23514', '23514', '23514', '23514', '23514', '23514']);
    // Only the table's owner can insert directly: the one entitlement is `nett`.
    const admin = supabaseAdminSql();
    try {
      const [entitlementCheck] = await outcomes([
        admin`insert into nett.entitlements (owner_id, entitlement, active, period_type, store,
          environment, will_renew, refreshed_at)
          values (${owner.userId}, 'pro', true, 'normal', 'app_store', 'production', true, now())`,
      ]);
      expect(entitlementCheck).toBe('23514');
    } finally {
      await admin.end({ timeout: 5 });
    }
  });

  it('counts a trial started once however often it is read, and a conversion to a paid period', async () => {
    // A far-off Colombo day no other test writes, in a transaction that is rolled back.
    const [trial, converts, lapses] = await Promise.all([
      user('cnt-trial'),
      user('cnt-convert'),
      user('cnt-lapse'),
    ]);
    const year = 2090 + Math.floor(Math.random() * 9);
    const at = new Date(`${year}-03-03T06:00:00.000Z`);
    const later = new Date(at.getTime() + HOUR);
    const counted = await inRollback(async (tx) => {
      const replace = async (owner: TestUser, periodType: string, active: boolean, when: Date) =>
        tx`select nett.billing_replace_entitlement(${owner.userId}, ${active}, ${periodType}, 'app_store',
          'production', null, ${new Date(when.getTime() + 14 * 24 * HOUR)}, true, false, ${when})`;
      await replace(trial, 'trial', true, at);
      await replace(trial, 'trial', true, later);
      await replace(converts, 'trial', true, at);
      await replace(converts, 'normal', true, later);
      await replace(lapses, 'trial', true, at);
      await replace(lapses, 'trial', false, later);
      return dailyRow(
        await tx<DailyRow[]>`
        select trials_started, trials_converted from nett.billing_daily where day = ${`${year}-03-03`}::date`,
      );
    });
    expect(counted).toStrictEqual({ trials_started: 3, trials_converted: 1 });
  });

  it('never lets an older read overwrite a newer one: a fresh active row stays when an absent read from before it lands', async () => {
    const owner = await user('ent-stale-absent');
    const t = new Date('2026-12-10T08:00:00.000Z');
    const fresh = new Date(t.getTime() + 5000);
    await writeEntitlement(
      testSql(),
      owner.userId,
      entitlement({ expiresAt: new Date('2027-01-10T08:00:00.000Z') }),
      fresh,
    );
    await expect(writeEntitlement(testSql(), owner.userId, null, t)).resolves.toBe('unchanged');
    await expect(rowOf(owner)).resolves.toMatchObject({ active: true, refreshed_at: fresh });
  });

  it('drops an older replacement too, and writes a read from the same instant', async () => {
    const owner = await user('ent-stale-replace');
    const t = new Date('2026-12-10T08:00:00.000Z');
    const fresh = new Date(t.getTime() + 5000);
    const expiresAt = new Date('2027-01-10T08:00:00.000Z');
    await writeEntitlement(testSql(), owner.userId, entitlement({ periodType: 'normal', expiresAt }), fresh);
    await expect(
      writeEntitlement(testSql(), owner.userId, entitlement({ periodType: 'trial', expiresAt }), t),
    ).resolves.toBe('unchanged');
    await expect(rowOf(owner)).resolves.toMatchObject({ period_type: 'normal', refreshed_at: fresh });
    await expect(
      writeEntitlement(testSql(), owner.userId, entitlement({ willRenew: false, expiresAt }), fresh),
    ).resolves.toBe('changed');
    await expect(rowOf(owner)).resolves.toMatchObject({ will_renew: false });
  });

  it('fences two first writes at once: the older read waits on the newer insert, then changes nothing', async () => {
    const owner = await user('ent-stale-race');
    const t = new Date('2026-12-10T08:00:00.000Z');
    const fresh = new Date(t.getTime() + 5000);
    const expiresAt = new Date('2027-01-10T08:00:00.000Z');
    const older = await testSql().begin(async (tx) => {
      await tx`
        select nett.billing_replace_entitlement(${owner.userId}, true, 'normal', 'app_store', 'production',
          null, ${expiresAt}, true, false, ${fresh})`;
      const pending = writeEntitlement(
        testSql(),
        owner.userId,
        entitlement({ periodType: 'trial', expiresAt }),
        t,
      );
      await writerWaitsOnLock();
      return { pending };
    });
    await expect(older.pending).resolves.toBe('unchanged');
    await expect(rowOf(owner)).resolves.toMatchObject({ period_type: 'normal', refreshed_at: fresh });
  });

  it('goes with the account (cascade on delete)', async () => {
    const owner = await createTestUser('ent-cascade');
    await writeEntitlement(testSql(), owner.userId, entitlement(), new Date());
    await deleteTestUsers(owner);
    await expect(rowOf(owner)).resolves.toBeNull();
  });

  it('matches @nett/core accessFrom in SQL, row by row (the admin counts)', async () => {
    const now = new Date('2026-12-10T08:00:00.000Z');
    const at = (ms: number) => new Date(now.getTime() + ms);
    const cases = [
      { active: true, periodType: 'normal', expiresAt: at(HOUR), billingIssueAt: null },
      { active: true, periodType: 'trial', expiresAt: at(HOUR), billingIssueAt: null },
      { active: true, periodType: 'intro', expiresAt: at(HOUR), billingIssueAt: null },
      { active: true, periodType: 'prepaid', expiresAt: null, billingIssueAt: null },
      { active: true, periodType: 'trial', expiresAt: at(HOUR), billingIssueAt: at(-HOUR) },
      { active: true, periodType: 'normal', expiresAt: at(0), billingIssueAt: null },
      { active: true, periodType: 'normal', expiresAt: at(1), billingIssueAt: null },
      { active: true, periodType: 'normal', expiresAt: at(-1), billingIssueAt: at(-HOUR) },
      { active: false, periodType: 'normal', expiresAt: at(HOUR), billingIssueAt: null },
      { active: false, periodType: 'trial', expiresAt: null, billingIssueAt: at(-HOUR) },
    ] as const;
    // nett.billing_state is internal to the snapshot: only its owner runs it directly.
    const admin = supabaseAdminSql();
    onTestFinished(async () => admin.end({ timeout: 5 }));
    const states = await Promise.all(
      cases.map(async (c) =>
        firstState(
          await admin<{ state: string }[]>`
            select nett.billing_state(${c.active}, ${c.periodType}, ${c.expiresAt}, ${c.billingIssueAt}, ${now}) as state`,
        ),
      ),
    );
    const expected = cases.map(
      (c) =>
        accessFrom(
          {
            ...c,
            store: 'app_store',
            environment: 'production',
            productId: null,
            willRenew: true,
            refreshedAt: now,
          },
          { isDemo: false, now },
        ).state,
    );
    expect(states).toStrictEqual(expected);
  });
});

/** Every outcome but 'ok' (so a probe that unexpectedly succeeds shows up as missing). */
function outcomesWithoutOk(list: string[]): string[] {
  return list.map((o) => (o === 'ok' ? 'ok (should have been refused)' : o));
}

describe('nett.billing_events: once per event, without losing one', () => {
  it('starts a new event, then answers a retry of a finished one as a duplicate', async () => {
    const id = eventId();
    const now = new Date();
    const event = { eventId: id, type: 'RENEWAL', environment: 'production' } as const;
    await expect(beginBillingEvent(testSql(), event, now)).resolves.toBe('new');
    await expect(finishBillingEvent(testSql(), { eventId: id }, { state: 'applied' }, now)).resolves.toBe(
      true,
    );
    await expect(beginBillingEvent(testSql(), event, new Date(now.getTime() + HOUR))).resolves.toBe(
      'duplicate',
    );
    await expect(eventRow(id)).resolves.toMatchObject({ state: 'applied', reason: null });
  });

  it('answers an ignored event as a duplicate too, keeping its reason', async () => {
    const id = eventId();
    const now = new Date();
    const event = { eventId: id, type: 'INITIAL_PURCHASE', environment: 'sandbox' } as const;
    await beginBillingEvent(testSql(), event, now);
    await finishBillingEvent(testSql(), { eventId: id }, { state: 'ignored', reason: 'not_a_person' }, now);
    await expect(beginBillingEvent(testSql(), event, now)).resolves.toBe('duplicate');
    await expect(eventRow(id)).resolves.toMatchObject({ state: 'ignored', reason: 'not_a_person' });
  });

  it('is busy while another delivery is younger than two minutes, and takes over after', async () => {
    const id = eventId();
    const start = new Date('2026-12-10T08:00:00.000Z');
    const event = { eventId: id, type: 'RENEWAL', environment: 'production' } as const;
    await expect(beginBillingEvent(testSql(), event, start)).resolves.toBe('new');
    await expect(
      beginBillingEvent(testSql(), event, new Date(start.getTime() + 2 * MINUTE - 1)),
    ).resolves.toBe('busy');
    const takeover = new Date(start.getTime() + 2 * MINUTE);
    await expect(beginBillingEvent(testSql(), event, takeover)).resolves.toBe('new');
    await expect(eventRow(id)).resolves.toMatchObject({ state: 'processing', claimed_at: takeover });
    // The takeover is fresh again: a third delivery right after it is busy, not another takeover.
    await expect(beginBillingEvent(testSql(), event, new Date(takeover.getTime() + MINUTE))).resolves.toBe(
      'busy',
    );
  });

  it('lets only the first finisher finish, when a takeover raced a slow first delivery', async () => {
    const id = eventId();
    const now = new Date();
    await beginBillingEvent(testSql(), { eventId: id, type: 'RENEWAL', environment: 'production' }, now);
    await expect(finishBillingEvent(testSql(), { eventId: id }, { state: 'applied' }, now)).resolves.toBe(
      true,
    );
    await expect(
      finishBillingEvent(testSql(), { eventId: id }, { state: 'ignored', reason: 'not_a_person' }, now),
    ).resolves.toBe(false);
    await expect(eventRow(id)).resolves.toMatchObject({ state: 'applied' });
  });

  it('lets a delivery that was taken over neither finish nor forget the takeover’s claim', async () => {
    const id = eventId();
    const first = new Date('2026-12-10T08:00:00.000Z');
    const takeover = new Date(first.getTime() + 2 * MINUTE);
    const event = { eventId: id, type: 'RENEWAL', environment: 'production' } as const;
    await beginBillingEvent(testSql(), event, first);
    await beginBillingEvent(testSql(), event, takeover);
    const late = { eventId: id, claimedAt: first };
    await expect(
      Promise.all([
        finishBillingEvent(testSql(), late, { state: 'applied' }, takeover),
        forgetBillingEvent(testSql(), late),
      ]),
    ).resolves.toStrictEqual([false, false]);
    await expect(eventRow(id)).resolves.toMatchObject({ state: 'processing', claimed_at: takeover });
    await expect(
      finishBillingEvent(testSql(), { eventId: id, claimedAt: takeover }, { state: 'applied' }, takeover),
    ).resolves.toBe(true);
  });

  it('forgets an event still processing (so the retry works), and never a finished one', async () => {
    const [open, done] = [eventId(), eventId()];
    const now = new Date();
    await beginBillingEvent(testSql(), { eventId: open, type: 'RENEWAL', environment: 'production' }, now);
    await beginBillingEvent(testSql(), { eventId: done, type: 'RENEWAL', environment: 'production' }, now);
    await finishBillingEvent(testSql(), { eventId: done }, { state: 'applied' }, now);
    await expect(forgetBillingEvent(testSql(), { eventId: open })).resolves.toBe(true);
    await expect(forgetBillingEvent(testSql(), { eventId: done })).resolves.toBe(false);
    await expect(eventRow(open)).resolves.toBeNull();
    await expect(
      beginBillingEvent(testSql(), { eventId: open, type: 'RENEWAL', environment: 'production' }, now),
    ).resolves.toBe('new');
  });

  it('gives two deliveries arriving at once exactly one start', async () => {
    const id = eventId();
    const now = new Date();
    const event = { eventId: id, type: 'RENEWAL', environment: 'production' } as const;
    const starts = await Promise.all([
      beginBillingEvent(testSql(), event, now),
      beginBillingEvent(testSql(), event, now),
      beginBillingEvent(testSql(), event, now),
    ]);
    expect(starts.toSorted()).toStrictEqual(['busy', 'busy', 'new']);
  });

  it('refuses malformed ids, types and environments, and finishing as processing', async () => {
    const now = new Date();
    const results = await outcomes([
      beginBillingEvent(testSql(), { eventId: '', type: 'RENEWAL', environment: 'production' }, now),
      beginBillingEvent(
        testSql(),
        { eventId: 'x'.repeat(129), type: 'RENEWAL', environment: 'production' },
        now,
      ),
      beginBillingEvent(
        testSql(),
        { eventId: 'evt with space', type: 'RENEWAL', environment: 'production' },
        now,
      ),
      beginBillingEvent(testSql(), { eventId: eventId(), type: 'renewal', environment: 'production' }, now),
      testSql()`select nett.billing_event_begin(${eventId()}, 'RENEWAL', 'staging', now())`,
      testSql()`select nett.billing_event_finish(${eventId()}, 'processing', null, now())`,
    ]);
    expect(results).toStrictEqual(['23514', '23514', '23514', '23514', '23514', '22023']);
  });

  it('keeps an ignored row with a reason and an applied one without', async () => {
    const id = eventId();
    await beginBillingEvent(
      testSql(),
      { eventId: id, type: 'RENEWAL', environment: 'production' },
      new Date(),
    );
    const [missingReason] = await outcomes([
      testSql()`select nett.billing_event_finish(${id}, 'ignored', null, now())`,
    ]);
    expect(missingReason).toBe('23514');
  });
});

describe('the hourly jobs’ billing queries', () => {
  const users: TestUser[] = [];
  afterAll(async () => {
    await deleteTestUsers(...users);
  });

  it('names the existing people among the ids, with the demo flagged', async () => {
    const [person, demo] = await Promise.all([createTestUser('subj-person'), createTestUser('subj-demo')]);
    users.push(person, demo);
    await testSql()`update nett.profiles set is_demo = true where owner_id = ${demo.userId}`;
    const found = await billingSubjects(testSql(), [person.userId, demo.userId, crypto.randomUUID()]);
    expect(found.toSorted((a, b) => a.ownerId.localeCompare(b.ownerId))).toStrictEqual(
      [
        { ownerId: person.userId, isDemo: false },
        { ownerId: demo.userId, isDemo: true },
      ].toSorted((a, b) => a.ownerId.localeCompare(b.ownerId)),
    );
    await expect(billingSubjects(testSql(), [])).resolves.toStrictEqual([]);
    await expect(billingSubjects(testSql(), ['not-a-uuid'])).rejects.toThrow(RangeError);
    await expect(
      billingSubjects(
        testSql(),
        Array.from({ length: 21 }, () => crypto.randomUUID()),
      ),
    ).rejects.toThrow(RangeError);
    const [tooMany] = await outcomes([
      testSql()`select * from nett.billing_subjects(${Array.from({ length: 21 }, () => crypto.randomUUID())}::uuid[])`,
    ]);
    expect(tooMany).toBe('22023');
  });

  it('lists active renewing rows whose expiry passed and that nobody read in the last 15 minutes', async () => {
    const now = new Date('2031-01-01T00:00:00.000Z');
    const made = await Promise.all([
      createTestUser('miss-missed'),
      createTestUser('miss-fresh-read'),
      createTestUser('miss-not-renewing'),
      createTestUser('miss-inactive'),
      createTestUser('miss-not-expired'),
      createTestUser('miss-no-expiry'),
      createTestUser('miss-at-now'),
    ]);
    users.push(...made);
    const [missed, fresh, notRenewing, inactive, notExpired, noExpiry, atNow] = made;
    const past = new Date(now.getTime() - HOUR);
    const longAgo = new Date(now.getTime() - 2 * HOUR);
    await writeEntitlement(testSql(), missed.userId, entitlement({ expiresAt: past }), longAgo);
    await writeEntitlement(
      testSql(),
      fresh.userId,
      entitlement({ expiresAt: past }),
      new Date(now.getTime() - 5 * MINUTE),
    );
    await writeEntitlement(
      testSql(),
      notRenewing.userId,
      entitlement({ expiresAt: past, willRenew: false }),
      longAgo,
    );
    await writeEntitlement(
      testSql(),
      inactive.userId,
      entitlement({ expiresAt: past, active: false }),
      longAgo,
    );
    await writeEntitlement(
      testSql(),
      notExpired.userId,
      entitlement({ expiresAt: new Date(now.getTime() + HOUR) }),
      longAgo,
    );
    await writeEntitlement(testSql(), noExpiry.userId, entitlement({ expiresAt: null }), longAgo);
    await writeEntitlement(testSql(), atNow.userId, entitlement({ expiresAt: now }), longAgo);
    const listed = new Set(await listMissedRenewals(testSql(), now, 1000));
    const mine = made.filter((u) => listed.has(u.userId)).map((u) => u.userId);
    expect(mine.toSorted()).toStrictEqual([missed.userId, atNow.userId].toSorted());
    const [badLimit] = await outcomes([listMissedRenewals(testSql(), now, 0)]);
    expect(badLimit).toBe('22023');
  });

  it('prunes events and daily counters from before the cut-off, and only those', async () => {
    // Inside one transaction that is rolled back: a prune deletes every file's old rows.
    const [old, recent] = [eventId(), eventId()];
    const cut = new Date('2026-09-11T00:00:00.000Z');
    const seen = await inRollback(async (tx) => {
      await tx`select nett.billing_event_begin(${old}, 'RENEWAL', 'production', ${new Date(cut.getTime() - 1)})`;
      await tx`select nett.billing_event_begin(${recent}, 'RENEWAL', 'production', ${cut})`;
      await tx`select nett.billing_record_read_error(${new Date('2026-09-09T12:00:00.000Z')})`;
      await tx`select nett.billing_record_read_error(${cut})`;
      const pruned = firstCount(await tx<{ n: number }[]>`select nett.billing_prune(${cut}) as n`);
      const events = await tx<{ event_id: string }[]>`
        select event_id from nett.billing_events where event_id in (${old}, ${recent})`;
      const days = await tx<{ day: string }[]>`
        select day from nett.billing_daily where day in ('2026-09-09', '2026-09-11') order by day`;
      return {
        pruned: pruned >= 1,
        events: events.map((e) => e.event_id),
        days: days.map((d) => d.day),
      };
    });
    expect(seen).toStrictEqual({ pruned: true, events: [recent], days: ['2026-09-11'] });
  });

  it('counts read errors per Colombo day', async () => {
    // A far-off day no other test writes, inside a transaction that is rolled back.
    const year = 2090 + Math.floor(Math.random() * 9);
    // 19:00 UTC on 9 June is already 10 June 00:30 in Colombo (+05:30).
    const at = new Date(`${year}-06-09T19:00:00.000Z`);
    const counts = await inRollback(async (tx) => {
      const read = async () =>
        firstCount(
          await tx<{ n: number }[]>`
            select read_errors as n from nett.billing_daily where day = ${`${year}-06-10`}::date`,
        );
      const before = await read();
      await tx`select nett.billing_record_read_error(${at})`;
      await tx`select nett.billing_record_read_error(${at})`;
      return [before, await read()];
    });
    expect(counts).toStrictEqual([0, 2]);
  });

  it('refuses an unknown counter name', async () => {
    const admin = supabaseAdminSql();
    onTestFinished(async () => admin.end({ timeout: 5 }));
    await expect(
      admin`select nett.billing_count(now(), 'trials_lost')`.then(() => 'ok').catch(codeOf),
    ).resolves.toBe('22023');
  });
});
