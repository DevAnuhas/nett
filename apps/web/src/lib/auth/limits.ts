/**
 * What Supabase Auth's refusals on the email-code sign-in mean, and when trying again will work.
 * Pure. Read from the real responses (GoTrue v2.199.0: internal/api/mail.go, errors.go,
 * middleware.go, apilimiter): we rely on AuthApiError's `status`, `code` and `message` only.
 *
 *   429 over_email_send_rate_limit "For security purposes, you can only request this after N seconds."
 *       the same address again within smtp_max_frequency (60 s hosted)
 *   429 over_email_send_rate_limit "email rate limit exceeded"
 *       the project-wide hourly mailer limit (rate_limit_email_sent: 2 an hour on the built-in mailer)
 *   429 over_request_rate_limit    "Request rate limit reached"
 *       too many /otp or /verify requests from one IP (rate_limit_otp / rate_limit_verify per 5 minutes)
 *   403 otp_expired                "Token has expired or is invalid"
 *       a wrong, expired or already used code: the server does not say which
 *
 * The two email limits share one code, so the message tells them apart; any other wording of
 * that code is treated as the hourly limit, whose retry time is the conservative one.
 */

export interface AuthErrorShape {
  status?: number | undefined;
  code?: string | undefined;
  message?: string | undefined;
}

/** Seconds between two emails to one address (hosted smtp_max_frequency): the resend countdown. */
export const RESEND_SECONDS = 60;
/** How long a code works (hosted mailer_otp_exp), as the email says. */
export const CODE_LIFETIME_SECONDS = 15 * 60;
/**
 * Requests per 5 minutes per IP on /otp and /verify (hosted rate_limit_otp and rate_limit_verify,
 * GoTrue's default; scripts/auth/push-email-config.ts prints the live values). The limiter is a
 * token bucket, so one more try is allowed 300 / rate seconds after it ran dry.
 */
export const REQUESTS_PER_FIVE_MINUTES = 30;

const SECOND_MS = 1000;
const HOUR_MS = 60 * 60 * SECOND_MS;
const AFTER_SECONDS = /only request this after (?<seconds>\d+) seconds?/u;

export type SendFailure =
  | { kind: 'address'; seconds: number }
  | { kind: 'hourly' }
  | { kind: 'requests' }
  | { kind: 'bad_email' }
  | { kind: 'not_allowed' }
  | { kind: 'other' };

/** An email limit: "after N seconds" is the per-address one; any other wording, the hourly one. */
function emailLimit(message: string): SendFailure {
  const seconds = AFTER_SECONDS.exec(message)?.groups?.seconds;
  return seconds === undefined
    ? { kind: 'hourly' }
    : { kind: 'address', seconds: Math.max(1, Number(seconds)) };
}

/** A refused "email me a code", by kind. */
export function sendFailureOf(error: AuthErrorShape): SendFailure {
  const { code, message = '' } = error;
  if (code === 'over_request_rate_limit') return { kind: 'requests' };
  if (code === 'over_email_send_rate_limit' || error.status === 429) return emailLimit(message);
  if (code === 'email_address_invalid' || code === 'validation_failed') return { kind: 'bad_email' };
  if (code === 'signup_disabled' || code === 'otp_disabled' || code === 'email_provider_disabled') {
    return { kind: 'not_allowed' };
  }
  return { kind: 'other' };
}

export type VerifyFailure = { kind: 'rejected' } | { kind: 'requests' } | { kind: 'other' };

/** A refused code, by kind. Wrong, expired and used codes all come back the same way. */
export function verifyFailureOf(error: AuthErrorShape): VerifyFailure {
  if (error.code === 'otp_expired' || error.status === 403) return { kind: 'rejected' };
  if (error.code === 'over_request_rate_limit' || error.status === 429) return { kind: 'requests' };
  return { kind: 'other' };
}

/** When one more /otp or /verify request is allowed after the per-IP limiter refused one. */
export function requestsRetryAt(now: Date): Date {
  return new Date(now.getTime() + Math.ceil((5 * 60) / REQUESTS_PER_FIVE_MINUTES) * SECOND_MS);
}

/** When the same address may be emailed again: the seconds Supabase gave, counted from now. */
export function addressRetryAt(now: Date, seconds: number): Date {
  return new Date(now.getTime() + seconds * SECOND_MS);
}

/**
 * When the hourly limit lets the next email through. From Nett's own send log: the oldest send in
 * the last hour + 1 hour, never earlier than the truth for a sliding window or a token bucket.
 * With nothing logged in the last hour (another sender used the quota) the best honest answer is
 * "within the hour": now + 1 hour, `known: false`.
 */
export function hourlyRetryAt(
  oldestSendInLastHour: Date | null,
  now: Date,
): { retryAt: Date; known: boolean } {
  if (oldestSendInLastHour === null) return { retryAt: new Date(now.getTime() + HOUR_MS), known: false };
  const retryAt = new Date(Math.max(oldestSendInLastHour.getTime() + HOUR_MS, now.getTime()));
  return { retryAt, known: true };
}

/** The start of the window `hourlyRetryAt` needs: the oldest send after this instant. */
export function lastHourStart(now: Date): Date {
  return new Date(now.getTime() - HOUR_MS);
}

/** Whole seconds until `retryAt` (0 once it has passed). */
export function secondsUntil(retryAt: Date, now: Date): number {
  return Math.max(0, Math.ceil((retryAt.getTime() - now.getTime()) / SECOND_MS));
}

/** A code sent at `sentAt` has expired by `now` (the email says 15 minutes). */
export function codeExpired(sentAt: Date, now: Date): boolean {
  return now.getTime() - sentAt.getTime() > CODE_LIFETIME_SECONDS * SECOND_MS;
}
