/**
 * The app API refuses a token whose Supabase Auth session has ended (D-090): Sign out
 * everywhere, a session past its `not_after`, a deleted account. In every case the
 * token itself is still validly signed and unexpired, so only the session check can refuse it.
 * The session must also be the token user's own sign-in (D-118): another person's live session,
 * or an OAuth client's, is refused the same way.
 * auth.sessions comes from packages/server/test/db/fixtures/gotrue-sessions.sql. Its tests on
 * every route, a database error and a saturated pool are in session-every-route.test.ts.
 */
import { afterAll, describe, expect, it } from 'vitest';
import {
  createTestOAuthClient,
  deleteTestOAuthClients,
  startClientSession,
} from '../../../server/test/db/auth-sessions.ts';
import { createTestUser, deleteTestUsers, testSql } from '../../../server/test/db/helpers.ts';
import type { TestUser } from '../../../server/test/db/helpers.ts';
import {
  ENDED_SESSION as ENDED,
  accountTraces as traces,
  appApi,
  buildRequest,
  endSessions,
  readReply,
  sessionRefusal as refusal,
} from './kit.ts';
import type { Api, Reply } from './kit.ts';

const HOUR_MS = 3_600_000;

/** Sends a request to `/v1/me` with this exact token, not the one `call` keeps for the user. */
async function send(api: Api, token: string, method = 'GET', body?: unknown): Promise<Reply> {
  return readReply(await api.handler(buildRequest(token, method, '/v1/me', { body })));
}

/** The database's clock: `not_after` is compared with its `now()`, never with this host's. */
async function dbNow(): Promise<Date> {
  const [row] = await testSql()<{ now: Date }[]>`select now() as now`;
  return row?.now ?? new Date(Number.NaN);
}

/** `ms` from the database's clock (negative: in its past). */
async function fromDbNow(ms: number): Promise<Date> {
  const now = await dbNow();
  return new Date(now.getTime() + ms);
}

describe('session liveness (D-090)', () => {
  const users: TestUser[] = [];
  const clients: string[] = [];

  async function person(label: string): Promise<TestUser> {
    const user = await createTestUser(label);
    users.push(user);
    return user;
  }

  afterAll(async () => {
    await deleteTestOAuthClients(...clients);
    await deleteTestUsers(...users);
  });

  it('serves a token whose session is live', async () => {
    const api = await appApi();
    const user = await person('app-live');
    const reply = await api.call(user, 'GET', '/v1/me');
    expect(reply.status).toBe(200);
  });

  it('serves a session whose not_after is still ahead', async () => {
    const api = await appApi();
    const user = await person('app-live-boxed');
    const { token } = await api.signIn(user, { notAfter: await fromDbNow(HOUR_MS) });
    const reply = await send(api, token);
    expect(reply.status).toBe(200);
  });

  it('refuses the same token with 401 once the person signs out everywhere', async () => {
    const api = await appApi();
    const user = await person('app-signed-out');
    const before = await api.call(user, 'GET', '/v1/me');
    await endSessions(user);
    const after = await api.call(user, 'GET', '/v1/me');
    expect([before.status, refusal(after)]).toStrictEqual([200, ENDED]);
  });

  it('refuses a session past its not_after with 401', async () => {
    const api = await appApi();
    const user = await person('app-timed-out');
    const { token } = await api.signIn(user, { notAfter: await fromDbNow(-1000) });
    expect(refusal(await send(api, token))).toStrictEqual(ENDED);
  });

  it('refuses a token whose session never existed with 401', async () => {
    const api = await appApi();
    const user = await person('app-no-session');
    const token = await api.jwt.token(user.userId, { email: user.email, session_id: crypto.randomUUID() });
    expect(refusal(await send(api, token))).toStrictEqual(ENDED);
  });

  it('ends only the session that ended: another of the same person keeps working', async () => {
    const api = await appApi();
    const user = await person('app-two-sessions');
    const phone = await api.signIn(user);
    const ipad = await api.signIn(user);
    await testSql()`delete from auth.sessions where id = ${phone.sessionId}`;
    const replies = [await send(api, phone.token), await send(api, ipad.token)];
    expect(replies.map((reply) => reply.status)).toStrictEqual([401, 200]);
  });

  it('refuses a write from an ended session before anything runs: nothing changed, audited or counted', async () => {
    const api = await appApi();
    const user = await person('app-ended-write');
    const ended = await api.signIn(user);
    await endSessions(user);
    const before = await traces(user);
    const reply = await send(api, ended.token, 'PATCH', { digestHour: 7 });
    expect({ before, refusal: refusal(reply), after: await traces(user) }).toStrictEqual({
      before: { digestHour: 20, audited: 0, counted: 0 },
      refusal: ENDED,
      after: { digestHour: 20, audited: 0, counted: 0 },
    });
  });

  it('refuses every token of a deleted account with 401 (its sessions go with it)', async () => {
    const api = await appApi();
    const user = await createTestUser('app-deleted');
    const { token } = await api.signIn(user);
    const before = await send(api, token);
    await deleteTestUsers(user);
    const after = await send(api, token);
    expect([before.status, refusal(after)]).toStrictEqual([200, ENDED]);
  });

  it('refuses a token naming another person’s live session with 401, and serves its owner (D-118)', async () => {
    const api = await appApi();
    const owner = await person('app-session-owner');
    const intruder = await person('app-session-intruder');
    const theirs = await api.signIn(owner);
    const borrowed = await api.jwt.token(intruder.userId, {
      email: intruder.email,
      session_id: theirs.sessionId,
    });
    const [refused, served] = [await send(api, borrowed), await send(api, theirs.token)];
    expect([refusal(refused), served.status]).toStrictEqual([ENDED, 200]);
  });

  it('refuses a token naming an OAuth client’s live session as a sign-in with 401 (D-111’s second layer)', async () => {
    const api = await appApi();
    const user = await person('app-session-client');
    const clientId = await createTestOAuthClient('App session test client');
    clients.push(clientId);
    const grantSession = await startClientSession(user, clientId);
    // Auth never refreshes a client's session into a token without client_id: this is the token a
    // bug that dropped it would mint. signInClaims can't see it; the session check refuses it.
    const token = await api.jwt.token(user.userId, { email: user.email, session_id: grantSession });
    expect(refusal(await send(api, token))).toStrictEqual(ENDED);
  });
});
