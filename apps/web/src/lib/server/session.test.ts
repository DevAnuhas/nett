/**
 * The signed-in user comes from a verified access token whose session still exists (D-046,
 * hardened): a token outlives its session by up to an hour, so its signature alone is not enough.
 * The database is asked about the token's session and the token's own user (D-118): the binding
 * itself (another user's session, an OAuth client's) is decided by nett.sign_in_session_is_active,
 * tested on the database (packages/server/test/db/platform/session-checks.test.ts).
 *
 * Fail closed, but never destructively: when the check cannot be made (the database or Auth did not
 * answer) nobody is signed in, and nothing may end the session either, because /auth/session-ended
 * signs out what it is told is dead. Ending a live session on an outage (or on a web deploy that
 * beat its migration) would sign everyone out for good.
 */
import { describe, expect, it } from 'vitest';
import { AuthApiError, AuthInvalidJwtError, AuthRetryableFetchError } from '@supabase/supabase-js';
import { connection } from 'next/server';
import {
  checkSessionAtRequest,
  requestSessionSteps,
  sessionCheck,
  sessionEndedStep,
  signedInUser,
} from './session.ts';
import type { SessionCheck } from './session.ts';
import type { SignInSession } from '@nett/server/system.ts';
import {
  oauthClientClaims,
  personClaims,
  SIGN_IN_EMAIL,
  SIGN_IN_SESSION_ID,
  SIGN_IN_USER_ID,
} from '../../../../../packages/server/test/support/sign-in-tokens.ts';

/** A person's sign-in as Auth mints it (what the token must be is pinned in session-oauth.test.ts). */
const CLAIMS = personClaims();
const USER = { userId: SIGN_IN_USER_ID, email: SIGN_IN_EMAIL, sessionId: SIGN_IN_SESSION_ID };
/** What the database is asked about a person's own sign-in: its session, bound to its user. */
const OWN_SESSION: SignInSession = { userId: SIGN_IN_USER_ID, sessionId: SIGN_IN_SESSION_ID };

function checker(answer: boolean | Error) {
  const asked: SignInSession[] = [];
  return {
    asked,
    isActive: async (session: SignInSession): Promise<boolean> => {
      asked.push(session);
      if (answer instanceof Error) throw answer;
      return answer;
    },
  };
}

const verified = (claims: Record<string, unknown>) => ({ data: { claims }, error: null });
const refused = (error: unknown) => ({ data: null, error });

describe('sessionCheck', () => {
  it('gives the user while their session exists, asking about that session bound to its user', async () => {
    const live = checker(true);
    await expect(sessionCheck(verified(CLAIMS), live.isActive)).resolves.toStrictEqual({
      kind: 'active',
      user: USER,
    });
    expect(live.asked).toStrictEqual([OWN_SESSION]);
  });

  it('binds the session to the token’s user as signInClaims reads it (lowercased)', async () => {
    const live = checker(true);
    await sessionCheck(verified(personClaims({ sub: SIGN_IN_USER_ID.toUpperCase() })), live.isActive);
    expect(live.asked).toStrictEqual([OWN_SESSION]);
  });

  it('is signed out when the database says the session is not this user’s sign-in (D-118)', async () => {
    // Another person's session, or an OAuth client's: the database answers false for both.
    const notTheirs = checker(false);
    await expect(sessionCheck(verified(CLAIMS), notTheirs.isActive)).resolves.toStrictEqual({
      kind: 'signed-out',
    });
    expect(notTheirs.asked).toStrictEqual([OWN_SESSION]);
  });

  it('is signed out for a token whose session was ended (a link tapped, Sign out)', async () => {
    await expect(sessionCheck(verified(CLAIMS), checker(false).isActive)).resolves.toStrictEqual({
      kind: 'signed-out',
    });
  });

  it('is unknown, not signed out, when the database cannot say', async () => {
    const broken = checker(new Error('function nett.sign_in_session_is_active(uuid, uuid) does not exist'));
    await expect(sessionCheck(verified(CLAIMS), broken.isActive)).resolves.toStrictEqual({ kind: 'unknown' });
  });

  it.each<[string, unknown]>([
    ['could not be reached', new AuthRetryableFetchError('fetch failed', 0)],
    ['failed on its side', new AuthApiError('upstream', 503, 'unexpected_failure')],
  ])('is unknown when Auth %s while verifying the token, without asking the database', async (_l, error) => {
    const never = checker(true);
    await expect(sessionCheck(refused(error), never.isActive)).resolves.toStrictEqual({ kind: 'unknown' });
    expect(never.asked).toStrictEqual([]);
  });

  it.each<[string, unknown]>([
    ['no token at all', null],
    ['a token Auth refuses', new AuthInvalidJwtError('Invalid JWT signature')],
    ['a session Auth says is gone', new AuthApiError('Session not found', 403, 'session_not_found')],
  ])('is signed out for %s, without asking the database', async (_label, error) => {
    const never = checker(true);
    await expect(sessionCheck(refused(error), never.isActive)).resolves.toStrictEqual({ kind: 'signed-out' });
    expect(never.asked).toStrictEqual([]);
  });

  it.each([
    ['no session id', personClaims({ session_id: undefined })],
    ['an empty session id', personClaims({ session_id: '' })],
    ['no user', personClaims({ sub: undefined })],
  ])('is signed out for a token with %s, without asking', async (_label, claims) => {
    const never = checker(true);
    await expect(sessionCheck(verified(claims), never.isActive)).resolves.toStrictEqual({
      kind: 'signed-out',
    });
    expect(never.asked).toStrictEqual([]);
  });

  it.each([
    ['an MCP client’s OAuth access token', oauthClientClaims()],
    ['an anonymous user’s session', personClaims({ is_anonymous: true })],
    ['the service role', personClaims({ role: 'service_role' })],
    ['another audience', personClaims({ aud: 'anon' })],
    ['a user id that is not a UUID', personClaims({ sub: 'user-1' })],
  ])('is signed out for %s, without asking the database (D-111)', async (_label, claims) => {
    const never = checker(true);
    await expect(sessionCheck(verified(claims), never.isActive)).resolves.toStrictEqual({
      kind: 'signed-out',
    });
    expect(never.asked).toStrictEqual([]);
  });

  it('reads a missing email as none', async () => {
    await expect(
      sessionCheck(verified(personClaims({ email: undefined })), checker(true).isActive),
    ).resolves.toStrictEqual({ kind: 'active', user: { ...USER, email: null } });
  });
});

