/** Plain-words messages for sign-in. Pure, so every path is tested. */
import { codeExpired, secondsUntil } from './limits.ts';
import type { SendFailure } from './limits.ts';

const MESSAGES = new Map<string, string>([
  ['link', 'That sign-in link has expired or was already used. Ask for a new code.'],
  ['demo', 'The demo is not available right now. Sign in with your email instead.'],
]);
const UNKNOWN = 'Sign-in did not work. Try again.';

/** The ?error= code on /sign-in as a message. Unknown codes never echo query text. */
export function signInErrorMessage(code: string | null | undefined): string | null {
  if (code === null || code === undefined || code === '') return null;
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

/** Why no email went out, with the real time to try again (counting down while it is near). */
export function sendLimitMessage(limit: SendLimit, now: Date, formatTime: FormatTime): string {
  const retryAt = new Date(limit.retryAt);
  switch (limit.kind) {
    case 'address': {
      const seconds = secondsUntil(retryAt, now);
      return seconds === 0
        ? 'You can ask for a new code now.'
        : `A code was sent to this address a moment ago. Use it with "I have a code", or ask for another in ${inSeconds(seconds)}.`;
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

export function passkeyFailure(name: string | undefined, code: string | undefined): string | null {
  // The person closed the browser's passkey sheet: not an error worth a message.
  if (name === 'NotAllowedError' || name === 'AbortError' || code === 'ERROR_CEREMONY_ABORTED') return null;
  if (code === 'webauthn_challenge_expired') return 'That took too long. Try the passkey again.';
  return 'No passkey worked for this site. Sign in with an email code, then add a passkey.';
}
