/**
 * Outbox, push dispatch, the hourly tick and their route handlers against Postgres
 * (ARCHITECTURE.md §8.4, §8.5). Every tick/dispatch here is restricted to this file's users.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { MAX_PUSH_SUBSCRIPTIONS, savePushSubscription } from '../../../src/access.ts';
import type { Ctx } from '../../../src/db.ts';
import { enqueueNotification } from '../../../src/notify.ts';
import { runTick } from '../../../src/platform/cron.ts';
import type { TickDeps } from '../../../src/platform/cron.ts';
import { DISPATCH_LIMITS, dispatchNotifications } from '../../../src/platform/dispatch.ts';
import type { PushSender, PushTarget, SendResult } from '../../../src/platform/dispatch.ts';
import {
  createCronTickHandler,
  createDispatchHandler,
  createPushSubscriptionHandler,
} from '../../../src/platform/routes.ts';
import { asUser, createTestUser, deleteTestUsers, testSql } from '../helpers.ts';
import type { TestUser } from '../helpers.ts';
import { outcomes } from './outcomes.ts';

const SECRET = 'cron-secret-for-tests-0123456789';
const KEYS = { p256dh: 'B'.repeat(87), auth: 'a'.repeat(22) };

interface Sent {
  endpoint: string;
  payload: Record<string, unknown>;
  urgency: string;
}

function parsePayload(text: string): Record<string, unknown> {
  const value: unknown = JSON.parse(text);
  return typeof value === 'object' && value !== null ? Object.fromEntries(Object.entries(value)) : {};
}

/** Records every push; answers per endpoint suffix: /gone -> 410, /flaky -> 500, else 201. */
function fakeSender(): PushSender & { sent: Sent[] } {
  const sent: Sent[] = [];
  return {
    sent,
    send: async (target: PushTarget, payload: string, opts): Promise<SendResult> => {
      sent.push({
        endpoint: target.endpoint,
        payload: parsePayload(payload),
        urgency: opts.urgency,
      });
      if (target.endpoint.endsWith('/gone')) return { ok: false, statusCode: 410, message: 'Gone' };
      if (target.endpoint.endsWith('/flaky')) return { ok: false, statusCode: 500, message: 'Server error' };
      return { ok: true };
    },
  };
}

async function subscribe(user: TestUser, suffix: string): Promise<string> {
  const endpoint = `https://fcm.googleapis.com/fcm/send/${crypto.randomUUID()}/${suffix}`;
  await asUser(user, async (ctx) => savePushSubscription(ctx, { endpoint, ...KEYS }));
  return endpoint;
}

async function notificationsOf(user: TestUser) {
  const rows = await testSql()<
    { kind: string; body: string; dedupe_key: string | null; sent_at: Date | null; error: string | null }[]
  >`
    select kind, body, dedupe_key, sent_at, error from nett.notifications where owner_id = ${user.userId} order by created_at, id`;
  return [...rows];
}

async function subscriptionsOf(user: TestUser) {
  const rows = await testSql()<{ endpoint: string; failure_count: number; last_success_at: Date | null }[]>`
    select endpoint, failure_count, last_success_at from nett.push_subscriptions where owner_id = ${user.userId} order by endpoint`;
  return [...rows];
}

async function enqueue(
  user: TestUser,
  body: string,
  extra: { dedupeKey?: string; kind?: 'question' | 'alert'; now?: Date } = {},
) {
  return asUser(
    user,
    async (ctx: Ctx) =>
      enqueueNotification(ctx, {
        kind: extra.kind ?? 'alert',
        title: 'Test',
        body,
        url: '/questions',
        dedupeKey: extra.dedupeKey,
      }),
    { now: extra.now },
  );
}

function post(
  path: string,
  init: { secret?: string; body?: unknown; headers?: Record<string, string>; method?: string } = {},
) {
  return new Request(`https://nett.example.test${path}`, {
    method: init.method ?? 'POST',
    headers: {
      'content-type': 'application/json',
      ...(init.secret === undefined ? {} : { authorization: `Bearer ${init.secret}` }),
      ...init.headers,
    },
    body: (init.method ?? 'POST') === 'GET' ? null : JSON.stringify(init.body ?? {}),
  });
}

