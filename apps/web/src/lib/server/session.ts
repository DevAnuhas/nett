/**
 * Resolves the signed-in user for server code. The JWT is verified (getClaims checks the JWKS
 * signature), it must be a person's own sign-in (signInClaims, D-111: never an MCP client's OAuth
 * access token, which Auth signs with the same keys and backs with a live session), and its session
 * must still exist, be the token's user's and be a sign-in, not a client's
 * (nett.sign_in_session_is_active, D-046 hardened, bound in D-118): an access token outlives its
 * session by up to an hour, so a token from an ended session (an email link's, after the tap; any,
 * after Sign out) would otherwise keep working.
 *
 * Fail closed, never destructively: when the check cannot be made, nobody is signed in, but the
 * answer is "unknown", not "ended". /auth/session-ended signs out a session it is told has ended,
 * so reading an outage (or a web deploy ahead of its migration) as "ended" would end every live
 * session that loaded a page meanwhile, for good.
 *
 * Only ever at request time. With Cache Components and Partial Prefetching, every <Link> prefetches
 * its route's App Shell: a prerender at request time in which cookies() resolves. Without
 * connection() first, each prefetch verified the token (auth-js reads Date.now(), which Next reports
 * as an "unstable value") and ran the session query through the pool, for pages nobody opened. With
 * production's database latency that queued every real page behind prefetches (the 4 Dec rollback).
 */
import 'server-only';
import { redirect } from 'next/navigation';
import { connection } from 'next/server';
import { cache } from 'react';
import type { Actor } from '@nett/server';
import { signInClaims } from '@nett/server/platform/sign-in-claims.ts';
import { signInSessionIsActive } from '@nett/server/system.ts';
import type { SignInSession } from '@nett/server/system.ts';
import { isAuthOutage } from '@/lib/auth/auth-outage';
import { createSupabaseServer } from '@/lib/supabase/server';
import { getReadSql, keepAlive, READ_ACQUIRE_TIMEOUT_MS, withinDeadline } from './db.ts';
import { logServerError } from './log.ts';

export interface SessionUser {
  userId: string;
  email: string | null;
  sessionId: string | null;
}

export type SessionCheck =
  /** A verified token whose session still exists. */
  | { kind: 'active'; user: SessionUser }
  /**
   * No token, a token Auth refuses, one that is not a person's own sign-in (an OAuth client's, an
   * anonymous user's) or names no session, or a session that has ended, is another user's, or is
   * an OAuth client's.
   */
  | { kind: 'signed-out' }
  /** Auth or the database could not answer: sign nobody in, and end nothing. */
  | { kind: 'unknown' };

const SIGNED_OUT: SessionCheck = { kind: 'signed-out' };
const UNKNOWN: SessionCheck = { kind: 'unknown' };

/** What getClaims gave: verified claims, or why not (`error` null and no data: no token at all). */
export interface VerifiedClaims {
  data: { claims: Record<string, unknown> } | null;
  error: unknown;
}

/**
 * Whether the verified token is a person's own sign-in whose session still exists. The database is
 * asked only for such a token, and only when it names a session: about that session and the
 * token's own user, so a session that is not theirs never passes (D-118).
 */
export async function sessionCheck(
  verified: VerifiedClaims,
  isActive: (session: SignInSession) => Promise<boolean>,
): Promise<SessionCheck> {
  if (verified.error !== null && verified.error !== undefined) {
    return isAuthOutage(verified.error) ? UNKNOWN : SIGNED_OUT;
  }
  if (verified.data === null) return SIGNED_OUT;
  const signIn = signInClaims(verified.data.claims);
  if (!signIn.ok || signIn.sessionId === undefined) return SIGNED_OUT;
  const { userId, email, sessionId } = signIn;
  try {
    if (!(await isActive({ userId, sessionId }))) return SIGNED_OUT;
  } catch (error) {
    logServerError('session.check', error);
    return UNKNOWN;
  }
  return { kind: 'active', user: { userId, email, sessionId } };
}

/** The signed-in user, only for a session known to be live (fail closed). */
export function signedInUser(check: SessionCheck): SessionUser | null {
  return check.kind === 'active' ? check.user : null;
}

/**
 * What /auth/session-ended does: sign out (clear the cookies, end the session) only a session known
 * to have ended. A live one, or one nobody could check, goes home: a link to the page signs nobody
 * out, and neither does an outage.
 */
export function sessionEndedStep(check: SessionCheck): 'home' | 'sign-out' {
  return check.kind === 'signed-out' ? 'sign-out' : 'home';
}

async function sessionStillActive(session: SignInSession): Promise<boolean> {
  // A busy pool answers "unknown" (the page's error state) in seconds, not after 300 s, and the
  // withdrawn query never runs later on a connection the waiting requests need.
  return withinDeadline(
    async (signal) => keepAlive(signInSessionIsActive(getReadSql(), session, { signal })),
    READ_ACQUIRE_TIMEOUT_MS,
  );
}

/** The steps of a session check, in the order getSessionCheck keeps them (tests pass their own). */
export interface SessionCheckSteps {
  /** Resolves for a real request; never during a prerender (the build, or a link's prefetch). */
  requestTime: () => Promise<void>;
  claims: () => Promise<VerifiedClaims>;
  isActive: (session: SignInSession) => Promise<boolean>;
}

/** Waits for a real request, then verifies the token, then asks whether its session is live. */
export async function checkSessionAtRequest(steps: SessionCheckSteps): Promise<SessionCheck> {
  await steps.requestTime();
  return sessionCheck(await steps.claims(), steps.isActive);
}

async function verifiedClaims(): Promise<VerifiedClaims> {
  const supabase = await createSupabaseServer();
  return supabase.auth.getClaims();
}

/** A real check: Next's connection() is request time, so a prerender or a prefetch stops there (D-060). */
export const requestSessionSteps: SessionCheckSteps = {
  requestTime: connection,
  claims: verifiedClaims,
  isActive: sessionStillActive,
};

/**
 * Once per request: the shell (the passkey offer), the page and every section share one check, so a
 * page render asks the database once, not once per caller. (React's cache is per server request;
 * Route Handlers and Server Actions run it each time they call it.)
 */
export const getSessionCheck = cache(async (): Promise<SessionCheck> =>
  checkSessionAtRequest(requestSessionSteps),
);

export async function getSessionUser(): Promise<SessionUser | null> {
  return signedInUser(await getSessionCheck());
}

/** The session could not be checked: the screen fails ("This screen didn't load"), nothing is ended. */
export class SessionCheckUnavailableError extends Error {
  override name = 'SessionCheckUnavailableError';
}

/**
 * For pages and actions that need a user. Signed out, the browser goes through
 * /auth/session-ended, which clears a dead session's cookies: the proxy reads only the token's
 * signature, so it would otherwise keep sending the "signed-in" browser away from /sign-in. When
 * the check could not be made, this throws instead, so the page's error boundary offers Try again
 * and the session is left alone.
 */
export async function requireUser(): Promise<SessionUser> {
  const check = await getSessionCheck();
  if (check.kind === 'unknown') throw new SessionCheckUnavailableError('the session could not be checked');
  if (check.kind === 'signed-out') redirect('/auth/session-ended');
  return check.user;
}

export function webActor(user: SessionUser): Actor {
  return { type: 'web', userId: user.userId, id: user.sessionId ?? undefined };
}
