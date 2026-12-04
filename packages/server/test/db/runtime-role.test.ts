/** The runtime role (D-021) can only reach data by becoming `authenticated` with claims. */
// oxlint-disable-next-line import/no-nodejs-modules -- tests run in Node; a real wait, not a faked clock
import { setTimeout as sleep } from 'node:timers/promises';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createAgentToken, createDevice, upsertOAuthGrant } from '../../src/access.ts';
import { createDb } from '../../src/db.ts';
import type { Sql } from '../../src/db.ts';
import { runTick } from '../../src/platform/cron.ts';
import { seedEverything } from './rls/fixture.ts';
import { dispatchNotifications } from '../../src/platform/dispatch.ts';
import { createIngestHandler } from '../../src/platform/ingest-http.ts';
import {
  listOwnersForJobs,
  listOwnersWithUnsentNotifications,
  resolveAgentToken,
  resolveDeviceToken,
  resolveOAuthGrant,
  wipeDemoOwner,
} from '../../src/system.ts';
import { TEST_DATABASE_URL, asUser, createTestUser, deleteTestUsers, testSql } from './helpers.ts';
import type { TestUser } from './helpers.ts';

/** A promise and the function that settles it. */
function deferred(): { promise: Promise<void>; resolve: () => void } {
  const out: { resolve?: () => void } = {};
  // oxlint-disable-next-line promise/avoid-new -- a gate the test opens by hand
  const promise = new Promise<void>((resolve) => {
    out.resolve = resolve;
  });
  return {
    promise,
    resolve: () => {
      out.resolve?.();
    },
  };
}

/** Resolves once a backend running a statement that contains `fragment` waits on a lock. */
async function waitsOnLock(fragment: string): Promise<void> {
  await vi.waitFor(async () => {
    const [row] = await testSql()<{ n: number }[]>`
      select count(*)::integer as n from pg_stat_activity
      where wait_event_type = 'Lock' and query like ${`%${fragment}%`}`;
    expect(row?.n).toBeGreaterThan(0);
  });
}

