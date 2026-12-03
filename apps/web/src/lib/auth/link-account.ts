/**
 * Who an email link signs in, and whether its session came from an email link minutes ago
 * (login CSRF, D-046 as amended). Pure, safe in the browser and on the server.
 *
 * Anyone can send someone a link to /auth/continue carrying a session for an account of their
 * own. The page therefore shows whose account the tap signs into (read from the token without
 * verifying it: display only), and the server accepts only a session an email link made recently.
 */

/** How long after Auth made the session (its /verify) the tap may come: a link's own lifetime. */
export const LINK_SIGN_IN_MAX_AGE_SECONDS = 15 * 60;
/** Clock difference allowed between Auth and this server. */
const CLOCK_SKEW_SECONDS = 60;

function base64UrlText(part: string): string {
  const binary = atob(part.replaceAll('-', '+').replaceAll('_', '/'));
  return new TextDecoder().decode(Uint8Array.from(binary, (c) => c.codePointAt(0) ?? 0));
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** A token's claims, read without verifying it: null when it is not a JWT. Never throws. */
export function unverifiedClaims(token: string | null | undefined): Record<string, unknown> | null {
  const payload = token?.split('.')[1];
  if (payload === undefined || payload === '') return null;
  try {
    const claims: unknown = JSON.parse(base64UrlText(payload));
    return isRecord(claims) ? claims : null;
  } catch {
    return null;
  }
}

/** "o•••@gmail.com": enough for someone to recognise their own address. Null when not an address. */
export function maskEmail(email: string): string | null {
  const at = email.lastIndexOf('@');
  if (at <= 0 || at === email.length - 1) return null;
  return `${email.slice(0, 1)}•••${email.slice(at)}`;
}

/**
 * True when the session these claims belong to was made by an email link (Auth's `amr` records
 * the method, `otp`, and when) no longer ago than a link lives. Refreshing keeps `amr` as it was,
 * so an old session, or one from a password or a passkey, never passes.
 */
export function freshEmailSignIn(claims: Record<string, unknown>, now: Date): boolean {
  const { amr } = claims;
  if (!Array.isArray(amr)) return false;
  const nowSeconds = now.getTime() / 1000;
  return amr.some((entry: unknown) => {
    if (!isRecord(entry) || entry.method !== 'otp' || typeof entry.timestamp !== 'number') return false;
    const age = nowSeconds - entry.timestamp;
    return age <= LINK_SIGN_IN_MAX_AGE_SECONDS && age >= -CLOCK_SKEW_SECONDS;
  });
}
