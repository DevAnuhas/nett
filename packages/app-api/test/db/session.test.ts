/**
 * The app API refuses a token whose Supabase Auth session has ended (D-090; independent review 27,
 * L3): Sign out everywhere, a session past its `not_after`, a deleted account. In every case the
 * token itself is still validly signed and unexpired, so only the session check can refuse it.
 * auth.sessions comes from packages/server/test/db/fixtures/gotrue-sessions.sql.
 */
import { afterAll, describe, expect, it } from 'vitest';
import { AUTH_MESSAGES } from '../../src/auth.ts';
import { createTestUser, deleteTestUsers, testSql } from '../../../server/test/db/helpers.ts';
import type { TestUser } from '../../../server/test/db/helpers.ts';
import { appApi, buildRequest, endSessions, readReply } from './kit.ts';
import type { Api, Reply } from './kit.ts';

const HOUR_MS = 3_600_000;

/** What a refusal for an ended session looks like: the same 401 as any token that no longer works. */
function refusal(reply: Reply): unknown {
  return { status: reply.status, challenge: reply.headers.get('www-authenticate'), body: reply.body };
}

const ENDED = {
  status: 401,
  challenge: 'Bearer',
  body: { error: { code: 'unauthorized', message: AUTH_MESSAGES.invalid } },
};

/** Sends a request to `/v1/me` with this exact token, not the one `call` keeps for the user. */
async function send(api: Api, token: string, method = 'GET', body?: unknown): Promise<Reply> {
  return readReply(await api.handler(buildRequest(token, method, '/v1/me', { body })));
}

describe('session liveness (D-090)', () => {
  const users: TestUser[] = [];

  async function person(label: string): Promise<TestUser> {
    const user = await createTestUser(label);
    users.push(user);
    return user;
  }

  afterAll(async () => {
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
    const { token } = await api.signIn(user, { notAfter: new Date(Date.now() + HOUR_MS) });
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
    const { token } = await api.signIn(user, { notAfter: new Date(Date.now() - 1000) });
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
    const traces = async () => {
      const [row] = await testSql()<{ digestHour: number; audited: number; counted: number }[]>`
        select
          (select digest_hour from nett.profiles where owner_id = ${user.userId})::int as "digestHour",
          (select count(*)::int from nett.audit_log where owner_id = ${user.userId}) as audited,
          (select count(*)::int from nett.app_rate where owner_id = ${user.userId}) as counted`;
      return row;
    };
    const before = await traces();
    const reply = await send(api, ended.token, 'PATCH', { digestHour: 7 });
    expect({ before, refusal: refusal(reply), after: await traces() }).toStrictEqual({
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
});
