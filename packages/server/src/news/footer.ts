/**
 * The website's footer and the links in news emails (docs/email.md "The `news` function's public
 * endpoints", D-176, D-189, D-190), on the system path: nobody is signed in.
 *
 * - subscribeFromFooter: a signup starts a pending row and one confirmation email. Every valid
 *   address gets the same treatment, whether Nett knows it or not, so the answer and the work are
 *   the same; an address over its hourly limit gets the same answer and no email; an IP over its
 *   limit, or the day's cap reached, says try tomorrow.
 * - confirm: the website's confirmation page posts the token; a live one records consent (source
 *   footer) and the contact is synced to Resend at once.
 * - unsubscribeOneClick: the one-click link (RFC 8058) and the website's unsubscribe page post the
 *   subscriber's signed token; the withdrawal is recorded and synced at once.
 *
 * A database failure throws: the adapter answers 503. Resend failing is the person's answer
 * `unavailable` only for the confirmation email, the one thing they wait for; a sync that fails is
 * left to the hourly job.
 */
import {
  NEWS_SIGNUPS_PER_ADDRESS_HOUR,
  NEWS_SIGNUPS_PER_IP_HOUR,
  NEWS_TOKEN_TTL_MS,
  footerAnswer,
  isConsentVersion,
  isNewsToken,
  normalizeEmail,
} from '@nett/core/news.ts';
import type { ConfirmAnswer, SubscribeAnswer, UnsubscribeAnswer } from '../contracts-news.ts';
import {
  abandonFooterSignup,
  beginFooterSignup,
  confirmFooterSignup,
  withdrawNewsSubscriber,
} from './system.ts';
import { isTransientConflict } from '../db.ts';
import { clockOf } from './deps.ts';
import type { NewsDeps } from './deps.ts';
import { confirmationEmail } from './emails.ts';
import { ResendError } from './resend.ts';
import { syncNow } from './sync.ts';
import { emailHash, ipKey, newConfirmToken, readUnsubscribeToken, tokenHash } from './tokens.ts';

/** How long the person waits on Resend for their confirmation email. */
export const CONFIRMATION_SEND_TIMEOUT_MS = 8000;

/** A footer signup as the website posts it. */
export interface FooterSignup {
  email: unknown;
  /** Always `footer` from the website. */
  source: unknown;
  consentVersion: unknown;
  /** The sender's IP as the platform saw it; null when unknown (one shared bucket). */
  ip: string | null;
}

export async function subscribeFromFooter(deps: NewsDeps, signup: FooterSignup): Promise<SubscribeAnswer> {
  const email = normalizeEmail(signup.email);
  if (email === null || signup.source !== 'footer' || !isConsentVersion(signup.consentVersion)) {
    return footerAnswer('invalid');
  }
  const now = clockOf(deps);
  const token = newConfirmToken();
  const begun = await beginFooterSignup(deps.sql, {
    email,
    emailHash: await emailHash(email),
    ipKey: await ipKey(deps.tokenSecret, signup.ip),
    tokenHash: await tokenHash(token),
    consentVersion: signup.consentVersion,
    now,
    expiresAt: new Date(now.getTime() + NEWS_TOKEN_TTL_MS),
    cap: deps.dailyCap,
    perAddress: NEWS_SIGNUPS_PER_ADDRESS_HOUR,
    perIp: NEWS_SIGNUPS_PER_IP_HOUR,
  });
  if (begun.outcome !== 'send' || begun.pendingId === null) return footerAnswer(begun.outcome);
  const message = confirmationEmail({ to: email, token, pendingId: begun.pendingId, links: deps.links });
  try {
    await deps.resend.sendEmail(message, { signal: AbortSignal.timeout(CONFIRMATION_SEND_TIMEOUT_MS) });
  } catch (error) {
    deps.onError?.('news confirmation', error);
    // A refusal means Resend sent nothing: the signup goes and the day gets its send back. A lost
    // answer (a timeout, a 5xx) may have sent it: the signup stays, so the link in that email still
    // works, and the send stays counted.
    if (error instanceof ResendError && error.definite) {
      await abandonFooterSignup(deps.sql, begun.pendingId, now);
    }
    return footerAnswer('unavailable');
  }
  return footerAnswer('send');
}

/**
 * Confirms a footer signup by its token. Refused as retryable (40001: an account confirmed the address
 * while this waited, so the owner it read was stale), it is tried once more at once, reading the
 * owner afresh, before the person is sent to the form error.
 */
export async function confirm(deps: NewsDeps, token: unknown): Promise<ConfirmAnswer> {
  if (!isNewsToken(token)) return 'expired';
  const hash = await tokenHash(token);
  const attempt = async (): Promise<Awaited<ReturnType<typeof confirmFooterSignup>>> =>
    confirmFooterSignup(deps.sql, hash, clockOf(deps));
  const { outcome, subscriberId } = await attempt().catch(async (error: unknown) => {
    if (!isTransientConflict(error)) throw error;
    return attempt();
  });
  if (outcome === 'confirmed' && subscriberId !== null) await syncNow(deps, subscriberId);
  return outcome;
}

export async function unsubscribeOneClick(deps: NewsDeps, token: unknown): Promise<UnsubscribeAnswer> {
  const subscriberId = await readUnsubscribeToken(deps.tokenSecret, token);
  if (subscriberId === null) return 'invalid';
  // A subscriber that no longer exists gets nothing either: unsubscribed is the truth.
  if (await withdrawNewsSubscriber(deps.sql, subscriberId, clockOf(deps))) await syncNow(deps, subscriberId);
  return 'unsubscribed';
}