describe('notification outbox', () => {
  let user: TestUser;

  beforeAll(async () => {
    user = await createTestUser('notify');
  });

  afterAll(async () => {
    await deleteTestUsers(user);
  });

  it('stores one row per dedupe key and masks account numbers', async () => {
    const key = `test:${crypto.randomUUID()}`;
    await enqueue(user, 'Rs 5,000.00 from 8000000001', { dedupeKey: key });
    await enqueue(user, 'a second one with the same key', { dedupeKey: key });
    const rows = await notificationsOf(user);
    expect(rows.filter((r) => r.dedupe_key === key).map((r) => r.body)).toStrictEqual([
      'Rs 5,000.00 from ••••0001',
    ]);
  });

  it('rejects unsafe urls, unknown kinds and blank text', async () => {
    const bad = [
      { kind: 'alert', title: 'T', body: 'B', url: 'https://evil.test' },
      { kind: 'alert', title: 'T', body: 'B', url: '//evil.test' },
      { kind: 'spam', title: 'T', body: 'B', url: '/' },
      { kind: 'alert', title: ' ', body: 'B', url: '/' },
      { kind: 'alert', title: 'T', body: 'bell\u0007', url: '/' },
    ];
    const results = await outcomes(
      bad.map(async (n) =>
        asUser(user, async (ctx) =>
          // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- runtime validation of values the type forbids
          enqueueNotification(ctx, n as Parameters<typeof enqueueNotification>[1]),
        ),
      ),
    );
    expect(results).toStrictEqual(bad.map(() => 'invalid_input'));
  });
});

