/**
 * The app API's session check (D-090) beyond session.test.ts: an ended session is refused on every
 * route a token reaches (all but the public demo session) before anything is counted or audited; a database error of the server's own, or a pool with
 * every connection busy, is a 503 with Retry-After within the deadline, never a 401. A token naming
 * another person's live session is not covered here: that waits for nett.session_is_active to bind
 * the session to `sub` (D-090 "Not done").
 */
// oxlint-disable-next-line import/no-nodejs-modules -- tests run in Node; a real wait, not a faked clock
import { setTimeout as sleep } from 'node:timers/promises';
import { afterAll, describe, expect, it } from 'vitest';
import { createDb } from '@nett/server/db.ts';
import { ROUTES } from '../../src/endpoints.ts';
import { UNAVAILABLE_MESSAGE } from '../../src/errors.ts';
import { createAppApiHandler } from '../../src/handler.ts';
import { SESSION_CHECK_TIMEOUT_MS } from '../../src/session.ts';
import { TEST_DATABASE_URL, createTestUser, deleteTestUsers } from '../../../server/test/db/helpers.ts';
import type { TestUser } from '../../../server/test/db/helpers.ts';
import { jwtKit } from '../unit/jwt-kit.ts';
import {
  ENDED_SESSION,
  accountTraces,
  appApi,
  buildRequest,
  endSessions,
  readReply,
  sessionRefusal,
  startSession,
} from './kit.ts';

/** How long a saturated pool may keep the session check waiting: its deadline, and some slack. */
const SATURATED_POOL_DEADLINE_MS = SESSION_CHECK_TIMEOUT_MS + 2000;

type Route = (typeof ROUTES)[number];

function keyOf(route: Route): string {
  return `${route.method} ${route.pattern}`;
}

/** Every route a token reaches. The public one (POST /v1/demo/session, API.md B-013) checks none. */
const SIGNED_IN_ROUTES = ROUTES.filter((route) => route.kind !== 'public');

/** A concrete path for a route pattern: every `:id` a fresh UUID, a push `:token` hex. */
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

describe('session liveness on every route', () => {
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
    for (const route of SIGNED_IN_ROUTES) {
      const request = buildRequest(token, route.method, concretePath(route), { body: bodyFor(route) });
      // oxlint-disable-next-line no-await-in-loop -- one request at a time, as one app would send them
      const reply = await readReply(await api.handler(request));
      answers[keyOf(route)] = sessionRefusal(reply);
    }
    const expected = Object.fromEntries(SIGNED_IN_ROUTES.map((route) => [keyOf(route), ENDED_SESSION]));
    // The public route never reads the token: the ended one gets its answer (no demo here: 409).
    const open = await readReply(await api.handler(buildRequest(token, 'POST', '/v1/demo/session')));
    expect({
      answers,
      publicRoutes: ROUTES.filter((route) => route.kind === 'public').map((route) => keyOf(route)),
      publicStatus: open.status,
      traces: await accountTraces(user),
    }).toStrictEqual({
      answers: expected,
      publicRoutes: ['POST /v1/demo/session'],
      publicStatus: 409,
      traces: { digestHour: 20, audited: 0, counted: 0 },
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
});
