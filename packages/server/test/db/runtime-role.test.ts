/** The runtime role (D-021) can only reach data by becoming `authenticated` with claims. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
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

  it('cancels a statement after 15 s and a lock wait after 5 s, so a stuck one fails fast', async () => {
    // A statement that cannot finish (a lock it waits on, a pooler connection gone quiet) held a
    // pooled connection until Vercel ended the request at 300 s. Far above any real statement
    // (the slowest in production is under half a second); far below the platform's limit.
    const [row] = await app<{ statement: string; lock: string }[]>`
      select current_setting('statement_timeout') as statement, current_setting('lock_timeout') as lock`;
    expect([row?.statement, row?.lock]).toStrictEqual(['15s', '5s']);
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
