/**
 * Sends the sign-in email (D-046 as amended). Its link must work in whatever browser opens it: the
 * Gmail app's own browser, Safari after asking from the installed app, another device. PKCE (what
 * @supabase/ssr always uses, and cannot be switched off there) needs the code verifier the asking
 * browser stored, so those links failed. This client asks for the implicit flow: Supabase's /verify
 * then redirects to /auth/continue with the session tokens in the URL fragment. It keeps no session
 * and stores nothing; it only sends.
 */
import 'server-only';
import { createClient } from '@supabase/supabase-js';
import { publicEnv } from '@/env';

export function createEmailLinkSender() {
  const env = publicEnv();
  return createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY, {
    auth: { flowType: 'implicit', persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
}
