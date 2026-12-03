/** Route rules shared by the proxy and the auth pages. Pure. */

/** Reachable without a session. Everything else redirects to /sign-in. */
const PUBLIC_PREFIXES = ['/sign-in', '/auth/', '/offline', '/dev/', '/shortcuts/', '/institutions/'] as const;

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

/** /sign-in?error=…, keeping where the person was going (a failed link says what to do there). */
export function signInErrorPath(error: 'link-here' | 'link-spent', next: string): string {
  const back = signInPath(next);
  return `${back}${back.includes('?') ? '&' : '?'}error=${error}`;
}

const EMAIL_OTP_TYPES = ['magiclink', 'signup', 'invite', 'recovery', 'email_change', 'email'] as const;
export type EmailOtpTypeName = (typeof EMAIL_OTP_TYPES)[number];

/** The `type` of an emailed token_hash link (/auth/confirm), or null when it is not one we accept. */
export function parseEmailOtpType(value: string | null): EmailOtpTypeName | null {
  return EMAIL_OTP_TYPES.find((t) => t === value) ?? null;
}

/** Public origin of this request, for links in emails. Prefers the configured app URL. */
export function requestOrigin(
  configured: string | undefined,
  host: string | null,
  proto: string | null,
): string {
  if (configured !== undefined && configured !== '') return configured.replace(/\/+$/u, '');
  const safeHost = host !== null && /^[a-z0-9.:-]+$/iu.test(host) ? host : 'localhost:3000';
  const scheme = proto === 'http' || proto === 'https' ? proto : 'https';
  return `${scheme}://${safeHost}`;
}
