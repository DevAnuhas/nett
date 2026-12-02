/** Route rules shared by the proxy and the auth pages. Pure. */

/** Reachable without a session. Everything else redirects to /sign-in. */
const PUBLIC_PREFIXES = ['/sign-in', '/auth/', '/offline', '/dev/'] as const;

export function isPublicPath(pathname: string): boolean {
  return PUBLIC_PREFIXES.some((prefix) =>
    prefix.endsWith('/')
      ? pathname.startsWith(prefix)
      : pathname === prefix || pathname.startsWith(`${prefix}/`),
  );
}

function hasControlCharacters(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.codePointAt(i) ?? 0;
    // C0 controls (below 32) and DEL (127).
    if (code < 32 || code === 127) return true;
  }
  return false;
}

/**
 * Where to go after signing in. Only same-site absolute paths are allowed, so a crafted
 * ?next= can never send someone to another origin ('//evil.example', '/\\evil', 'https://…').
 */
export function safeNextPath(value: string | null | undefined): string {
  if (value === null || value === undefined || value === '') return '/';
  if (!value.startsWith('/') || value.startsWith('//') || value.startsWith('/\\')) return '/';
  if (hasControlCharacters(value)) return '/';
  if (value === '/sign-in' || value.startsWith('/sign-in?') || value.startsWith('/auth/')) return '/';
  return value;
}

export function signInPath(next: string): string {
  const safe = safeNextPath(next);
  return safe === '/' ? '/sign-in' : `/sign-in?next=${encodeURIComponent(safe)}`;
}
