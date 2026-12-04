/**
 * Supabase Auth for calls made with a token in hand (/auth/continue/session, /auth/confirm): no
 * session is kept, stored, refreshed or read from a URL, and nothing is shared between requests.
 * Server only.
 */
import 'server-only';
import { createClient } from '@supabase/supabase-js';
import { publicEnv } from '@/env';

export function statelessAuth() {
  const env = publicEnv();
  return createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  }).auth;
}
