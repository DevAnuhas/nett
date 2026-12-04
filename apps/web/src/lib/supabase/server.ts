/** Supabase Auth client for Server Components, Server Actions and Route Handlers (cookie session). */
import 'server-only';
import { createServerClient } from '@supabase/ssr';
import type { CookieOptions } from '@supabase/ssr';
import { cookies } from 'next/headers';
import { publicEnv } from '@/env';

/** What the client reads and writes: this request's cookies (Next's `cookies()`), or a test's. */
export interface AuthCookieStore {
  getAll: () => { name: string; value: string }[];
  set: (name: string, value: string, options: CookieOptions) => void;
}

/** The client over a given cookie store. Server code uses createSupabaseServer. */
export function supabaseServerWith(cookieStore: AuthCookieStore) {
  const env = publicEnv();
  return createServerClient(env.NEXT_PUBLIC_SUPABASE_URL, env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY, {
    cookies: {
      getAll: () => cookieStore.getAll(),
      setAll: (toSet) => {
        try {
          for (const { name, value, options } of toSet) cookieStore.set(name, value, options);
        } catch {
          // Called from a Server Component: cookies are read-only there; the proxy refreshes them.
        }
      },
    },
  });
}

export async function createSupabaseServer() {
  // cookies() first: during prerendering it postpones the render before env is validated, so
  // `next build` never needs the variables.
  return supabaseServerWith(await cookies());
}
