/**
 * The session checks, bound to their person and their kind (D-118), asked on every request on top
 * of an access token's signature (D-046 hardened, D-090):
 *
 * - nett.sign_in_session_is_active (the web, the app API): the session is the token user's own
 *   sign-in, not an OAuth client's (D-111's second layer);
 * - nett.client_session_is_active (MCP): the session is the token user's grant session for the
 *   token's client.
 *
 * Both: before `not_after`, and gone once the row is. The bare test image gets GoTrue's
 * auth.sessions and auth.oauth_clients from test/db/fixtures/gotrue-sessions.sql.
 */
// oxlint-disable-next-line import/no-nodejs-modules -- tests run in Node; a real wait, not a faked clock
import { setTimeout as sleep } from 'node:timers/promises';
import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDb } from '../../../src/db.ts';
import type { Sql } from '../../../src/db.ts';
import { clientSessionIsActive, signInSessionIsActive } from '../../../src/system.ts';
import type { SessionCheckOptions } from '../../../src/system.ts';
import {
  createTestOAuthClient,
  deleteTestOAuthClients,
  startClientSession,
  startSignInSession,
} from '../auth-sessions.ts';
import { TEST_DATABASE_URL, createTestUser, deleteTestUsers, testSql } from '../helpers.ts';
import type { TestUser } from '../helpers.ts';
import { codeOf } from './outcomes.ts';

const HOUR_MS = 3_600_000;

/** 'answered', or 'withdrawn' when the check was rejected: its signal took it back. */
async function settledAs(check: Promise<boolean>): Promise<string> {
  try {
    await check;
    return 'answered';
  } catch {
    return 'withdrawn';
  }
}

/** `ms` from the database's clock: `not_after` is compared with its `now()`, never with this host's. */
async function fromDbNow(ms: number): Promise<Date> {
  const [row] = await testSql()<{ now: Date }[]>`select now() as now`;
  return new Date((row?.now ?? new Date(Number.NaN)).getTime() + ms);
}

/**
 * A pool on a database that does not exist: any query it sends fails. A check that resolves through
 * it asked nothing.
 */
function poolThatCannotAnswer(): Sql {
  const missing = new URL(TEST_DATABASE_URL);
  missing.pathname = `/session_check_missing_${crypto.randomUUID().replaceAll('-', '')}`;
  return createDb(missing.toString(), { max: 1 });
}

/** The outcome of running `query` as `role` ('anon' or 'authenticated'): 'ok' or the error code. */
async function outcomeAs(role: 'anon' | 'authenticated', query: string, params: string[]): Promise<string> {
  try {
    await testSql().begin(async (tx) => {
      await tx.unsafe(`set local role ${role}`);
      await tx.unsafe(query, params);
    });
    return 'ok';
  } catch (error) {
    return codeOf(error);
  }
}

