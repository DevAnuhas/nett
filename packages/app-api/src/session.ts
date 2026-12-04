/**
 * Whether a verified token's Supabase Auth session is still live (D-090; independent review 27,
 * L3). An access token outlives its session by up to an hour: after Sign out everywhere, a session
 * reaching its `not_after`, or the account being deleted, its signature still verifies. So the
 * handler asks `nett.session_is_active` (packages/server/src/system.ts) on every request, uncached,
 * as the web's sessionCheck does (docs/ARCHITECTURE.md §8.1).
 *
 * Fail closed, never destructively, as the web: a token naming no session, or a session that has
 * ended, is signed out (401, and the app's refresh then fails and signs out cleanly). When the
 * database cannot answer, the result is unknown: the handler answers 503 with Retry-After, never a
 * 401, so an outage never signs the app out (as a key-set outage, D-059).
 */
import type { Actor, Sql } from '@nett/server/db.ts';
import { sessionIsActive } from '@nett/server/system.ts';

export type SessionLiveness =
  /** The session exists and has not reached its end. */
  | { kind: 'active' }
  /** The token names no session, or its session has ended. */
  | { kind: 'signed-out' }
  /** The database could not answer: sign nobody in, and end nothing. */
  | { kind: 'unknown'; cause: unknown };

/**
 * How long the session check may wait, for a pool connection and the query together, before the
 * answer is unknown (503, review-29 M1). The Edge pool has two connections: when both are busy, the
 * app gets a 503 to retry instead of a request held until the runtime kills it. The web bounds the
 * same query (READ_ACQUIRE_TIMEOUT_MS).
 */
export const SESSION_CHECK_TIMEOUT_MS = 8000;

/**
 * `isActive` asks the database about one session id (`sessionIsActive` in production).
 *
 * COUPLING (review-29 L2): the session id is `actor.id`, which `actorFromClaims` (auth.ts) sets to
 * the token's `session_id` claim. If `actor.id` is ever repointed (say, to something else for the
 * audit log), every iPhone token gets 401 and everyone is signed out. Two guards fail first:
 * auth.test.ts ("accepts a signed-in user session and builds the app actor") pins `id` to
 * `session_id`, and every live-session test in test/db/session.test.ts expects 200. A dedicated
 * `sessionId` field from `authenticateApp` is the cleaner shape; it waits for H1, which owns
 * auth.ts until it merges.
 */
export async function sessionLiveness(
  actor: Readonly<Actor>,
  isActive: (sessionId: string) => Promise<boolean>,
): Promise<SessionLiveness> {
  if (actor.id === undefined || actor.id === '') return { kind: 'signed-out' };
  try {
    return (await isActive(actor.id)) ? { kind: 'active' } : { kind: 'signed-out' };
  } catch (error) {
    return { kind: 'unknown', cause: error };
  }
}

/** The session check the handler runs: `sessionLiveness` asking the database, within the deadline. */
export async function checkSession(sql: Sql, actor: Readonly<Actor>): Promise<SessionLiveness> {
  return sessionLiveness(actor, async (id) =>
    sessionIsActive(sql, id, { signal: AbortSignal.timeout(SESSION_CHECK_TIMEOUT_MS) }),
  );
}
