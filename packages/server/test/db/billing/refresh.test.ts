/**
 * Reading RevenueCat on request (billing.refreshFromStore, docs/billing.md §6): the iPhone app's
 * refresh after a purchase or a restore. A RevenueCat double answers; every case makes its own user.
 */
import { afterAll, describe, expect, it } from 'vitest';
import { REFRESHES_PER_HOUR, refreshFromStore } from '../../../src/billing.ts';
import { RevenueCatError } from '../../../src/billing/revenuecat.ts';
import type { Actor } from '../../../src/db.ts';
import { NettError } from '../../../src/errors.ts';
import { writeEntitlement } from '../../../src/system.ts';
import { fakeRevenueCat, liveEntitlement } from '../../support/revenuecat-fake.ts';
import { createTestUser, deleteTestUsers, testSql } from '../helpers.ts';
import type { TestUser } from '../helpers.ts';
import { codeOf } from '../platform/outcomes.ts';
import { HOUR } from './kit.ts';

/** A rate_limited refusal's wait in seconds; anything else is a failure. */
function retryAfterOf(error: unknown): number {
  if (!(error instanceof NettError) || error.code !== 'rate_limited') throw error;
  const wait = error.detail?.retryAfter;
  if (typeof wait !== 'number') throw new TypeError('no retryAfter');
  return wait;
}

function web(user: TestUser): Actor {
  return { type: 'web', userId: user.userId, label: 'Nett for iPhone' };
}

interface AuditRow {
  outcome: string;
  detail: Record<string, unknown>;
}

async function refreshAudit(user: TestUser): Promise<AuditRow[]> {
  return [
    ...(await testSql()<AuditRow[]>`
      select outcome, detail from nett.audit_log
      where owner_id = ${user.userId} and action = 'billing.refresh' order by at, id`),
  ];
}

/** Logs `count` refreshes that reached RevenueCat, `minutesAgo` minutes ago. */
async function pastRefreshes(user: TestUser, count: number, minutesAgo: number): Promise<void> {
  await testSql()`
    insert into nett.audit_log (owner_id, actor_type, action, outcome, detail, at)
    select ${user.userId}, 'web', 'billing.refresh', 'ok', '{}'::jsonb, now() - make_interval(mins => ${minutesAgo})
    from generate_series(1, ${count})`;
}