describe('push dispatch', () => {
  let user: TestUser;
  let lonely: TestUser;

  beforeAll(async () => {
    user = await createTestUser('dispatch');
    lonely = await createTestUser('dispatch-lonely');
  });

  afterAll(async () => {
    await deleteTestUsers(user, lonely);
  });

  it('sends to every subscription, prunes dead ones and records the outcome', async () => {
    const ok = await subscribe(user, 'ok');
    const gone = await subscribe(user, 'gone');
    await enqueue(user, 'Two subscriptions', { kind: 'question' });
    const sender = fakeSender();
    const summary = await dispatchNotifications(testSql(), sender, { ownerIds: [user.userId] });
    expect(summary).toMatchObject({ owners: 1, sent: 1, pruned: 1, failed: 0, errors: 0 });
    const sent = sender.sent.map((s) => `${s.endpoint} ${s.urgency} ${String(s.payload.body)}`).toSorted();
    expect(sent).toStrictEqual([ok, gone].map((e) => `${e} high Two subscriptions`).toSorted());
    const subs = await subscriptionsOf(user);
    expect(subs.map((s) => [s.endpoint, s.last_success_at instanceof Date])).toStrictEqual([[ok, true]]);
    const rows = await notificationsOf(user);
    const row = rows.find((r) => r.body === 'Two subscriptions');
    expect([row?.error, row?.sent_at instanceof Date]).toStrictEqual(['410: Gone', true]);
  });

  it('settles rows of an owner without subscriptions and never sends them', async () => {
    await enqueue(lonely, 'Nobody listening');
    const sender = fakeSender();
    await dispatchNotifications(testSql(), sender, { ownerIds: [lonely.userId] });
    expect(sender.sent).toStrictEqual([]);
    const rows = await notificationsOf(lonely);
    expect(rows.map((r) => r.error)).toStrictEqual(['no_subscriptions']);
  });

  it('retries transient failures and expires rows older than a day', async () => {
    const carol = await createTestUser('dispatch-flaky');
    try {
      await subscribe(carol, 'flaky');
      await enqueue(carol, 'Retry me');
      await enqueue(carol, 'Too old', { now: new Date(Date.now() - 2 * 86_400_000) });
      const sender = fakeSender();
      const summary = await dispatchNotifications(testSql(), sender, { ownerIds: [carol.userId] });
      expect(summary).toMatchObject({ failed: 1, expired: 1, sent: 0 });
      expect(sender.sent.map((s) => s.payload.body)).toStrictEqual(['Retry me']);
      const rows = await notificationsOf(carol);
      expect(rows.map((r) => [r.body, r.sent_at === null, r.error])).toStrictEqual([
        ['Too old', false, 'expired'],
        ['Retry me', true, '500: Server error'],
      ]);
      await expect(subscriptionsOf(carol)).resolves.toMatchObject([{ failure_count: 1 }]);
    } finally {
      await deleteTestUsers(carol);
    }
  });

  it('sends with no transaction open: the claim is committed and no row is locked', async () => {
    const erin = await createTestUser('dispatch-no-tx');
    try {
      await subscribe(erin, 'ok');
      await enqueue(erin, 'Outside');
      const seen: { claimed: boolean; lockable: boolean }[] = [];
      const inner = fakeSender();
      const sender: PushSender = {
        send: async (target, payload, opts) => {
          // From another connection: the lease is visible (committed) and the row is not locked.
          const [row] = await testSql()<{ claimed: boolean }[]>`
            select claimed_until is not null as claimed from nett.notifications where owner_id = ${erin.userId}`;
          const lockable = await testSql()
            .begin(
              async (tx) =>
                tx`select id from nett.notifications where owner_id = ${erin.userId} for update nowait`,
            )
            .then(() => true)
            .catch(() => false);
          seen.push({ claimed: row?.claimed === true, lockable });
          return inner.send(target, payload, opts);
        },
      };
      await dispatchNotifications(testSql(), sender, { ownerIds: [erin.userId] });
      expect(seen).toStrictEqual([{ claimed: true, lockable: true }]);
      const [settled] = await testSql()<{ claimed_until: Date | null; sent: boolean }[]>`
        select claimed_until, sent_at is not null as sent from nett.notifications where owner_id = ${erin.userId}`;
      expect(settled).toStrictEqual({ claimed_until: null, sent: true });
    } finally {
      await deleteTestUsers(erin);
    }
  });

  it(`keeps at most ${DISPATCH_LIMITS.sendConcurrency} pushes in flight`, async () => {
    const fay = await createTestUser('dispatch-bounded');
    try {
      await Promise.all(
        Array.from({ length: MAX_PUSH_SUBSCRIPTIONS }, async (_, i) => subscribe(fay, `ok-${i}`)),
      );
      await enqueue(fay, 'Fan out');
      let inFlight = 0;
      let peak = 0;
      const inner = fakeSender();
      const sender: PushSender = {
        send: async (target, payload, opts) => {
          inFlight += 1;
          peak = Math.max(peak, inFlight);
          // Yield once: every push the dispatcher allows is started before any of them finishes.
          await Promise.resolve();
          inFlight -= 1;
          return inner.send(target, payload, opts);
        },
      };
      const summary = await dispatchNotifications(testSql(), sender, { ownerIds: [fay.userId] });
      expect([summary.sent, inner.sent.length, peak]).toStrictEqual([
        1,
        MAX_PUSH_SUBSCRIPTIONS,
        DISPATCH_LIMITS.sendConcurrency,
      ]);
    } finally {
      await deleteTestUsers(fay);
    }
  });

  it('leaves a leased row alone until the lease runs out, and retries released rows', async () => {
    const gus = await createTestUser('dispatch-lease');
    try {
      await subscribe(gus, 'flaky');
      const now = new Date();
      await enqueue(gus, 'Leased', { now });
      // A dispatcher that claimed the row and died before settling it.
      await testSql()`update nett.notifications set claimed_until = ${new Date(now.getTime() + 60_000)}
                      where owner_id = ${gus.userId}`;
      const sender = fakeSender();
      await dispatchNotifications(testSql(), sender, { ownerIds: [gus.userId], now });
      expect(sender.sent).toStrictEqual([]);
      const afterLease = new Date(now.getTime() + 2 * 60_000);
      await dispatchNotifications(testSql(), sender, { ownerIds: [gus.userId], now: afterLease });
      // The flaky push failed: the row stays unsent with its lease released, so the next run retries.
      await dispatchNotifications(testSql(), sender, { ownerIds: [gus.userId], now: afterLease });
      expect(sender.sent.map((s) => s.payload.body)).toStrictEqual(['Leased', 'Leased']);
    } finally {
      await deleteTestUsers(gus);
    }
  });

  it('never sends a row twice when two dispatchers run at once', async () => {
    const dave = await createTestUser('dispatch-race');
    try {
      await subscribe(dave, 'ok');
      await Promise.all(Array.from({ length: 5 }, async (_, i) => enqueue(dave, `Race ${i}`)));
      const sender = fakeSender();
      await Promise.all([
        dispatchNotifications(testSql(), sender, { ownerIds: [dave.userId] }),
        dispatchNotifications(testSql(), sender, { ownerIds: [dave.userId] }),
      ]);
      const bodies = sender.sent.map((s) => String(s.payload.body)).toSorted();
      expect(bodies).toStrictEqual(['Race 0', 'Race 1', 'Race 2', 'Race 3', 'Race 4']);
    } finally {
      await deleteTestUsers(dave);
    }
  });
});