describe('session checks bound to their person and their kind (D-118)', () => {
  let user: TestUser;
  let other: TestUser;
  let client: string;
  let otherClient: string;

  beforeAll(async () => {
    [user, other] = await Promise.all([
      createTestUser('session-check'),
      createTestUser('session-check-other'),
    ]);
    [client, otherClient] = await Promise.all([
      createTestOAuthClient('Session check client'),
      createTestOAuthClient('Session check other client'),
    ]);
  });

  afterAll(async () => {
    await deleteTestOAuthClients(client, otherClient);
    await deleteTestUsers(user, other);
  });

  describe('signInSessionIsActive (the web, the app API)', () => {
    it('answers true for the user’s own live sign-in, with no end time or one still ahead', async () => {
      const open = await startSignInSession(user);
      const boxed = await startSignInSession(user, { notAfter: await fromDbNow(HOUR_MS) });
      await expect(
        Promise.all([
          signInSessionIsActive(testSql(), { userId: user.userId, sessionId: open }),
          signInSessionIsActive(testSql(), { userId: user.userId, sessionId: boxed }),
        ]),
      ).resolves.toStrictEqual([true, true]);
    });

    it('accepts ids in either case, as Postgres compares UUIDs', async () => {
      const session = await startSignInSession(user);
      await expect(
        signInSessionIsActive(testSql(), {
          userId: user.userId.toUpperCase(),
          sessionId: session.toUpperCase(),
        }),
      ).resolves.toBe(true);
    });

    it('answers false for a live sign-in asked about with another user’s id', async () => {
      const theirs = await startSignInSession(other);
      const mine = await startSignInSession(user);
      await expect(
        Promise.all([
          signInSessionIsActive(testSql(), { userId: user.userId, sessionId: theirs }),
          signInSessionIsActive(testSql(), { userId: other.userId, sessionId: mine }),
        ]),
      ).resolves.toStrictEqual([false, false]);
    });

    it('answers false for an OAuth client’s live grant session, even the user’s own', async () => {
      const grantSession = await startClientSession(user, client);
      await expect(
        signInSessionIsActive(testSql(), { userId: user.userId, sessionId: grantSession }),
      ).resolves.toBe(false);
    });

    it('answers false for a sign-in past its not_after', async () => {
      const ended = await startSignInSession(user, { notAfter: await fromDbNow(-60_000) });
      await expect(signInSessionIsActive(testSql(), { userId: user.userId, sessionId: ended })).resolves.toBe(
        false,
      );
    });

    it('answers false once the row is deleted (signed out, a link tapped), and for one never made', async () => {
      const deleted = await startSignInSession(user);
      const before = await signInSessionIsActive(testSql(), { userId: user.userId, sessionId: deleted });
      await testSql()`delete from auth.sessions where id = ${deleted}`;
      const after = await Promise.all([
        signInSessionIsActive(testSql(), { userId: user.userId, sessionId: deleted }),
        signInSessionIsActive(testSql(), { userId: user.userId, sessionId: crypto.randomUUID() }),
      ]);
      expect({ before, after }).toStrictEqual({ before: true, after: [false, false] });
    });

    it('answers false for an id that is not a UUID, without asking the database', async () => {
      const session = await startSignInSession(user);
      const sql = poolThatCannotAnswer();
      try {
        await expect(
          Promise.all([
            signInSessionIsActive(sql, { userId: user.userId, sessionId: 'not-a-session' }),
            signInSessionIsActive(sql, { userId: 'user-1', sessionId: session }),
            signInSessionIsActive(sql, { userId: '', sessionId: '' }),
          ]),
        ).resolves.toStrictEqual([false, false, false]);
      } finally {
        await sql.end({ timeout: 0 });
      }
    });
  });

  describe('clientSessionIsActive (MCP)', () => {
    it('answers true for the user’s live grant session asked about with its own client', async () => {
      const open = await startClientSession(user, client);
      const boxed = await startClientSession(user, client, { notAfter: await fromDbNow(HOUR_MS) });
      await expect(
        Promise.all([
          clientSessionIsActive(testSql(), { userId: user.userId, sessionId: open, clientId: client }),
          clientSessionIsActive(testSql(), { userId: user.userId, sessionId: boxed, clientId: client }),
        ]),
      ).resolves.toStrictEqual([true, true]);
    });

    it('answers false for a person’s sign-in asked about as a client’s', async () => {
      const signIn = await startSignInSession(user);
      await expect(
        clientSessionIsActive(testSql(), { userId: user.userId, sessionId: signIn, clientId: client }),
      ).resolves.toBe(false);
    });

    it('answers false for a grant session asked about with another client’s id', async () => {
      const session = await startClientSession(user, client);
      await expect(
        Promise.all([
          clientSessionIsActive(testSql(), {
            userId: user.userId,
            sessionId: session,
            clientId: otherClient,
          }),
          clientSessionIsActive(testSql(), {
            userId: user.userId,
            sessionId: session,
            clientId: crypto.randomUUID(),
          }),
        ]),
      ).resolves.toStrictEqual([false, false]);
    });

    it('answers false for another user’s grant session with the same client', async () => {
      const theirs = await startClientSession(other, client);
      await expect(
        clientSessionIsActive(testSql(), { userId: user.userId, sessionId: theirs, clientId: client }),
      ).resolves.toBe(false);
    });

    it('answers false for a grant session past its not_after', async () => {
      const ended = await startClientSession(user, client, { notAfter: await fromDbNow(-60_000) });
      await expect(
        clientSessionIsActive(testSql(), { userId: user.userId, sessionId: ended, clientId: client }),
      ).resolves.toBe(false);
    });

    it('answers false once the row is deleted (Sign out everywhere), and for one never made', async () => {
      const deleted = await startClientSession(user, client);
      const session = { userId: user.userId, sessionId: deleted, clientId: client };
      const before = await clientSessionIsActive(testSql(), session);
      await testSql()`delete from auth.sessions where id = ${deleted}`;
      const after = await Promise.all([
        clientSessionIsActive(testSql(), session),
        clientSessionIsActive(testSql(), { ...session, sessionId: crypto.randomUUID() }),
      ]);
      expect({ before, after }).toStrictEqual({ before: true, after: [false, false] });
    });

    it('answers false once its client is deleted: the grant sessions go with it', async () => {
      const doomed = await createTestOAuthClient('Session check doomed client');
      const session = {
        userId: user.userId,
        sessionId: await startClientSession(user, doomed),
        clientId: doomed,
      };
      const before = await clientSessionIsActive(testSql(), session);
      await deleteTestOAuthClients(doomed);
      await expect(clientSessionIsActive(testSql(), session)).resolves.toBe(false);
      expect(before).toBe(true);
    });

    it('answers false for an id that is not a UUID, without asking the database', async () => {
      const session = await startClientSession(user, client);
      const sql = poolThatCannotAnswer();
      try {
        await expect(
          Promise.all([
            clientSessionIsActive(sql, {
              userId: user.userId,
              sessionId: session,
              clientId: 'sample-client',
            }),
            clientSessionIsActive(sql, { userId: user.userId, sessionId: 'not-a-session', clientId: client }),
            clientSessionIsActive(sql, { userId: 'user-1', sessionId: session, clientId: client }),
          ]),
        ).resolves.toStrictEqual([false, false, false]);
      } finally {
        await sql.end({ timeout: 0 });
      }
    });
  });

  it('matches nothing for a null argument, in the functions themselves', async () => {
    const signIn = await startSignInSession(user);
    const grant = await startClientSession(user, client);
    const [row] = await testSql()<
      { a: boolean; b: boolean; c: boolean; d: boolean; e: boolean; f: boolean }[]
    >`
      select nett.sign_in_session_is_active(${signIn}::uuid, null) as a,
             nett.sign_in_session_is_active(null, ${user.userId}::uuid) as b,
             nett.client_session_is_active(${grant}::uuid, ${user.userId}::uuid, null) as c,
             nett.client_session_is_active(${signIn}::uuid, ${user.userId}::uuid, null) as d,
             nett.client_session_is_active(${grant}::uuid, null, ${client}::uuid) as e,
             nett.client_session_is_active(null, ${user.userId}::uuid, ${client}::uuid) as f`;
    expect(row).toStrictEqual({ a: false, b: false, c: false, d: false, e: false, f: false });
  });

  /** Each check, with how its kind of session starts and how it is asked about one. */
  interface Kind {
    what: string;
    /** The function's name, as the query the pool sends names it. */
    fn: string;
    start: () => Promise<string>;
    ask: (sql: Sql, sessionId: string, opts: SessionCheckOptions) => Promise<boolean>;
  }

  const KINDS: readonly Kind[] = [
    {
      what: 'the sign-in check',
      fn: 'sign_in_session_is_active',
      start: async () => startSignInSession(user),
      ask: async (sql, sessionId, opts) =>
        signInSessionIsActive(sql, { userId: user.userId, sessionId }, opts),
    },
    {
      what: 'the client check',
      fn: 'client_session_is_active',
      start: async () => startClientSession(user, client),
      ask: async (sql, sessionId, opts) =>
        clientSessionIsActive(sql, { userId: user.userId, sessionId, clientId: client }, opts),
    },
  ];

  // The web app and the app API give up on a check that cannot get a connection in time, and so does
  // MCP. Withdrawn by its signal, the queued check is never sent: it does not take a connection later
  // from the requests still waiting.
  it.each(KINDS)(
    'never sends $what once withdrawn by its signal while it waited for a connection',
    async ({ fn, start, ask }) => {
      const sessionId = await start();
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
        const checked = settledAs(ask(pool, sessionId, { signal: given.signal }));
        given.abort();
        const early = await Promise.race([checked, sleep(500, 'still queued')]);
        release.open?.();
        await holding;
        await checked;
        await pool`select 1`;
        expect({ early, asked: sent.filter((query) => query.includes(fn)).length }).toStrictEqual({
          early: 'withdrawn',
          asked: 0,
        });
      } finally {
        await pool.end({ timeout: 5 });
      }
    },
  );

  it('may be executed by the server roles only, never by anon or a signed-in user', async () => {
    const rows = await testSql()<{ role: string; signIn: boolean; client: boolean }[]>`
      select r as role,
             has_function_privilege(r, 'nett.sign_in_session_is_active(uuid, uuid)', 'execute') as "signIn",
             has_function_privilege(r, 'nett.client_session_is_active(uuid, uuid, uuid)', 'execute') as client
      from unnest(array['nett_app', 'service_role', 'anon', 'authenticated']) as r order by r`;
    expect(rows.map((r) => [r.role, r.signIn, r.client])).toStrictEqual([
      ['anon', false, false],
      ['authenticated', false, false],
      ['nett_app', true, true],
      ['service_role', true, true],
    ]);
  });

  it('refuses a call as anon or as a signed-in user (42501)', async () => {
    const signIn = await startSignInSession(user);
    const grant = await startClientSession(user, client);
    const calls: readonly [string, string[]][] = [
      ['select nett.sign_in_session_is_active($1::uuid, $2::uuid)', [signIn, user.userId]],
      ['select nett.client_session_is_active($1::uuid, $2::uuid, $3::uuid)', [grant, user.userId, client]],
    ];
    const outcomes = await Promise.all(
      calls.flatMap(([query, params]) => [
        outcomeAs('anon', query, params),
        outcomeAs('authenticated', query, params),
      ]),
    );
    expect(outcomes).toStrictEqual(['42501', '42501', '42501', '42501']);
  });

  // Kept so a rollback of the code still works; a later release drops it once nothing calls it.
  it('keeps the unbound nett.session_is_active, server roles only, until a later release drops it', async () => {
    const live = await startSignInSession(user);
    const [row] = await testSql()<{ active: boolean; anon: boolean; authed: boolean }[]>`
      select nett.session_is_active(${live}::uuid) as active,
             has_function_privilege('anon', 'nett.session_is_active(uuid)', 'execute') as anon,
             has_function_privilege('authenticated', 'nett.session_is_active(uuid)', 'execute') as authed`;
    expect(row).toStrictEqual({ active: true, anon: false, authed: false });
  });
});
