import { describe, expect, it, vi } from 'vitest';
import { one } from '../../../src/db.ts';
import { enqueueNotification } from '../../../src/notify.ts';
import type { ApnsOutboxSender } from '../../../src/platform/apns-outbox.ts';
import { DISPATCH_LIMITS, dispatchNotifications } from '../../../src/platform/dispatch.ts';
import type { PushSender } from '../../../src/platform/dispatch.ts';
import { createDispatchHandler } from '../../../src/platform/routes.ts';
import { endAllSessions, startSignInSession } from '../auth-sessions.ts';
import { asUser, createTestUser, deleteTestUsers, testSql } from '../helpers.ts';
import type { TestUser } from '../helpers.ts';

const SECRET = 'synthetic-apns-outbox-secret-0123456789';

async function withAccount(label: string, run: (user: TestUser) => Promise<void>): Promise<void> {
  const user = await createTestUser(label);
  try {
    await run(user);
  } finally {
    await deleteTestUsers(user);
  }
}

async function bind(user: TestUser, environment = 'development') {
  const sessionId = await startSignInSession(user);
  const token = crypto.randomUUID().replaceAll('-', '').repeat(2);
  const { id } = await asUser(user, async ({ tx }) =>
    one(
      await tx<{ id: string }[]>`
    insert into nett.apns_tokens (token, environment, sign_in_session_id)
    values (${token}, ${environment}, ${sessionId}) returning id
  `,
    ),
  );
  return { binding: { ownerId: user.userId, bindingId: id, sessionId }, token };
}

async function enqueue(user: TestUser, title: string, now = new Date()): Promise<void> {
  await asUser(
    user,
    async (ctx) =>
      enqueueNotification(ctx, {
        kind: 'digest',
        title,
        body: 'Two questions are waiting.',
        url: '/questions',
      }),
    { now },
  );
}

async function outbox(user: TestUser) {
  return asUser(
    user,
    async ({ tx }) => tx<{ apns_result: string | null; sent: boolean }[]>`
    select apns_result, sent_at is not null as sent from nett.notifications order by title
  `,
  );
}

async function bindingCount(user: TestUser): Promise<number> {
  return asUser(
    user,
    async ({ tx }) =>
      one(
        await tx<{ count: number }[]>`
    select count(*)::int as count from nett.apns_tokens
  `,
      ).count,
  );
}

