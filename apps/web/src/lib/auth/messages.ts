/**
 * Plain-words messages for sign-in. Pure, so every path is tested. `codes` is the sign-in mode
 * (D-046): with codes off the email carries only a link, so no message may mention a code.
 */
import { codeExpired, secondsUntil } from './limits.ts';
import { canOfferPasskey } from './passkey-reach.ts';
import type { PasskeyReach } from './passkey-reach.ts';
import type { SendFailure } from './limits.ts';

const MESSAGES = new Map<string, string>([
  ['demo', 'The demo is not available right now. Sign in with your email instead.'],
]);
const UNKNOWN = 'Sign-in did not work. Try again.';

/** What a new sign-in email brings: a code (and a link), or only a link. */
function newEmail(codes: boolean): string {
  return codes ? 'a new code' : 'a new link';
}

/**
 * Email links that failed (D-046 as amended). A passkey first, then one new link: every email
 * spends the hourly limit (two an hour on the built-in mailer). Links now work in any browser, so
 * no message sends anyone to a particular one.
 */
const LINK_MESSAGES = new Map<string, string>([
  [
    // A PKCE link sent before the change, opened away from the browser holding its verifier.
    'link-here',
    "This link was opened in a different browser from the one that asked for it, so it can't finish here. Sign in with a passkey, or ask for one new link: new links work in any browser.",
  ],
  [
    'link-spent',
    'This link was already used or has expired. Links work once, for 15 minutes, and a mail app or link scanner may have opened this one before you. Sign in with a passkey, or ask for one new link: sign-in emails are limited each hour.',
  ],
  [
    // Auth (or the database behind a check) could not be reached: nothing was refused.
    'link-unavailable',
    "nett couldn't reach sign-in just now, so this link didn't sign you in. Wait a minute, then sign in with a passkey, or ask for one new link.",
  ],
]);

/**
 * The line above "Continue as <address>" on an email link's landing (/auth/continue). Anyone can
 * send someone a link that signs into an account of their own (login CSRF), and the server cannot
 * always tell: the button shows the address in full, and this says why it matters.
 */
export const CONTINUE_LEAD =
  "Check the address on the button is yours. If it isn't, close this page: continuing would sign you into someone else's account.";

/**
 * The line under "Continue to Nett" on /auth/confirm, before the tap (D-102). Opening the link uses
 * nothing up, so a mail scanner cannot spend it; the tap does. (New wording: the owner's to confirm.)
 */
export const CONFIRM_LEAD = 'Tap Continue to use the link from your email. Nothing is used up until you do.';

/** An email change confirmed on one address, waiting for the other (D-102). (New wording.) */
export const CONFIRM_CHANGE_WAITING =
  'This address is confirmed. To finish the change, open the link in the email sent to your other address.';

/** The ?error= code on /sign-in as a message. Unknown codes never echo query text. */
export function signInErrorMessage(code: string | null | undefined): string | null {
  if (code === null || code === undefined || code === '') return null;
  // The old code for any failed link (an /auth/callback redirect from before): read as spent.
  const link = LINK_MESSAGES.get(code === 'link' ? 'link-spent' : code);
  if (link !== undefined) return link;
  return MESSAGES.get(code) ?? UNKNOWN;
}

/** A limit Supabase put on sending, with the instant (ISO) trying again will work. */
export type SendLimit =
  | { kind: 'address'; retryAt: string }
  | { kind: 'hourly'; retryAt: string; known: boolean }
  | { kind: 'requests'; retryAt: string };

/** Formats an instant as a clock time in the reader's time zone ("4:30 PM"). */
export type FormatTime = (instant: Date) => string;

function inSeconds(seconds: number): string {
  return `${seconds} ${seconds === 1 ? 'second' : 'seconds'}`;
}

/**
 * The same address asked again too soon. Supabase also counts a sign-in: tapping Continue on an
 * email link mints the fresh session with a one-time token (D-046, hardened), which restarts the
 * address's resend interval although no email was sent. So this never claims an email is on its
 * way: either one was asked for, or the address just signed in (checked on a local stack).
 */
