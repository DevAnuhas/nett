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

/** `isActive` asks the database about one session id (`sessionIsActive` in production). */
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

/** The session check the handler runs: `sessionLiveness` asking the database. */
export async function checkSession(sql: Sql, actor: Readonly<Actor>): Promise<SessionLiveness> {
  return sessionLiveness(actor, async (id) => sessionIsActive(sql, id));
}
