/**
 * Whether a verified token's Supabase Auth session is still live (D-090). An
 * access token outlives its session by up to an hour: after Sign out everywhere, a session
 * reaching its `not_after`, or the account being deleted, its signature still verifies. So the
 * handler asks `nett.sign_in_session_is_active` (packages/server/src/system.ts) on every request,
 * uncached, as the web's sessionCheck does (docs/ARCHITECTURE.md §8.1): about the token's session
 * and its own user, so a session that isn't theirs, or is an OAuth client's, is signed out (D-118).
 *
 * Fail closed, never destructively, as the web: a token naming no session, or a session that has
 * ended, is signed out (401, and the app's refresh then fails and signs out cleanly). When the
 * database cannot answer, the result is unknown: the handler answers 503 with Retry-After, never a
 * 401, so an outage never signs the app out (as a key-set outage, D-059).
 */
import { withinDeadline } from '@nett/server/db.ts';
import type { Sql } from '@nett/server/db.ts';
import { SESSION_CHECK_TIMEOUT_MS, signInSessionIsActive } from '@nett/server/system.ts';

export type SessionLiveness =
  /** The session exists and has not reached its end. */
  | { kind: 'active' }
  /** The token names no session, or its session has ended or is not the token's user's sign-in. */
  | { kind: 'signed-out' }
  /** The database could not answer: sign nobody in, and end nothing. */
  | { kind: 'unknown'; cause: unknown };

/**
 * `sessionId` is `authenticateApp`'s own field (the token's `session_id`, through signInClaims), not
 * the audit actor's id, so the audit log can change without touching who is signed in.
 * `isActive` asks the database about it (`signInSessionIsActive` in production).
 */
export async function sessionLiveness(
  sessionId: string | undefined,
  isActive: (sessionId: string) => Promise<boolean>,
): Promise<SessionLiveness> {
  if (sessionId === undefined || sessionId === '') return { kind: 'signed-out' };
  try {
    return (await isActive(sessionId)) ? { kind: 'active' } : { kind: 'signed-out' };
  } catch (error) {
    return { kind: 'unknown', cause: error };
  }
}

/**
 * The session check the handler runs: `sessionLiveness` asking the database about the token's
 * session bound to the token's user (`userId`, the verified `sub`), within the deadline
 * (SESSION_CHECK_TIMEOUT_MS in packages/server/src/system.ts unless `timeoutMs` says otherwise).
 * The deadline races the query (withinDeadline), so it answers even when the database goes silent
 * with the query on the wire, where postgres.js doesn't act on the abort signal.
 */
export async function checkSession(
  sql: Sql,
  token: { userId: string; sessionId: string | undefined },
  opts: { timeoutMs?: number } = {},
): Promise<SessionLiveness> {
  const deadline = opts.timeoutMs ?? SESSION_CHECK_TIMEOUT_MS;
  return sessionLiveness(token.sessionId, async (sessionId) =>
    withinDeadline(
      async (signal) => signInSessionIsActive(sql, { userId: token.userId, sessionId }, { signal }),
      deadline,
    ),
  );
}
