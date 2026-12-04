/**
 * Review-29: PR #50 (807e61b), the app API's session-liveness check (D-090).
 *
 * - Every route: a token whose session has ended is 401 on every route in ROUTES (reads, writes,
 *   the switched-off refile, the file uploads), and nothing is counted or audited.
 * - A database error that is the server's own (not a refused connection) is still 503 with
 *   Retry-After, never a 401.
 * - A saturated pool: the session check waits for a connection with no deadline (createDb sets no
 *   queue timeout, checkSession passes no signal), so the request hangs instead of answering 503
 *   (fails on 807e61b; the web bounds the same query, READ_ACQUIRE_TIMEOUT_MS).
 * - D-090's open gap: a token naming another person's live session is served (fails on 807e61b;
 *   needs nett.session_is_active to bind the session to the token's `sub`).
 */
// oxlint-disable-next-line import/no-nodejs-modules -- tests run in Node; a real wait, not a faked clock
import { setTimeout as sleep } from 'node:timers/promises';
import { afterAll, describe, expect, it } from 'vitest';
import { createDb } from '@nett/server/db.ts';
import { AUTH_MESSAGES } from '../../src/auth.ts';
import { ROUTES } from '../../src/endpoints.ts';
import { UNAVAILABLE_MESSAGE } from '../../src/errors.ts';
import { createAppApiHandler } from '../../src/handler.ts';
import {
  TEST_DATABASE_URL,
  createTestUser,
  deleteTestUsers,
  testSql,
} from '../../../server/test/db/helpers.ts';
import type { TestUser } from '../../../server/test/db/helpers.ts';
import { jwtKit } from '../unit/jwt-kit.ts';
import { appApi, buildRequest, endSessions, readReply, startSession } from './kit.ts';
import type { Reply } from './kit.ts';

/** How long a saturated pool may keep the session check waiting before it must answer 503. */
const SATURATED_POOL_DEADLINE_MS = 10_000;

const ENDED = {
  status: 401,
  challenge: 'Bearer',
  body: { error: { code: 'unauthorized', message: AUTH_MESSAGES.invalid } },
};

function refusal(reply: Reply): unknown {
  return { status: reply.status, challenge: reply.headers.get('www-authenticate'), body: reply.body };
}

/** A concrete path for a route pattern: every `:id` a fresh UUID, a push `:token` hex. */
type Route = (typeof ROUTES)[number];

function concretePath(route: Route): string {
  const parts = route.segments.map((part) => {
    if (part === ':id') return crypto.randomUUID();
    if (part.startsWith(':')) return 'ab'.repeat(32);
    return part;
  });
  return `/${parts.join('/')}`;
}

/** A body for routes that take one (the session check refuses before it is read). */
function bodyFor(route: Route): Record<string, never> | undefined {
  return route.body === 'none' ? undefined : {};
}

/** 'still waiting' after `ms`, or 'stopped' once `signal` aborts; never rejects. */
async function stillWaitingAfter(ms: number, signal: AbortSignal): Promise<string> {
  try {
    return await sleep(ms, 'still waiting', { signal });
  } catch {
    return 'stopped';
  }
}

/** What a person's account shows of activity: audit rows and rate-limit counts. */
async function traces(user: TestUser): Promise<{ audited: number; counted: number }> {
  const [row] = await testSql()<{ audited: number; counted: number }[]>`
    select
      (select count(*)::int from nett.audit_log where owner_id = ${user.userId}) as audited,
      (select count(*)::int from nett.app_rate where owner_id = ${user.userId}) as counted`;
  return row ?? { audited: -1, counted: -1 };
}

describe('review-29: session liveness on PR #50', () => {
  const users: TestUser[] = [];

  async function person(label: string): Promise<TestUser> {
    const user = await createTestUser(label);
    users.push(user);
    return user;
  }

  afterAll(async () => {
    await deleteTestUsers(...users);
  });

  it('refuses an ended session with 401 on every route, before anything is counted or audited', async () => {
    const api = await appApi();
    const user = await person('rv29-every-route');
    const { token } = await api.signIn(user);
    await endSessions(user);
    const answers: Record<string, unknown> = {};
    for (const route of ROUTES) {
      const request = buildRequest(token, route.method, concretePath(route), { body: bodyFor(route) });
      // oxlint-disable-next-line no-await-in-loop -- one request at a time, as one app would send them
      const reply = await readReply(await api.handler(request));
      answers[`${route.method} ${route.pattern}`] = refusal(reply);
    }
    const expected = Object.fromEntries(ROUTES.map((route) => [`${route.method} ${route.pattern}`, ENDED]));
    expect({ answers, traces: await traces(user) }).toStrictEqual({
      answers: expected,
      traces: { audited: 0, counted: 0 },
    });
  });

  it('answers 503 with Retry-After, never 401, when the database refuses the session check with an error of its own', async () => {
    const jwt = await jwtKit();
    const missing = new URL(TEST_DATABASE_URL);
    missing.pathname = `/rv29_missing_${crypto.randomUUID().replaceAll('-', '')}`;
    const sql = createDb(missing.toString(), { max: 1 });
    const reported: unknown[] = [];
    try {
      const handler = createAppApiHandler({
        sql,
        auth: jwt.auth,
        onError: (error) => {
          reported.push(error);
        },
      });
      const token = await jwt.token(crypto.randomUUID(), { session_id: crypto.randomUUID() });
      const reply = await readReply(await handler(buildRequest(token, 'GET', '/v1/me')));
      expect({
        status: reply.status,
        retryAfter: reply.headers.get('retry-after'),
        challenge: reply.headers.get('www-authenticate'),
        body: reply.body,
        reported: reported.length,
      }).toStrictEqual({
        status: 503,
        retryAfter: '5',
        challenge: null,
        body: { error: { code: 'unavailable', message: UNAVAILABLE_MESSAGE } },
        reported: 1,
      });
    } finally {
      await sql.end({ timeout: 0 });
    }
  });

  it(`answers 503 within ${SATURATED_POOL_DEADLINE_MS / 1000} s when every pool connection is busy, instead of waiting for one`, async () => {
    const jwt = await jwtKit();
    const user = await person('rv29-saturated');
    const sessionId = await startSession(user);
    const token = await jwt.token(user.userId, { email: user.email, session_id: sessionId });
    // The Edge function's pool has two connections; here one, held by another request's work.
    const sql = createDb(TEST_DATABASE_URL, { max: 1 });
    const busy = await sql.reserve();
    const handler = createAppApiHandler({ sql, auth: jwt.auth });
    const pending = handler(buildRequest(token, 'GET', '/v1/me'));
    const stopWaiting = new AbortController();
    try {
      const waited = stillWaitingAfter(SATURATED_POOL_DEADLINE_MS, stopWaiting.signal);
      const first = await Promise.race([pending.then((res) => res.status), waited]);
      expect(first).toBe(503);
    } finally {
      stopWaiting.abort();
      busy.release();
      await pending;
      await sql.end({ timeout: 0 });
    }
  });

  it("refuses a token naming another person's live session (D-090: the session must be the token's own)", async () => {
    const api = await appApi();
    const holder = await person('rv29-holder');
    const other = await person('rv29-other');
    const holderSession = await startSession(holder);
    const token = await api.jwt.token(other.userId, { email: other.email, session_id: holderSession });
    const reply = await readReply(await api.handler(buildRequest(token, 'GET', '/v1/me')));
    expect(refusal(reply)).toStrictEqual(ENDED);
  });
});