describe('nett_app runtime role', () => {
  let app: Sql;
  let user: TestUser;

  beforeAll(async () => {
    const password = crypto.randomUUID();
    await testSql().unsafe(`alter role nett_app with login password '${password}'`);
    const url = new URL(TEST_DATABASE_URL);
    url.username = 'nett_app';
    url.password = password;
    app = createDb(url.toString(), { max: 1 });
    user = await createTestUser('runtime-platform');
  });

  afterAll(async () => {
    await app.end({ timeout: 5 });
    await deleteTestUsers(user);
  });

  it('ends a transaction left idle for 30 s, so a frozen client cannot pin a pooled connection', async () => {
    // D-035: a serverless instance suspended mid-transaction left sessions "idle in transaction"
    // forever and starved the pooler. The role default applies to every login, pooled or direct.
    const [row] = await app<{ timeout: string }[]>`
      select current_setting('idle_in_transaction_session_timeout') as timeout`;
    expect(row?.timeout).toBe('30s');
  });

  it('cancels a statement after 15 s, a lock wait included, and sets no shorter lock timeout', async () => {
    // A statement that cannot finish (a lock it waits on, a pooler connection gone quiet) held a
    // pooled connection until Vercel ended the request at 300 s. Far above any real statement
    // (the slowest in production is under half a second); far below the platform's limit. A lock
    // wait is part of its statement, so it stops at 15 s too: no separate, shorter lock timeout
    // (see the ingest test below).
    const [row] = await app<{ statement: string; lock: string }[]>`
      select current_setting('statement_timeout') as statement, current_setting('lock_timeout') as lock`;
    expect([row?.statement, row?.lock]).toStrictEqual(['15s', '0']);
  });

  // A reset, an import or a question-group answer can hold the phone's device row for seconds (the
  // longest measured: 9.1 s). The phone's token lookup waits on that row, outside any try: a lock
  // timeout there is a 500, and the Shortcut does not retry, so the SMS would be lost.
  it('lets an SMS whose device lookup waits 6 s behind a held lock still land', async () => {
    const device = await asUser(user, async (ctx) => createDevice(ctx, 'Runtime locked phone'));
    const ingest = createIngestHandler({ sql: app, ingestSms: async () => ({ status: 'accepted' }) });
    const locked = deferred();
    const queued = deferred();
    const holder = testSql().begin(async (tx) => {
      await tx`select id from nett.devices where id = ${device.item.id} for update`;
      locked.resolve();
      await queued.promise;
      await sleep(6000);
    });
    await locked.promise;
    const started = performance.now();
    const sent = ingest(
      new Request('http://localhost/ingest', {
        method: 'POST',
        headers: { authorization: `Bearer ${device.token}`, 'content-type': 'application/json' },
        body: JSON.stringify({
          text: 'Synthetic SMS',
          sender: 'COMBANK',
          received_at: new Date().toISOString(),
        }),
      }),
    );
    await waitsOnLock('resolve_device_token');
    queued.resolve();
    const [res] = await Promise.all([sent, holder]);
    const waited = performance.now() - started;
    expect({ status: res.status, waitedPastSixSeconds: waited >= 6000 }).toStrictEqual({
      status: 202,
      waitedPastSixSeconds: true,
    });
  });

  it('has no table access without set role', async () => {
    await expect(app`select count(*) from nett.accounts`).rejects.toMatchObject({ code: '42501' });
  });

  it('can resolve tokens through the security-definer functions', async () => {
    const rows = await app`select * from nett.resolve_agent_token(${'0'.repeat(64)})`;
    expect(rows).toHaveLength(0);
  });

  it('cannot become postgres or service_role', async () => {
    await expect(app.unsafe('set role postgres')).rejects.toMatchObject({ code: '42501' });
    await expect(app.unsafe('set role service_role')).rejects.toMatchObject({ code: '42501' });
  });

  it('reads through RLS once it becomes authenticated', async () => {
    const rows = await app.begin(async (tx) => {
      await tx.unsafe('set local role authenticated');
      await tx`select set_config('request.jwt.claim.sub', ${crypto.randomUUID()}, true)`;
      return tx<{ n: number }[]>`select count(*)::int as n from nett.accounts`;
    });
    expect(rows[0]?.n).toBe(0);
  });

  it('resolves device tokens, agent tokens and OAuth grants for the platform', async () => {
    const device = await asUser(user, async (ctx) => createDevice(ctx, 'Runtime phone'));
    const pat = await asUser(user, async (ctx) =>
      createAgentToken(ctx, { name: 'Runtime agent', scope: 'read' }),
    );
    await asUser(user, async (ctx) =>
      upsertOAuthGrant(ctx, { clientId: 'runtime-client', clientName: null, scope: 'read_write' }),
    );
    await expect(resolveDeviceToken(app, device.token)).resolves.toMatchObject({ userId: user.userId });
    await expect(resolveAgentToken(app, pat.token)).resolves.toMatchObject({
      userId: user.userId,
      scope: 'read',
    });
    await expect(resolveOAuthGrant(app, user.userId, 'runtime-client')).resolves.toMatchObject({
      scope: 'read_write',
    });
  });

  it('enumerates owners for the scheduler and the push dispatcher', async () => {
    await asUser(user, async ({ tx }) => {
      await tx`insert into nett.notifications (kind, title, body) values ('alert', 'Runtime', 'Synthetic')`;
    });
    const owners = await listOwnersForJobs(app);
    expect(owners.map((o) => o.userId)).toContain(user.userId);
    await expect(listOwnersWithUnsentNotifications(app, 1000)).resolves.toContain(user.userId);
  });

  it('runs ingest, dispatch and the tick end to end', async () => {
    const device = await asUser(user, async (ctx) => createDevice(ctx, 'Runtime ingest'));
    const ingest = createIngestHandler({ sql: app, ingestSms: async () => ({ status: 'accepted' }) });
    const res = await ingest(
      new Request('http://localhost/ingest', {
        method: 'POST',
        headers: { authorization: `Bearer ${device.token}`, 'content-type': 'application/json' },
        body: JSON.stringify({
          text: 'Synthetic SMS',
          sender: 'COMBANK',
          received_at: new Date().toISOString(),
        }),
      }),
    );
    const dispatched = await dispatchNotifications(
      app,
      { send: async () => ({ ok: true }) },
      { ownerIds: [user.userId] },
    );
    const tick = await runTick(
      {
        sql: app,
        ownerIds: [user.userId],
        review: { raiseCashCheck: async () => null, runReviewSweep: async () => ({ flagged: 0 }) },
      },
      new Date('2026-12-06T15:00:00Z'),
    );
    expect([res.status, dispatched.errors, tick.failed]).toStrictEqual([202, 0, 0]);
  });

  it('wipes a demo workspace with ledger data, deferred checks included', async () => {
    const demo = await createTestUser('runtime-demo');
    try {
      await testSql()`update nett.profiles set is_demo = true where owner_id = ${demo.userId}`;
      await asUser(demo, async (ctx) => seedEverything(ctx));
      await expect(wipeDemoOwner(app, demo.userId)).resolves.toBeGreaterThan(10);
      const [left] = await testSql()<{ n: number }[]>`
        select count(*)::integer as n from nett.transactions where owner_id = ${demo.userId}`;
      expect(left?.n).toBe(0);
    } finally {
      await deleteTestUsers(demo);
    }
  });
});
