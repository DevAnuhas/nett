/**
 * Clears this browser's session cookies without asking Auth (D-107): after an account is deleted,
 * every session already went with it, so supabase-js's sign-out would only wait on Auth, and a
 * silent Auth would leave a finished deletion on the error page. Clears exactly the cookies
 * @supabase/ssr keeps this project's session in: `sb-<project>-auth-token`, whole or in chunks
 * (`.0`, `.1`, …), and its sign-in verifier (`-code-verifier`). Expired with @supabase/ssr's own
 * path, so the browser drops them.
 */

/** What this needs of a cookie store: Next's `cookies()`, or a test's. */
export interface SessionCookieJar {
  getAll: () => { name: string }[];
  set: (name: string, value: string, options: { path: string; maxAge: number }) => void;
}

/** The storage key @supabase/ssr keeps a session under for this project (its default). */
function storageKey(supabaseUrl: string): string {
  return `sb-${new URL(supabaseUrl).hostname.split('.')[0]}-auth-token`;
}

/** Whether a cookie holds this project's session: the token, whole or a chunk, or its verifier. */
function isSessionCookie(name: string, key: string): boolean {
  if (name === key || name === `${key}-code-verifier`) return true;
  return name.startsWith(`${key}.`) && /^\d+$/u.test(name.slice(key.length + 1));
}

export function clearSessionCookies(jar: SessionCookieJar, supabaseUrl: string): void {
  const key = storageKey(supabaseUrl);
  for (const { name } of jar.getAll()) {
    if (isSessionCookie(name, key)) jar.set(name, '', { path: '/', maxAge: 0 });
  }
}
