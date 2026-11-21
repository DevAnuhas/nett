'use client';
/** Browser Supabase client: auth only (sign-in, passkeys, OAuth consent). Never used for data. */
import { createBrowserClient } from '@supabase/ssr';
import { publicEnv } from '@/env';

export function createSupabaseBrowser() {
  const env = publicEnv();
  // Passkeys are on by default in supabase-js >= 2.120 (the old experimental flag is deprecated).
  return createBrowserClient(env.NEXT_PUBLIC_SUPABASE_URL, env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY);
}
