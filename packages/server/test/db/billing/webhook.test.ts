/**
 * The webhook's work (billing.applyWebhook, docs/billing.md §5 steps 3-7): once per event without
 * losing one, people only, the truth read from RevenueCat, a 503 when it can't be, and an audit row
 * only under a person whose row changed. A RevenueCat double answers.
 */
import { afterAll, describe, expect, it } from 'vitest';
import { applyWebhook } from '../../../src/billing.ts';
import { RevenueCatError } from '../../../src/billing/revenuecat.ts';
import type { WebhookEvent } from '../../../src/contracts-billing.ts';
import { writeEntitlement } from '../../../src/system.ts';
import { fakeRevenueCat, liveEntitlement } from '../../support/revenuecat-fake.ts';
import { createTestUser, deleteTestUsers, testSql } from '../helpers.ts';
import type { TestUser } from '../helpers.ts';
import { MINUTE, eventId } from './kit.ts';

function event(over: Partial<WebhookEvent> = {}): WebhookEvent {
  return { eventId: eventId(), type: 'RENEWAL', environment: 'production', appUserIds: [], ...over };
}

async function eventState(id: string): Promise<{ state: string; reason: string | null } | null> {
  const [row] = await testSql()<{ state: string; reason: string | null }[]>`
    select state, reason from nett.billing_events where event_id = ${id}`;
  return row ?? null;
}

async function webhookAudit(
  user: TestUser,
): Promise<{ actor_type: string; actor_label: string; outcome: string }[]> {
  return [
    ...(await testSql()<{ actor_type: string; actor_label: string; outcome: string }[]>`
      select actor_type, actor_label, outcome from nett.audit_log
      where owner_id = ${user.userId} and action = 'billing.webhook'`),
  ];
}

async function rowActive(user: TestUser): Promise<boolean | null> {
  const [row] = await testSql()<{ active: boolean }[]>`
    select active from nett.entitlements where owner_id = ${user.userId}`;
  return row?.active ?? null;
}