function addressLimitMessage(seconds: number, codes: boolean): string {
  if (seconds === 0) return `You can ask for ${newEmail(codes)} now.`;
  return codes
    ? `This address asked for a code, or signed in, a moment ago. If you have the code, use it with "I have a code"; otherwise ask for another in ${inSeconds(seconds)}.`
    : `This address asked for a sign-in link, or signed in with one, a moment ago. If a link is on its way, use it; otherwise ask for a new one in ${inSeconds(seconds)}.`;
}

/** Why no email went out, with the real time to try again (counting down while it is near). */
export function sendLimitMessage(
  limit: SendLimit,
  now: Date,
  formatTime: FormatTime,
  codes: boolean,
): string {
  const retryAt = new Date(limit.retryAt);
  switch (limit.kind) {
    case 'address': {
      return addressLimitMessage(secondsUntil(retryAt, now), codes);
    }
    case 'hourly': {
      const when = formatTime(retryAt);
      return limit.known
        ? `nett can only send a few sign-in emails an hour right now. Try again after ${when}, or use a passkey.`
        : `nett can only send a few sign-in emails an hour right now. Try again within the hour (by ${when}), or use a passkey.`;
    }
    case 'requests': {
      const seconds = secondsUntil(retryAt, now);
      return seconds === 0
        ? 'You can try again now.'
        : `Too many tries from here just now. Try again in ${inSeconds(seconds)}.`;
    }
    default: {
      return 'The email could not be sent. Try again in a moment.';
    }
  }
}

const FAILURE_MESSAGES: Record<Exclude<SendFailure['kind'], 'address' | 'hourly' | 'requests'>, string> = {
  bad_email: 'Check the email address.',
  not_allowed: 'This email cannot sign in here.',
  other: 'The email could not be sent. Try again in a moment.',
};

/** Refusals that are not limits: nothing to count down. */
export function sendFailureMessage(failure: keyof typeof FAILURE_MESSAGES): string {
  return FAILURE_MESSAGES[failure];
}

/**
 * A code Supabase refused. It does not say whether the code was wrong, expired or used, so the
 * words come from what this screen knows: when it sent the code (null: the code came another way).
 */
export function codeRejectedMessage(sentAt: Date | null, now: Date): string {
  if (sentAt === null) {
    return 'That code did not work. It may be mistyped or more than 15 minutes old: check it, or send a new code.';
  }
  if (codeExpired(sentAt, now)) return 'That code has expired. Send a new code.';
  return 'That code is not right. Check the latest email from nett and try again.';
}

/** Too many code tries from here, counting down to the next one. */
export function verifyLimitMessage(retryAt: Date, now: Date): string {
  const seconds = secondsUntil(retryAt, now);
  return seconds === 0
    ? 'You can try the code again now.'
    : `Too many tries. Try again in ${inSeconds(seconds)}.`;
}

/**
 * Adding a passkey failed in a browser that cannot use this address's passkeys (D-104: the new
 * domain, without Related Origin Requests). (New wording: the owner's to confirm.)
 */
export const PASSKEY_ADD_ELSEWHERE = "This browser can't add a passkey at this address yet.";

/**
 * Why a passkey sign-in failed, or null when the person closed the sheet. `reach`: whether passkeys
 * can work at this address in this browser (lib/auth/passkey-reach.ts); where they cannot, the
 * failure is the browser's, not a missing passkey, and adding one would fail too.
 */
export function passkeyFailure(
  name: string | undefined,
  code: string | undefined,
  codes: boolean,
  reach: PasskeyReach = 'native',
): string | null {
  // The person closed the browser's passkey sheet: not an error worth a message.
  if (name === 'NotAllowedError' || name === 'AbortError' || code === 'ERROR_CEREMONY_ABORTED') return null;
  if (!canOfferPasskey(reach)) {
    // (New wording: the owner's to confirm.)
    return `This browser can't use your passkey at this address yet. Sign in with an email ${codes ? 'code' : 'link'} instead.`;
  }
  if (code === 'webauthn_challenge_expired') return 'That took too long. Try the passkey again.';
  return `No passkey worked for this site. Sign in with an email ${codes ? 'code' : 'link'}, then add a passkey.`;
}
