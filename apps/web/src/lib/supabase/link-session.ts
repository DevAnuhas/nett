/**
 * Supabase Auth for the email-link POSTs (lib/auth/continue-session.ts, lib/auth/confirm-session.ts).
 *
 * - /auth/continue/session: verifies a link's access token, ends the link's session, and starts a
 *   fresh one the way demo sign-in does (an Admin one-time token for the same user, verified at
 *   once here, so its cookies are set on this origin and its tokens are never in a URL).
 * - /auth/confirm/session: verifies the token hash the page posted.
 *
 * Server only: the Admin call uses the secret key.
 */
import 'server-only';
import { createServerClient } from '@supabase/ssr';
import { createClient } from '@supabase/supabase-js';
import { publicEnv, serverEnv } from '@/env';
import type { TokenHashSignIn } from '@/lib/auth/confirm-session';
import type { LinkSignIn } from '@/lib/auth/continue-session';
import type { SessionCookieJar } from '@/lib/auth/link-post';
import type { EmailOtpTypeName } from '@/lib/auth/paths';
import { getSql, keepAlive } from '@/lib/server/db';
import { createAuthAdmin } from '@nett/server/platform/auth-admin.ts';
import { isDemoWorkspace } from '@nett/server/platform/demo-auth.ts';

/** Auth calls made with a token in hand: no session is kept or stored, nothing is shared. */
function statelessAuth() {
  const env = publicEnv();
  return createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  }).auth;
}

/**
 * Verifies (uses up) a one-time email token, writing the new session's cookies through `jar`: the
 * session's access token and user id, or null when Auth refused it.
 */
async function verifyTokenHash(
  jar: SessionCookieJar,
  tokenHash: string,
  type: EmailOtpTypeName,
): Promise<{ accessToken: string; userId: string } | null> {
  const env = publicEnv();
  const client = createServerClient(env.NEXT_PUBLIC_SUPABASE_URL, env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY, {
    cookies: jar,
  });
  const { data, error } = await client.auth.verifyOtp({ token_hash: tokenHash, type });
  if (error !== null || data.session === null || data.user === null) return null;
  return { accessToken: data.session.access_token, userId: data.user.id };
}

export function supabaseLinkSignIn(): LinkSignIn {
  return {
    userOf: async (accessToken) => {
      const { data, error } = await statelessAuth().getUser(accessToken);
      const email = data.user?.email;
      if (error !== null || data.user === null || email === undefined || email === '') return null;
      return { id: data.user.id, email };
    },
    revoke: async (accessToken) => {
      // POST /logout?scope=local with the link's own token: that session and its refresh tokens go.
      const { error } = await statelessAuth().admin.signOut(accessToken, 'local');
      return error === null;
    },
    isDemo: async (userId) => keepAlive(isDemoWorkspace(getSql(), userId)),
    startSession: async (user, jar) => {
      const env = serverEnv();
      const admin = createAuthAdmin({
        url: env.NEXT_PUBLIC_SUPABASE_URL,
        secretKey: env.SUPABASE_SECRET_KEY,
      });
      const minted = await admin.mintSignIn(user.email);
      // 'signup' would mean GoTrue just made an account for the address: never the verified user.
      if (minted.userId !== user.id || minted.verificationType !== 'magiclink') return null;
      const fresh = await verifyTokenHash(jar, minted.tokenHash, 'magiclink');
      return fresh?.userId === user.id ? fresh.accessToken : null;
    },
  };
}

export function supabaseTokenHashSignIn(): TokenHashSignIn {
  return {
    verify: async (tokenHash, type, jar) => {
      const verified = await verifyTokenHash(jar, tokenHash, type);
      return verified?.accessToken ?? null;
    },
  };
}
