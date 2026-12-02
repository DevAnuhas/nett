/** Resolves the signed-in user for server code. The JWT is verified (getClaims checks the JWKS signature). */
import 'server-only';
import { redirect } from 'next/navigation';
import type { Actor } from '@nett/server';
import { createSupabaseServer } from '@/lib/supabase/server';

export interface SessionUser {
  userId: string;
  email: string | null;
  sessionId: string | null;
}

export async function getSessionUser(): Promise<SessionUser | null> {
  const supabase = await createSupabaseServer();
  const { data, error } = await supabase.auth.getClaims();
  if (error !== null || data === null) return null;
  const { claims } = data;
  if (typeof claims.sub !== 'string') return null;
  return {
    userId: claims.sub,
    email: typeof claims.email === 'string' ? claims.email : null,
    sessionId: typeof claims.session_id === 'string' ? claims.session_id : null,
  };
}

/** For pages and actions that need a user: redirects to /sign-in otherwise. */
export async function requireUser(): Promise<SessionUser> {
  const user = await getSessionUser();
  if (user === null) redirect('/sign-in');
  return user;
}

export function webActor(user: SessionUser): Actor {
  return { type: 'web', userId: user.userId, id: user.sessionId ?? undefined };
}
