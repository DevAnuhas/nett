import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
// oxlint-disable-next-line import/no-namespace -- spy on the audit export for the lost-log regression
import * as db from '../../../src/db.ts';
import { one } from '../../../src/db.ts';
import { dispatchApnsCanary } from '../../../src/platform/apns-canary.ts';
import { createDispatchHandler } from '../../../src/platform/routes.ts';
import { endAllSessions, startSignInSession } from '../auth-sessions.ts';
import { asUser, createTestUser, deleteTestUsers, testSql } from '../helpers.ts';
import type { TestUser } from '../helpers.ts';

const SECRET = 'cron-secret-for-sandbox-tests-0123456789';

async function bind(user: TestUser, environment: 'development' | 'production') {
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
  return { bindingId: id, ownerId: user.userId, sessionId, token };
}

describe('sandbox APNs canary', () => {
  let owner: TestUser;
  let another: TestUser;

  beforeAll(async () => {
    owner = await createTestUser('canary');
    another = await createTestUser('canary-other');
  });
  afterAll(async () => {
    await deleteTestUsers(owner, another);
  });

  it('consumes one opted-in attempt across concurrent requests and a lost response', async () => {
    const binding = await bind(owner, 'development');
    const sender = vi.fn<(_token: string) => Promise<'accepted'>>(async () => {
      throw new Error('response lost');
    });
    const results = await Promise.all([
      dispatchApnsCanary(testSql(), binding, sender),
      dispatchApnsCanary(testSql(), binding, sender),
    ]);
    const attempt = await dispatchApnsCanary(testSql(), binding, sender);
    const rows = await asUser(
      owner,
      async ({ tx }) => tx<{ action: string; detail: unknown }[]>`
      select action, detail from nett.audit_log where target_id = ${binding.bindingId} order by id
    `,
    );
    expect(results.map((r) => r.status).toSorted()).toStrictEqual(['unavailable', 'uncertain']);
    expect(attempt).toStrictEqual({ status: 'unavailable', auditRecorded: null });
    expect(sender).toHaveBeenCalledExactlyOnceWith(binding.token);
    expect(rows).toMatchObject([
      { action: 'system.apns_canary_claim', detail: {} },
      { action: 'system.apns_canary_result', detail: { result: 'uncertain' } },
    ]);
  });

  it('refuses the wrong owner, environment, or session and preserves their bindings', async () => {
    const development = await bind(another, 'development');
    const production = await bind(owner, 'production');
    const mismatch = { ...development, ownerId: owner.userId };
    const stale = { ...development, sessionId: await startSignInSession(another) };
    const sender = vi.fn<(_token: string) => Promise<'accepted'>>(async () => 'accepted' as const);
    const rejected = await Promise.all(
      [production, mismatch, stale].map(async (binding) => dispatchApnsCanary(testSql(), binding, sender)),
    );
    const asWeb = await asUser(
      another,
      async ({ tx }) =>
        one(
          await tx<{ token: string | null }[]>`
        select nett.lock_apns_canary_target(${development.bindingId}, ${development.sessionId}) as token
      `,
        ).token,
    );
    const count = await asUser(
      owner,
      async ({ tx }) =>
        one(
          await tx<{ count: number }[]>`
        select count(*)::int as count from nett.apns_tokens where id = ${production.bindingId}
      `,
        ).count,
    );
    expect(rejected.map((r) => r.status)).toStrictEqual(['unavailable', 'unavailable', 'unavailable']);
    expect(asWeb).toBeNull();
    expect(count).toBe(1);
    expect(sender).not.toHaveBeenCalled();
  });

  it('holds the token lock through delivery and reports acceptance even when the audit fails', async () => {
    const binding = await bind(owner, 'development');
    const log = vi.spyOn(db, 'audit').mockRejectedValueOnce(new Error('synthetic audit failure'));
    const locks: boolean[] = [];
    try {
      const result = await dispatchApnsCanary(testSql(), binding, async () => {
        const { free } = one(
          await testSql()<{ free: boolean }[]>`
          select pg_try_advisory_xact_lock(hashtextextended(${binding.token}, 912503)) as free
        `,
        );
        locks.push(free);
        return 'accepted';
      });
      expect(locks).toStrictEqual([false]);
      expect(result).toStrictEqual({ status: 'accepted', auditRecorded: false });
    } finally {
      log.mockRestore();
    }
  });

  it('revalidates the acknowledged claim after sign-out', async () => {
    const signedOut = await createTestUser('canary-revalidation');
    try {
      const binding = await bind(signedOut, 'development');
      const opts = { actor: { type: 'system' as const } };
      const claimed = await asUser(
        signedOut,
        async ({ tx }) =>
          one(
            await tx<{ ok: boolean }[]>`
          select nett.claim_apns_canary(${binding.bindingId}, ${binding.sessionId}) as ok
        `,
          ).ok,
        opts,
      );
      await endAllSessions(signedOut);
      const live = await asUser(
        signedOut,
        async ({ tx }) =>
          one(
            await tx<{ token: string | null }[]>`
          select nett.lock_apns_canary_target(${binding.bindingId}, ${binding.sessionId}) as token
        `,
          ).token,
        opts,
      );
      expect([claimed, live]).toStrictEqual([true, null]);
    } finally {
      await deleteTestUsers(signedOut);
    }
  });

  it('requires the cron secret and explicit route, then refuses a signed-out binding', async () => {
    const signedOut = await createTestUser('canary-signed-out');
    try {
      const binding = await bind(signedOut, 'development');
      const sender = vi.fn<(_token: string) => Promise<'accepted'>>(async () => 'accepted' as const);
      const canary = vi.fn<() => ReturnType<typeof dispatchApnsCanary>>(async () =>
        dispatchApnsCanary(testSql(), binding, sender),
      );
      const handler = createDispatchHandler({
        sql: testSql(),
        sender: null,
        cronSecret: SECRET,
        apnsCanary: canary,
        ownerIds: [],
      });
      const url = 'https://nett.example.test/api/push/dispatch';
      const normal = await handler(
        new Request(url, { method: 'POST', headers: { authorization: `Bearer ${SECRET}` } }),
      );
      const unauthorized = await handler(new Request(`${url}?apns-canary=1`, { method: 'POST' }));
      expect([normal.status, unauthorized.status]).toStrictEqual([503, 401]);
      expect(canary).not.toHaveBeenCalled();
      await endAllSessions(signedOut);
      const response = await handler(
        new Request(`${url}?apns-canary=1`, {
          method: 'POST',
          headers: { authorization: `Bearer ${SECRET}` },
        }),
      );
      expect([response.status, await response.json()]).toStrictEqual([
        503,
        { status: 'unavailable', auditRecorded: null },
      ]);
      expect(canary).toHaveBeenCalledExactlyOnceWith();
      expect(sender).not.toHaveBeenCalled();
    } finally {
      await deleteTestUsers(signedOut);
    }
  });
});
