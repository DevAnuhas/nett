/**
 * nett.session_is_active: whether a Supabase Auth session still exists, asked on every request on
 * top of the access token's signature (D-046, hardened). The bare test image gets GoTrue's
 * auth.sessions from test/db/fixtures/gotrue-sessions.sql.
 */
// oxlint-disable-next-line import/no-nodejs-modules -- tests run in Node; a real wait, not a faked clock
import { setTimeout as sleep } from 'node:timers/promises';
import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sessionIsActive } from '../../../src/system.ts';
import { TEST_DATABASE_URL, createTestUser, deleteTestUsers, testSql } from '../helpers.ts';
import type { TestUser } from '../helpers.ts';

/** 'answered', or 'withdrawn' when the check was rejected: its signal took it back. */
async function settledAs(check: Promise<boolean>): Promise<string> {
  try {
    await check;
    return 'answered';
  } catch {
    return 'withdrawn';
  }
}

describe('session is active (nett.session_is_active)', () => {
  let user: TestUser;
  const sessions = { open: '', later: '', ended: '' };

  beforeAll(async () => {
    user = await createTestUser('session-active');
    sessions.open = crypto.randomUUID();
    sessions.later = crypto.randomUUID();
    sessions.ended = crypto.randomUUID();
    const sql = testSql();
    await sql`
      insert into auth.sessions (id, user_id, created_at, not_after) values
        (${sessions.open}, ${user.userId}, now(), null),
        (${sessions.later}, ${user.userId}, now(), now() + interval '1 hour'),
        (${sessions.ended}, ${user.userId}, now() - interval '2 hours', now() - interval '1 minute')`;
  });

  afterAll(async () => {
    await testSql()`delete from auth.sessions where user_id = ${user.userId}`;
    await deleteTestUsers(user);
  });

  it('answers true for a session that exists and has not reached its end time', async () => {
    await expect(
      Promise.all([sessionIsActive(testSql(), sessions.open), sessionIsActive(testSql(), sessions.later)]),
    ).resolves.toStrictEqual([true, true]);
  });

  it('answers false once the session is past its end time, or gone (signed out, a link tapped)', async () => {
    const gone = crypto.randomUUID();
    await expect(
      Promise.all([sessionIsActive(testSql(), sessions.ended), sessionIsActive(testSql(), gone)]),
    ).resolves.toStrictEqual([false, false]);
  });

  it('answers false for a session deleted while signed in', async () => {
    const deleted = crypto.randomUUID();
    await testSql()`insert into auth.sessions (id, user_id, created_at) values (${deleted}, ${user.userId}, now())`;
    const before = await sessionIsActive(testSql(), deleted);
    await testSql()`delete from auth.sessions where id = ${deleted}`;
    await expect(sessionIsActive(testSql(), deleted)).resolves.toBe(false);
    expect(before).toBe(true);
  });

  it('answers false for an id that is not a session id, without asking the database', async () => {
    await expect(sessionIsActive(testSql(), 'not-a-session')).resolves.toBe(false);
  });

  // The web app gives up on a check that cannot get a connection in time (the page shows its error
  // state). Withdrawn by its signal, the queued check is never sent: it does not take a connection
  // later from the requests still waiting.
  it('never sends a check withdrawn by its signal while it waited for a connection', async () => {
    const sent: string[] = [];
    const pool = postgres(TEST_DATABASE_URL, {
      max: 1,
      prepare: false,
      debug: (_connection, query) => {
        sent.push(query);
      },
    });
    try {
      const release: { open?: () => void } = {};
      const holding = pool.begin(async () => {
        // oxlint-disable-next-line promise/avoid-new -- a gate the test opens by hand
        await new Promise<void>((resolve) => {
          release.open = resolve;
        });
      });
      await expect.poll(() => release.open !== undefined).toBe(true);
      const given = new AbortController();
      const check = settledAs(sessionIsActive(pool, sessions.open, { signal: given.signal }));
      given.abort();
      const early = await Promise.race([check, sleep(500, 'still queued')]);
      release.open?.();
      await holding;
      await check;
      await pool`select 1`;
      expect({
        early,
        asked: sent.filter((query) => query.includes('session_is_active')).length,
      }).toStrictEqual({ early: 'withdrawn', asked: 0 });
    } finally {
      await pool.end({ timeout: 5 });
    }
  });

  it('may be executed by the server roles only, never by anon or a signed-in user', async () => {
    const rows = await testSql()<{ role: string; allowed: boolean }[]>`
      select r as role, has_function_privilege(r, 'nett.session_is_active(uuid)', 'execute') as allowed
      from unnest(array['nett_app', 'service_role', 'anon', 'authenticated']) as r order by r`;
    expect(rows.map((r) => [r.role, r.allowed])).toStrictEqual([
      ['anon', false],
      ['authenticated', false],
      ['nett_app', true],
      ['service_role', true],
    ]);
  });
});
