/** Supabase Auth for POST /auth/continue/session: verifies an email link's tokens, writes the session cookies. */
import 'server-only';
import { createServerClient } from '@supabase/ssr';
import { publicEnv } from '@/env';
import type { LinkSessionAuth, SessionCookieJar } from '@/lib/auth/continue-session';

export function supabaseLinkSession(jar: SessionCookieJar): LinkSessionAuth {
  const env = publicEnv();
  const client = createServerClient(env.NEXT_PUBLIC_SUPABASE_URL, env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY, {
    cookies: jar,
  });
  return {
    setSession: async ({ accessToken, refreshToken }) => {
      const { data, error } = await client.auth.setSession({
        access_token: accessToken,
        refresh_token: refreshToken,
      });
      return error === null && data.session !== null ? data.session.access_token : null;
    },
  };
}
