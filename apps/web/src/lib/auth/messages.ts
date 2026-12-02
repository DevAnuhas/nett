/** Plain-words messages for sign-in failures. Pure, so every path is tested. */

const MESSAGES = new Map<string, string>([
  ['link', 'That sign-in link has expired or was already used. Send yourself a new one.'],
  ['demo', 'The demo is not available right now. Sign in with your email instead.'],
]);
const UNKNOWN = 'Sign-in did not work. Try again.';

/** The ?error= code on /sign-in as a message. Unknown codes never echo query text. */
export function signInErrorMessage(code: string | null | undefined): string | null {
  if (code === null || code === undefined || code === '') return null;
  return MESSAGES.get(code) ?? UNKNOWN;
}

/** Supabase Auth error -> what to tell the person. Never echoes server text. */
export function magicLinkFailure(status: number | undefined, code: string | undefined): string {
  if (status === 429 || code === 'over_email_send_rate_limit' || code === 'over_request_rate_limit') {
    return 'Too many sign-in emails. Wait a minute, then try again.';
  }
  if (code === 'email_address_invalid' || code === 'validation_failed') return 'Check the email address.';
  if (code === 'signup_disabled' || code === 'otp_disabled') return 'This email cannot sign in here.';
  return 'The email could not be sent. Try again in a moment.';
}

export function passkeyFailure(name: string | undefined, code: string | undefined): string | null {
  // The person closed the browser's passkey sheet: not an error worth a message.
  if (name === 'NotAllowedError' || name === 'AbortError' || code === 'ERROR_CEREMONY_ABORTED') return null;
  if (code === 'webauthn_challenge_expired') return 'That took too long. Try the passkey again.';
  return 'No passkey worked for this site. Use the email link, then add a passkey in Settings.';
}
