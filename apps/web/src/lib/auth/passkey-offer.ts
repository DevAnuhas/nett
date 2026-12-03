/**
 * The "Sign in faster next time: add a passkey" card (app shell) after a code or link sign-in.
 * Pure parts, safe in the browser and on the server.
 *
 * The verify action and the email-link routes set a short-lived cookie holding the new session's
 * id. The shell shows the card only while that id is the current session's, so a later passkey
 * sign-in (a new session) never sees it, and the demo (minted elsewhere) never gets the cookie.
 */

export const PASSKEY_OFFER_COOKIE = 'nett-passkey-offer';
/** The cookie outlives the moment of signing in by a little, then the offer is gone. */
export const PASSKEY_OFFER_SECONDS = 15 * 60;
/** The card's line under its title, true whether the email carried a code or only a link (D-046). */
export const PASSKEY_OFFER_BODY =
  'Use Face ID, Touch ID or your device lock instead of waiting for an email.';
/** "Not now" on this device: remembered in localStorage until this instant (ISO). */
export const NOT_NOW_KEY = 'nett:passkey-offer:not-now-until';
export const NOT_NOW_DAYS = 30;

/** The session id inside a Supabase access token, read without verifying (it came straight from Auth). */
export function sessionIdOf(accessToken: string | null | undefined): string | null {
  const payload = accessToken?.split('.')[1];
  if (payload === undefined || payload === '') return null;
  try {
    const json = atob(payload.replaceAll('-', '+').replaceAll('_', '/'));
    const claims: unknown = JSON.parse(json);
    const id: unknown =
      typeof claims === 'object' && claims !== null ? Reflect.get(claims, 'session_id') : null;
    return typeof id === 'string' && id !== '' ? id : null;
  } catch {
    return null;
  }
}

/** What "Not now" stores: 30 days from now. */
export function notNowUntil(now: Date): string {
  return new Date(now.getTime() + NOT_NOW_DAYS * 24 * 60 * 60 * 1000).toISOString();
}

/** Whether "Not now" (the stored value) still holds on this device. */
export function notNowHolds(stored: string | null, now: Date): boolean {
  if (stored === null) return false;
  const until = Date.parse(stored);
  return Number.isFinite(until) && until > now.getTime();
}