describe('sandbox APNs outbox', () => {
  it('sends an existing row to web and the opted-in iPhone once across concurrent dispatches', async () => {
    await withAccount('outbox-web-apns', async (user) => {
      const { binding, token } = await bind(user);
      await enqueue(user, 'Sample digest');
      await asUser(
        user,
        async ({ tx }) => tx`
        insert into nett.push_subscriptions (endpoint, p256dh, auth)
        values ('https://fcm.googleapis.com/fcm/send/' || ${crypto.randomUUID()}, 'synthetic', 'synthetic')
      `,
      );
      const apns = vi.fn<ApnsOutboxSender['send']>(async () => ({ status: 'accepted' }));
      const web = vi.fn<PushSender['send']>(async () => ({ ok: true }));
      const handler = createDispatchHandler({
        sql: testSql(),
        cronSecret: SECRET,
        sender: { send: web },
        apnsOutbox: { binding, send: apns },
        ownerIds: [user.userId],
      });
      const request = () =>
        new Request('https://nett.example.test/api/push/dispatch', {
          method: 'POST',
          headers: { authorization: `Bearer ${SECRET}` },
        });
      const responses = await Promise.all([handler(request()), handler(request())]);
      expect(responses.map((response) => response.status)).toStrictEqual([200, 200]);
      expect(web).toHaveBeenCalledExactlyOnceWith(expect.anything(), expect.any(String), expect.anything());
      expect(apns).toHaveBeenCalledExactlyOnceWith(
        token,
        expect.objectContaining({ title: 'Sample digest', url: '/questions' }),
        expect.objectContaining({ urgency: 'normal', topic: 'digest' }),
      );
      await expect(outbox(user)).resolves.toMatchObject([{ apns_result: 'accepted', sent: true }]);
    });
  });

  it.each([
    { label: 'production', prepare: async (user: TestUser) => bind(user, 'production'), remaining: 1 },
    {
      label: 'revoked-session',
      prepare: async (user: TestUser) => {
        const target = await bind(user);
        await endAllSessions(user);
        return target;
      },
      remaining: 1,
    },
    {
      label: 'withdrawn-binding',
      prepare: async (user: TestUser) => {
        const target = await bind(user);
        await asUser(
          user,
          async ({ tx }) => tx`
        select nett.unregister_apns_token(${target.token}, ${target.binding.sessionId}, false)
      `,
        );
        return target;
      },
      remaining: 0,
    },
  ])('refuses a $label registration before the transport', async ({ label, prepare, remaining }) => {
    await withAccount(`outbox-${label}`, async (user) => {
      const { binding } = await prepare(user);
      await enqueue(user, 'Sample inactive binding');
      const send = vi.fn<ApnsOutboxSender['send']>(async () => ({ status: 'accepted' }));
      const result = await dispatchNotifications(testSql(), null, { apns: { binding, send } });
      expect(result.sent).toBe(0);
      expect(send).not.toHaveBeenCalled();
      await expect(outbox(user)).resolves.toMatchObject([{ apns_result: 'unavailable', sent: true }]);
      await expect(bindingCount(user)).resolves.toBe(remaining);
    });
  });

  it('retries a known provider response on a later sweep and defers other alerts for the same binding', async () => {
    await withAccount('outbox-provider-retry', async (user) => {
      const { binding } = await bind(user);
      const now = new Date();
      await enqueue(user, 'A rate limited', now);
      await enqueue(user, 'B during cooldown', now);
      const send = vi.fn<ApnsOutboxSender['send']>(async () => ({ status: 'accepted' }));
      send.mockResolvedValueOnce({ status: 'retry' });
      const apns = { binding, send };
      await dispatchNotifications(testSql(), null, { apns, now });
      expect(send).toHaveBeenCalledExactlyOnceWith(expect.any(String), expect.anything(), expect.anything());
      await expect(outbox(user)).resolves.toMatchObject([
        { apns_result: null, sent: false },
        { apns_result: null, sent: false },
      ]);
      await dispatchNotifications(testSql(), null, { apns, now: new Date(now.getTime() + 1000) });
      expect(send).toHaveBeenCalledExactlyOnceWith(expect.any(String), expect.anything(), expect.anything());
      await dispatchNotifications(testSql(), null, {
        apns,
        now: new Date(now.getTime() + DISPATCH_LIMITS.leaseMs + 60_000),
      });
      expect(send).toHaveBeenCalledTimes(3);
      await expect(outbox(user)).resolves.toMatchObject([
        { apns_result: 'accepted', sent: true },
        { apns_result: 'accepted', sent: true },
      ]);
    });
  });

  it('retires a current 410 binding while holding the token fence, and preserves a newer refresh', async () => {
    await withAccount('outbox-retire', async (user) => {
      const { binding, token } = await bind(user);
      const send = vi.fn<ApnsOutboxSender['send']>(async () => {
        const { free } = one(
          await testSql()<{ free: boolean }[]>`
          select pg_try_advisory_xact_lock(hashtextextended(${token}, 912503)) as free`,
        );
        expect(free).toBe(false);
        return { status: 'retired', invalidatedAt: Date.now() };
      });
      send.mockResolvedValueOnce({ status: 'retired', invalidatedAt: 1 });
      const options = { apns: { binding, send } };
      await enqueue(user, 'A stale invalidation');
      await dispatchNotifications(testSql(), null, options);
      await expect(bindingCount(user)).resolves.toBe(1);
      await enqueue(user, 'B current invalidation');
      const result = await dispatchNotifications(testSql(), null, options);
      expect(result.pruned).toBe(1);
      await expect(bindingCount(user)).resolves.toBe(0);
      await expect(outbox(user)).resolves.toMatchObject([
        { apns_result: 'rejected', sent: true },
        { apns_result: 'retired', sent: true },
      ]);
    });
  });

  it('keeps a committed ambiguous result through web retries and uses the existing queue expiry', async () => {
    await withAccount('outbox-ambiguous', async (user) => {
      const { binding } = await bind(user);
      await enqueue(user, 'A expired', new Date(Date.now() - DISPATCH_LIMITS.maxAgeMs - 60_000));
      await enqueue(user, 'B uncertain');
      await asUser(
        user,
        async ({ tx }) => tx`
        insert into nett.push_subscriptions (endpoint, p256dh, auth)
        values ('https://fcm.googleapis.com/fcm/send/' || ${crypto.randomUUID()}, 'synthetic', 'synthetic')
      `,
      );
      const send = vi.fn<ApnsOutboxSender['send']>().mockRejectedValue(new Error('synthetic lost response'));
      const web = vi
        .fn<PushSender['send']>()
        .mockResolvedValueOnce({ ok: false, statusCode: 503, message: 'synthetic outage' })
        .mockResolvedValue({ ok: true });
      const options = { apns: { binding, send }, ownerIds: [user.userId] };
      await dispatchNotifications(testSql(), { send: web }, options);
      await dispatchNotifications(testSql(), { send: web }, options);
      expect(send).toHaveBeenCalledExactlyOnceWith(expect.any(String), expect.anything(), expect.anything());
      expect(web).toHaveBeenCalledTimes(2);
      await expect(outbox(user)).resolves.toMatchObject([
        { apns_result: null, sent: true },
        { apns_result: 'uncertain', sent: true },
      ]);
    });
  });
});