describe('hourly tick', () => {
  let user: TestUser;

  beforeAll(async () => {
    user = await createTestUser('tick');
    await testSql()`update nett.profiles set digest_hour = 20, cash_check_weekday = 0 where owner_id = ${user.userId}`;
    await testSql()`insert into nett.questions (owner_id, kind, prompt, options, urgent)
                    values (${user.userId}, 'categorize', 'Rs 850.00 at SAMPLE CAFE on 17 Nov. What was it?', '[]', true)`;
  });

  afterAll(async () => {
    await deleteTestUsers(user);
  });

  function deps(calls: string[], extra: Partial<TickDeps> = {}): TickDeps {
    return {
      sql: testSql(),
      ownerIds: [user.userId],
      review: {
        raiseCashCheck: async () => {
          calls.push('cash_check');
          return crypto.randomUUID();
        },
        runReviewSweep: async () => {
          calls.push('sweep');
          return { flagged: 0 };
        },
      },
      ...extra,
    };
  }

  it('sends the evening digest once a day and runs the weekly cash check', async () => {
    const calls: string[] = [];
    const sunday2030 = new Date('2026-12-06T15:00:00Z'); // 20:30 in Colombo
    const first = await runTick(deps(calls), sunday2030);
    const again = await runTick(deps(calls), new Date('2026-12-06T16:00:00Z'));
    expect(first).toMatchObject({ owners: 1, acted: { digest: 1, cash_check: 1 }, failed: 0 });
    expect(again.acted.digest).toBe(0);
    expect(calls).toStrictEqual(['cash_check', 'cash_check']);
    const rows = await notificationsOf(user);
    expect(rows.filter((n) => n.kind === 'digest').map((d) => [d.dedupe_key, d.body])).toStrictEqual([
      ['digest:2026-12-06', '1 question is waiting. About a minute to clear. 1 needs you soon.'],
    ]);
  });

  it('isolates a failing job and audits it', async () => {
    const calls: string[] = [];
    const failing = deps(calls, {
      review: {
        raiseCashCheck: async () => null,
        runReviewSweep: async () => {
          throw Object.assign(new Error('boom'), { code: 'not_implemented' });
        },
      },
    });
    const summary = await runTick(failing, new Date('2026-12-07T23:45:00Z')); // 05:15 Tue in Colombo
    expect(summary).toMatchObject({ ran: { review_sweep: 1 }, failed: 1 });
    const audit = await testSql()<{ action: string; outcome: string; detail: Record<string, unknown> }[]>`
      select action, outcome, detail from nett.audit_log where owner_id = ${user.userId} and action = 'cron.review_sweep'`;
    expect([...audit]).toStrictEqual([
      { action: 'cron.review_sweep', outcome: 'error', detail: { error: 'not_implemented' } },
    ]);
  });

  it('resets demo owners at 03:00 only when a reset is wired', async () => {
    const demo = await createTestUser('tick-demo');
    try {
      await testSql()`update nett.profiles set is_demo = true where owner_id = ${demo.userId}`;
      const reset: string[] = [];
      const at3 = new Date('2026-12-07T21:30:00Z'); // 03:00 Tue in Colombo
      const wired = await runTick(
        {
          ...deps([]),
          ownerIds: [demo.userId],
          resetDemo: async (owner, now) => {
            reset.push(`${owner.userId} ${owner.timeZone} ${now.toISOString()}`);
          },
        },
        at3,
      );
      const unwired = await runTick({ ...deps([]), ownerIds: [demo.userId] }, at3);
      expect([wired.acted.demo_reset, unwired.acted.demo_reset, reset]).toStrictEqual([
        1,
        0,
        [`${demo.userId} Asia/Colombo ${at3.toISOString()}`],
      ]);
    } finally {
      await deleteTestUsers(demo);
    }
  });
});

