/**
 * Resolves the signed-in user for server code. The JWT is verified (getClaims checks the JWKS
 * signature), and its session must still exist (nett.session_is_active, D-046 hardened): an access
 * token outlives its session by up to an hour, so a token from an ended session (an email link's,
 * after the tap; any, after Sign out) would otherwise keep working.
 */
import 'server-only';
import { redirect } from 'next/navigation';
import type { Actor } from '@nett/server';
import { sessionIsActive } from '@nett/server/system.ts';
import { createSupabaseServer } from '@/lib/supabase/server';
import { getSql, keepAlive } from './db.ts';

export interface SessionUser {
  userId: string;
  email: string | null;
  sessionId: string | null;
}

/**
 * The user these verified claims name, only while their session exists. Signed out (null) when
 * the token names no session, the session has ended, or the check cannot be made (fail closed).
 */
export async function activeSessionUser(
  claims: Record<string, unknown>,
  isActive: (sessionId: string) => Promise<boolean>,
): Promise<SessionUser | null> {
  const { sub, email, session_id: sessionId } = claims;
  if (typeof sub !== 'string' || typeof sessionId !== 'string' || sessionId === '') return null;
  try {
    if (!(await isActive(sessionId))) return null;
  } catch {
    return null;
  }
  return { userId: sub, email: typeof email === 'string' ? email : null, sessionId };
}

async function sessionStillActive(sessionId: string): Promise<boolean> {
  return keepAlive(sessionIsActive(getSql(), sessionId));
}

export async function getSessionUser(): Promise<SessionUser | null> {
  const supabase = await createSupabaseServer();
  const { data, error } = await supabase.auth.getClaims();
  if (error !== null || data === null) return null;
  return activeSessionUser(data.claims, sessionStillActive);
}

/**
 * For pages and actions that need a user. Without one, the browser goes through
 * /auth/session-ended, which clears a dead session's cookies: the proxy reads only the token's
 * signature, so it would otherwise keep sending the "signed-in" browser away from /sign-in.
 */
export async function requireUser(): Promise<SessionUser> {
  const user = await getSessionUser();
  if (user === null) redirect('/auth/session-ended');
  return user;
}

export function webActor(user: SessionUser): Actor {
  return { type: 'web', userId: user.userId, id: user.sessionId ?? undefined };
}