describe('billing.refreshFromStore', () => {
  const users: TestUser[] = [];
  afterAll(async () => {
    await deleteTestUsers(...users);
  });

  async function person(label: string): Promise<TestUser> {
    const user = await createTestUser(label);
    users.push(user);
    return user;
  }

  it('reads RevenueCat for the person, replaces the row, and answers the new view', async () => {
    const user = await person('refresh-buy');
    const store = fakeRevenueCat();
    const expiresAt = new Date(Date.now() + 14 * 24 * HOUR);
    store.answer(user.userId, liveEntitlement({ periodType: 'trial', expiresAt }));
    await expect(refreshFromStore(testSql(), web(user), store)).resolves.toStrictEqual({
      state: 'trial',
      hasAccess: true,
      expiresAt: expiresAt.toISOString(),
      willRenew: true,
      store: 'app_store',
      environment: 'production',
    });
    expect(store.reads).toStrictEqual([user.userId]);
    await expect(refreshAudit(user)).resolves.toStrictEqual([{ outcome: 'ok', detail: { changed: true } }]);
  });

  it('never overwrites a newer read: a webhook that lands while the refresh reads wins', async () => {
    const user = await person('refresh-stale');
    const store = fakeRevenueCat();
    const t = new Date('2026-12-10T08:00:00.000Z');
    store.answer(user.userId, null);
    const original = store.getCustomerAccess.bind(store);
    store.getCustomerAccess = async (id, opts) => {
      const answer = await original(id, opts);
      await writeEntitlement(testSql(), user.userId, liveEntitlement(), new Date(t.getTime() + 5000));
      return answer;
    };
    await expect(refreshFromStore(testSql(), web(user), store, { clock: () => t })).resolves.toMatchObject({
      state: 'active',
    });
    await expect(refreshAudit(user)).resolves.toStrictEqual([{ outcome: 'ok', detail: { changed: false } }]);
  });

  it('marks a row lapsed when RevenueCat no longer knows the entitlement (moved to another account)', async () => {
    const user = await person('refresh-moved');
    await writeEntitlement(testSql(), user.userId, liveEntitlement(), new Date());
    const store = fakeRevenueCat();
    store.answer(user.userId, null);
    await expect(refreshFromStore(testSql(), web(user), store)).resolves.toMatchObject({
      state: 'lapsed',
      hasAccess: false,
    });
  });

  it('logs an unchanged read as unchanged', async () => {
    const user = await person('refresh-same');
    const row = liveEntitlement({ expiresAt: new Date(Date.now() + HOUR) });
    await writeEntitlement(testSql(), user.userId, row, new Date());
    const store = fakeRevenueCat();
    store.answer(user.userId, row);
    await refreshFromStore(testSql(), web(user), store);
    await expect(refreshAudit(user)).resolves.toStrictEqual([{ outcome: 'ok', detail: { changed: false } }]);
  });

  it('never reaches RevenueCat for the demo workspace', async () => {
    const user = await person('refresh-demo');
    await testSql()`update nett.profiles set is_demo = true where owner_id = ${user.userId}`;
    const store = fakeRevenueCat();
    await expect(refreshFromStore(testSql(), web(user), store)).resolves.toMatchObject({ state: 'demo' });
    expect(store.reads).toStrictEqual([]);
    await expect(refreshAudit(user)).resolves.toStrictEqual([]);
  });

  it(`allows ${REFRESHES_PER_HOUR} an hour, then refuses with the wait until one leaves the hour`, async () => {
    const user = await person('refresh-limit');
    await pastRefreshes(user, REFRESHES_PER_HOUR - 1, 40);
    const store = fakeRevenueCat();
    await refreshFromStore(testSql(), web(user), store);
    const refused = await refreshFromStore(testSql(), web(user), store).catch(retryAfterOf);
    expect(refused).toBeGreaterThan(19 * 60);
    expect(refused).toBeLessThanOrEqual(20 * 60);
    expect(store.reads).toHaveLength(1);
  });

  it('logs the refusal as denied, and does not count it against the hour', async () => {
    const user = await person('refresh-denied');
    await pastRefreshes(user, REFRESHES_PER_HOUR, 30);
    const store = fakeRevenueCat();
    await expect(refreshFromStore(testSql(), web(user), store).catch(codeOf)).resolves.toBe('rate_limited');
    await expect(refreshFromStore(testSql(), web(user), store).catch(codeOf)).resolves.toBe('rate_limited');
    const rows = await refreshAudit(user);
    expect(rows.filter((r) => r.outcome === 'denied')).toStrictEqual([
      { outcome: 'denied', detail: { error: 'rate_limited' } },
      { outcome: 'denied', detail: { error: 'rate_limited' } },
    ]);
  });

  it('counts only the last hour', async () => {
    const user = await person('refresh-old');
    await pastRefreshes(user, REFRESHES_PER_HOUR, 61);
    await expect(refreshFromStore(testSql(), web(user), fakeRevenueCat())).resolves.toMatchObject({
      state: 'none',
    });
  });

  it('throws RevenueCat’s failure, logs it, counts it, and leaves the row as it was', async () => {
    const user = await person('refresh-down');
    await writeEntitlement(testSql(), user.userId, liveEntitlement({ periodType: 'trial' }), new Date());
    const store = fakeRevenueCat();
    store.answer(user.userId, new RevenueCatError('http', { status: 503 }));
    await expect(refreshFromStore(testSql(), web(user), store)).rejects.toBeInstanceOf(RevenueCatError);
    await expect(refreshAudit(user)).resolves.toStrictEqual([
      { outcome: 'error', detail: { error: 'http_503' } },
    ]);
    const [row] = await testSql()<{ period_type: string; active: boolean }[]>`
      select period_type, active from nett.entitlements where owner_id = ${user.userId}`;
    expect(row).toStrictEqual({ period_type: 'trial', active: true });
  });

  it('counts a failed refresh against the hour (it reached RevenueCat)', async () => {
    const user = await person('refresh-fail-count');
    await pastRefreshes(user, REFRESHES_PER_HOUR - 1, 10);
    const store = fakeRevenueCat();
    store.answer(user.userId, new RevenueCatError('timeout'));
    await expect(refreshFromStore(testSql(), web(user), store).catch(codeOf)).resolves.toBe('timeout');
    await expect(refreshFromStore(testSql(), web(user), store).catch(codeOf)).resolves.toBe('rate_limited');
  });
});