describe('billing.applyWebhook', () => {
  const users: TestUser[] = [];
  afterAll(async () => {
    await deleteTestUsers(...users);
  });

  async function person(label: string): Promise<TestUser> {
    const user = await createTestUser(label);
    users.push(user);
    return user;
  }

  it('answers a TEST event with nothing stored and nobody read', async () => {
    const store = fakeRevenueCat();
    const e = event({ type: 'TEST', appUserIds: [crypto.randomUUID()] });
    await expect(applyWebhook(testSql(), store, e, { now: new Date() })).resolves.toBe('test');
    await expect(eventState(e.eventId)).resolves.toBeNull();
    expect(store.reads).toStrictEqual([]);
  });

  it('reads the person from RevenueCat, replaces the row, and logs one audit row under them', async () => {
    const user = await person('wh-apply');
    const store = fakeRevenueCat();
    store.answer(user.userId, liveEntitlement({ periodType: 'trial' }));
    const e = event({ type: 'INITIAL_PURCHASE', appUserIds: [user.userId, user.userId] });
    await expect(applyWebhook(testSql(), store, e, { now: new Date() })).resolves.toBe('applied');
    expect(store.reads).toStrictEqual([user.userId]);
    await expect(rowActive(user)).resolves.toBe(true);
    await expect(eventState(e.eventId)).resolves.toStrictEqual({ state: 'applied', reason: null });
    await expect(webhookAudit(user)).resolves.toStrictEqual([
      { actor_type: 'system', actor_label: 'RevenueCat', outcome: 'ok' },
    ]);
  });

  it('answers a retry of a done event as a duplicate, without reading RevenueCat again', async () => {
    const user = await person('wh-dup');
    const store = fakeRevenueCat();
    store.answer(user.userId, liveEntitlement());
    const e = event({ appUserIds: [user.userId] });
    await applyWebhook(testSql(), store, e, { now: new Date() });
    await expect(applyWebhook(testSql(), store, e, { now: new Date() })).resolves.toBe('duplicate');
    expect(store.reads).toHaveLength(1);
    await expect(webhookAudit(user)).resolves.toHaveLength(1);
  });

  it('writes no audit row when the event changed nothing', async () => {
    const user = await person('wh-same');
    const row = liveEntitlement({ expiresAt: new Date(Date.now() + 9 * MINUTE) });
    await writeEntitlement(testSql(), user.userId, row, new Date());
    const store = fakeRevenueCat();
    store.answer(user.userId, row);
    await expect(
      applyWebhook(testSql(), store, event({ appUserIds: [user.userId] }), { now: new Date() }),
    ).resolves.toBe('applied');
    await expect(webhookAudit(user)).resolves.toStrictEqual([]);
  });

  it('is busy while another delivery of the event is younger than two minutes, then takes over', async () => {
    const user = await person('wh-busy');
    const store = fakeRevenueCat();
    store.answer(user.userId, liveEntitlement());
    const e = event({ appUserIds: [user.userId] });
    const first = new Date('2026-12-10T08:00:00.000Z');
    // A first delivery that died while processing: its row stays `processing`.
    await testSql()`select nett.billing_event_begin(${e.eventId}, 'RENEWAL', 'production', ${first})`;
    await expect(
      applyWebhook(testSql(), store, e, { now: new Date(first.getTime() + MINUTE) }),
    ).resolves.toBe('busy');
    expect(store.reads).toStrictEqual([]);
    await expect(
      applyWebhook(testSql(), store, e, { now: new Date(first.getTime() + 2 * MINUTE) }),
    ).resolves.toBe('applied');
  });

  it('answers unavailable and forgets the event when RevenueCat cannot be read, so the retry works', async () => {
    const user = await person('wh-down');
    const store = fakeRevenueCat();
    const seen: unknown[] = [];
    store.answer(user.userId, new RevenueCatError('http', { status: 502 }));
    const e = event({ appUserIds: [user.userId] });
    await expect(
      applyWebhook(testSql(), store, e, {
        now: new Date(),
        onReadError: (error) => {
          seen.push(error);
        },
      }),
    ).resolves.toBe('unavailable');
    await expect(eventState(e.eventId)).resolves.toBeNull();
    expect(seen).toStrictEqual([expect.any(RevenueCatError)]);
    store.answer(user.userId, liveEntitlement());
    await expect(applyWebhook(testSql(), store, e, { now: new Date() })).resolves.toBe('applied');
  });

  it.each([
    ['an anonymous RevenueCat id', ['$RCAnonymousID:0b6f4f3e5a524b7e9d213f0c1d2e4a51']],
    ['an uppercase id', ['0B6F4F3E-5A52-4B7E-9D21-3F0C1D2E4A51']],
    ['an id no account has', [crypto.randomUUID()]],
    ['no id at all', []],
  ])('ignores %s (200, so RevenueCat stops retrying), reading nobody', async (_what, ids) => {
    const store = fakeRevenueCat();
    const e = event({ appUserIds: ids });
    await expect(applyWebhook(testSql(), store, e, { now: new Date() })).resolves.toBe('ignored');
    await expect(eventState(e.eventId)).resolves.toStrictEqual({ state: 'ignored', reason: 'not_a_person' });
    expect(store.reads).toStrictEqual([]);
  });

  it('ignores the demo workspace’s id, with its own reason', async () => {
    const demo = await person('wh-demo');
    await testSql()`update nett.profiles set is_demo = true where owner_id = ${demo.userId}`;
    const store = fakeRevenueCat();
    store.answer(demo.userId, liveEntitlement());
    const e = event({ appUserIds: [demo.userId] });
    await expect(applyWebhook(testSql(), store, e, { now: new Date() })).resolves.toBe('ignored');
    await expect(eventState(e.eventId)).resolves.toStrictEqual({ state: 'ignored', reason: 'demo' });
    expect(store.reads).toStrictEqual([]);
    await expect(rowActive(demo)).resolves.toBeNull();
  });

  it('reads both sides of a TRANSFER: the receiver gains access and the giver lapses', async () => {
    const [from, to] = await Promise.all([person('wh-from'), person('wh-to')]);
    await writeEntitlement(testSql(), from.userId, liveEntitlement(), new Date());
    const store = fakeRevenueCat();
    store.answer(from.userId, null);
    store.answer(to.userId, liveEntitlement());
    const e = event({ type: 'TRANSFER', appUserIds: [from.userId, to.userId] });
    await expect(applyWebhook(testSql(), store, e, { now: new Date() })).resolves.toBe('applied');
    expect(store.reads.toSorted()).toStrictEqual([from.userId, to.userId].toSorted());
    await expect(Promise.all([rowActive(from), rowActive(to)])).resolves.toStrictEqual([false, true]);
    await expect(Promise.all([webhookAudit(from), webhookAudit(to)])).resolves.toStrictEqual([
      [{ actor_type: 'system', actor_label: 'RevenueCat', outcome: 'ok' }],
      [{ actor_type: 'system', actor_label: 'RevenueCat', outcome: 'ok' }],
    ]);
  });

  it('reads nobody when one side of a TRANSFER fails, and forgets the event', async () => {
    const [from, to] = await Promise.all([person('wh-tfail-from'), person('wh-tfail-to')]);
    const store = fakeRevenueCat();
    store.answer(from.userId, null);
    store.answer(to.userId, new RevenueCatError('timeout'));
    const e = event({ type: 'TRANSFER', appUserIds: [from.userId, to.userId] });
    await expect(applyWebhook(testSql(), store, e, { now: new Date() })).resolves.toBe('unavailable');
    await expect(Promise.all([rowActive(from), rowActive(to), eventState(e.eventId)])).resolves.toStrictEqual(
      [null, null, null],
    );
  });

  it('applies the people among a mix of a person, the demo and strangers', async () => {
    const [user, demo] = await Promise.all([person('wh-mix'), person('wh-mix-demo')]);
    await testSql()`update nett.profiles set is_demo = true where owner_id = ${demo.userId}`;
    const store = fakeRevenueCat();
    store.answer(user.userId, liveEntitlement());
    const e = event({ appUserIds: [demo.userId, user.userId, crypto.randomUUID(), 'not-an-id'] });
    await expect(applyWebhook(testSql(), store, e, { now: new Date() })).resolves.toBe('applied');
    expect(store.reads).toStrictEqual([user.userId]);
  });

  it('ignores an event whose person was deleted while RevenueCat was being read', async () => {
    const user = await createTestUser('wh-gone');
    const store = fakeRevenueCat();
    const original = store.getCustomerAccess.bind(store);
    store.getCustomerAccess = async (id, opts) => {
      const answer = await original(id, opts);
      await deleteTestUsers(user);
      return answer;
    };
    store.answer(user.userId, liveEntitlement());
    const e = event({ appUserIds: [user.userId] });
    await expect(applyWebhook(testSql(), store, e, { now: new Date() })).resolves.toBe('ignored');
    await expect(eventState(e.eventId)).resolves.toStrictEqual({ state: 'ignored', reason: 'not_a_person' });
  });

  it('never overwrites a newer read: a refresh that lands while the webhook reads wins', async () => {
    const user = await person('wh-stale');
    const store = fakeRevenueCat();
    const t = new Date('2026-12-10T08:00:00.000Z');
    const newer = liveEntitlement({ periodType: 'normal', expiresAt: new Date('2027-01-10T08:00:00.000Z') });
    store.answer(user.userId, null);
    const original = store.getCustomerAccess.bind(store);
    store.getCustomerAccess = async (id, opts) => {
      const answer = await original(id, opts);
      // The app's refresh read RevenueCat later and wrote first.
      await writeEntitlement(testSql(), user.userId, newer, new Date(t.getTime() + 5000));
      return answer;
    };
    const e = event({ appUserIds: [user.userId] });
    await expect(applyWebhook(testSql(), store, e, { now: t, clock: () => t })).resolves.toBe('applied');
    await expect(rowActive(user)).resolves.toBe(true);
    await expect(webhookAudit(user)).resolves.toStrictEqual([]);
  });

  it('keeps the event type and environment, and nothing else', async () => {
    const user = await person('wh-kept');
    const store = fakeRevenueCat();
    const e = event({ type: 'BILLING_ISSUE', environment: 'sandbox', appUserIds: [user.userId] });
    await applyWebhook(testSql(), store, e, { now: new Date() });
    const rows = await testSql()<
      Record<string, unknown>[]
    >`select * from nett.billing_events where event_id = ${e.eventId}`;
    expect(rows.flatMap((row) => Object.keys(row)).toSorted()).toStrictEqual(
      [
        'claimed_at',
        'environment',
        'event_id',
        'finished_at',
        'reason',
        'received_at',
        'state',
        'type',
      ].toSorted(),
    );
    expect(rows[0]).toMatchObject({ type: 'BILLING_ISSUE', environment: 'sandbox' });
  });
});