describe('route handlers', () => {
  let user: TestUser;

  beforeAll(async () => {
    user = await createTestUser('routes');
  });

  afterAll(async () => {
    await deleteTestUsers(user);
  });

  it('guards the cron and dispatch routes with the secret', async () => {
    const tick = createCronTickHandler({
      sql: testSql(),
      cronSecret: SECRET,
      ownerIds: [user.userId],
      review: { raiseCashCheck: async () => null, runReviewSweep: async () => ({ flagged: 0 }) },
    });
    const unconfigured = createDispatchHandler({
      sql: testSql(),
      cronSecret: undefined,
      sender: fakeSender(),
    });
    const noPush = createDispatchHandler({ sql: testSql(), cronSecret: SECRET, sender: null });
    const statuses = await Promise.all([
      tick(post('/api/cron/tick')).then((r) => r.status),
      tick(post('/api/cron/tick', { secret: `${SECRET}x` })).then((r) => r.status),
      tick(post('/api/cron/tick', { secret: SECRET, method: 'GET', body: undefined })).then((r) => r.status),
      tick(post('/api/cron/tick', { secret: SECRET })).then((r) => r.status),
      unconfigured(post('/api/push/dispatch', { secret: SECRET })).then((r) => r.status),
      noPush(post('/api/push/dispatch', { secret: SECRET })).then((r) => r.status),
    ]);
    expect(statuses).toStrictEqual([401, 401, 405, 200, 503, 503]);
  });

  it('dispatches through the route and answers with counts only', async () => {
    await subscribe(user, 'ok');
    await enqueue(user, 'Via the route');
    const sender = fakeSender();
    const handler = createDispatchHandler({
      sql: testSql(),
      cronSecret: SECRET,
      sender,
      ownerIds: [user.userId],
    });
    const res = await handler(post('/api/push/dispatch', { secret: SECRET }));
    await expect(res.json()).resolves.toMatchObject({ owners: 1, sent: 1 });
    expect(sender.sent).toHaveLength(1);
  });

  it('saves and deletes the signed-in user subscription, audited', async () => {
    const handler = createPushSubscriptionHandler({
      sql: testSql(),
      currentUser: async () => ({ userId: user.userId, sessionId: 'session-1' }),
    });
    const endpoint = `https://fcm.googleapis.com/fcm/send/${crypto.randomUUID()}`;
    const saved = await handler(
      post('/api/push/subscribe', { body: { endpoint, expirationTime: null, keys: KEYS } }),
    );
    const stored = await subscriptionsOf(user);
    const deleted = await handler(post('/api/push/subscribe', { method: 'DELETE', body: { endpoint } }));
    expect([saved.status, deleted.status]).toStrictEqual([204, 204]);
    expect(stored.map((s) => s.endpoint)).toContain(endpoint);
    await expect(subscriptionsOf(user)).resolves.not.toContainEqual(expect.objectContaining({ endpoint }));
    const audit = await testSql()<{ action: string }[]>`
      select action from nett.audit_log
      where owner_id = ${user.userId} and action like 'web.push_%' and outcome = 'ok' order by id`;
    expect(audit.map((a) => a.action)).toStrictEqual(['web.push_subscribe', 'web.push_unsubscribe']);
  });

  it('refuses anonymous, cross-site, non-JSON and malformed subscription requests', async () => {
    const anonymous = createPushSubscriptionHandler({ sql: testSql(), currentUser: async () => null });
    const handler = createPushSubscriptionHandler({
      sql: testSql(),
      currentUser: async () => ({ userId: user.userId, sessionId: null }),
    });
    const body = { endpoint: 'https://fcm.googleapis.com/fcm/send/x', keys: KEYS };
    const statuses = await Promise.all([
      anonymous(post('/api/push/subscribe', { body })).then((r) => r.status),
      handler(post('/api/push/subscribe', { body, headers: { origin: 'https://evil.test' } })).then(
        (r) => r.status,
      ),
      handler(post('/api/push/subscribe', { body, headers: { 'sec-fetch-site': 'cross-site' } })).then(
        (r) => r.status,
      ),
      handler(post('/api/push/subscribe', { body, headers: { 'content-type': 'text/plain' } })).then(
        (r) => r.status,
      ),
      handler(post('/api/push/subscribe', { body: { endpoint: 'http://insecure.test/x', keys: KEYS } })).then(
        (r) => r.status,
      ),
      handler(post('/api/push/subscribe', { body: { nope: true } })).then((r) => r.status),
      handler(post('/api/push/subscribe', { method: 'PUT', body })).then((r) => r.status),
    ]);
    expect(statuses).toStrictEqual([401, 403, 403, 415, 400, 400, 405]);
  });

  it('answers 400 for a non push-service host and 403 for the demo workspace', async () => {
    const demo = await createTestUser('push-route-demo');
    try {
      await testSql()`update nett.profiles set is_demo = true where owner_id = ${demo.userId}`;
      const asDemo = createPushSubscriptionHandler({
        sql: testSql(),
        currentUser: async () => ({ userId: demo.userId, sessionId: null }),
      });
      const asMember = createPushSubscriptionHandler({
        sql: testSql(),
        currentUser: async () => ({ userId: user.userId, sessionId: null }),
      });
      const internal = { endpoint: 'https://internal-service.example/hook', keys: KEYS };
      const real = { endpoint: `https://fcm.googleapis.com/fcm/send/${crypto.randomUUID()}`, keys: KEYS };
      const [refusedHost, refusedDemo] = await Promise.all([
        asMember(post('/api/push/subscribe', { body: internal })),
        asDemo(post('/api/push/subscribe', { body: real })),
      ]);
      expect([refusedHost.status, refusedDemo.status]).toStrictEqual([400, 403]);
      await expect(refusedDemo.json()).resolves.toMatchObject({ error: 'forbidden' });
      await expect(subscriptionsOf(demo)).resolves.toStrictEqual([]);
    } finally {
      await deleteTestUsers(demo);
    }
  });
});