describe('signedInUser (fails closed)', () => {
  it('is the user only for a live session: an unknown check signs nobody in', () => {
    const checks: SessionCheck[] = [
      { kind: 'active', user: USER },
      { kind: 'signed-out' },
      { kind: 'unknown' },
    ];
    expect(checks.map((check) => signedInUser(check))).toStrictEqual([USER, null, null]);
  });
});

describe('sessionEndedStep (/auth/session-ended)', () => {
  it('signs out only a session known to have ended: a live one, or one nobody could check, goes home', () => {
    const checks: SessionCheck[] = [
      { kind: 'active', user: USER },
      { kind: 'unknown' },
      { kind: 'signed-out' },
    ];
    expect(checks.map((check) => sessionEndedStep(check))).toStrictEqual(['home', 'home', 'sign-out']);
  });
});

/**
 * Under Cache Components every <Link> prefetches its route's App Shell: a prerender at request time
 * in which cookies() resolves. The session check must wait for a real request before it reads the
 * token or asks the database: in that prerender, auth-js reads Date.now() ("unstable value") and the
 * session query is a round trip to the pooler for a page nobody opened.
 */
/** One macrotask, so every step a check could have started has started. */
async function settle(): Promise<void> {
  // oxlint-disable-next-line promise/avoid-new -- a timer is the only way to wait one macrotask
  await new Promise<void>((resolve) => {
    setTimeout(resolve, 0);
  });
}

/** A request that arrives at once. */
async function now(): Promise<void> {
  // Resolves immediately: request time has come.
}

/** Steps that record what ran, with request time given by `requestTime`. */
function steps(requestTime: () => Promise<void>) {
  const ran: string[] = [];
  return {
    ran,
    requestTime,
    claims: async () => {
      ran.push('claims');
      return verified(CLAIMS);
    },
    isActive: async (session: SignInSession) => {
      ran.push(`isActive:${session.userId}/${session.sessionId}`);
      return true;
    },
  };
}

describe('checkSessionAtRequest', () => {
  it('reads no token and asks no database while there is no request (a prerender or a prefetch)', async () => {
    // A prerender never gets its request: request time never comes.
    const s = steps(async () => Promise.race([]));
    const checking = checkSessionAtRequest(s);
    await settle();
    expect([s.ran, checking instanceof Promise]).toStrictEqual([[], true]);
  });

  it('at request time, verifies the token, then asks whether its session is live', async () => {
    const s = steps(now);
    await expect(checkSessionAtRequest(s)).resolves.toStrictEqual({ kind: 'active', user: USER });
    expect(s.ran).toStrictEqual(['claims', `isActive:${SIGN_IN_USER_ID}/${SIGN_IN_SESSION_ID}`]);
  });

  it("waits for Next's connection() itself: never in a prefetch, never inside a cache (D-060)", () => {
    // getSessionCheck runs these steps, and swapping connection() for anything else passes every test
    // above. A no-op puts the token check and the session query back into every <Link> prefetch;
    // io() resolves inside "use cache: private", where connection() throws, so a cached caller would
    // keep answering "active" for a session that has ended.
    expect(requestSessionSteps.requestTime).toBe(connection);
  });
});
