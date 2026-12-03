/**
 * "Email me a code" / "Send a new code": one email with the 6-digit code and, under it, the
 * sign-in link. The link uses the implicit flow and lands on /auth/continue, so it works in any
 * browser that opens it (D-046 as amended). Refusals come back with the real time to try again
 * (limits.ts). Server only.
 */
import 'server-only';
import { headers } from 'next/headers';
import { serverEnv, uiFixturesEnabled } from '@/env';
import { createEmailLinkSender } from '@/lib/supabase/email-link';
import { logServerError } from '@/lib/server/log';
import { hourlyLimit, logEmailSent } from './email-log.ts';
import { isEmailAddress } from './inputs.ts';
import { addressRetryAt, requestsRetryAt, sendFailureOf } from './limits.ts';
import { sendFailureMessage } from './messages.ts';
import type { SendLimit } from './messages.ts';
import { requestOrigin } from './paths.ts';

export type CodeRequestState =
  | { status: 'idle'; email: string }
  | { status: 'sent'; email: string; sentAt: string }
  | { status: 'limited'; email: string; limit: SendLimit }
  | { status: 'error'; email: string; message: string };

async function emailRedirectTo(next: string): Promise<string> {
  const incoming = await headers();
  const origin = requestOrigin(
    serverEnv().NETT_APP_URL,
    incoming.get('x-forwarded-host') ?? incoming.get('host'),
    incoming.get('x-forwarded-proto'),
  );
  return `${origin}/auth/continue?next=${encodeURIComponent(next)}`;
}

/**
 * Dev fixture mode only (no Supabase): any address "gets" a code, except two that show the limit
 * messages: wait@example.com (the same address too soon) and limit@example.com (the hourly limit).
 */
function fixtureSend(email: string, now: Date): CodeRequestState {
  if (email === 'wait@example.com') {
    return {
      status: 'limited',
      email,
      limit: { kind: 'address', retryAt: addressRetryAt(now, 42).toISOString() },
    };
  }
  if (email === 'limit@example.com') {
    const retryAt = new Date(now.getTime() + 37 * 60 * 1000).toISOString();
    return { status: 'limited', email, limit: { kind: 'hourly', retryAt, known: true } };
  }
  return { status: 'sent', email, sentAt: now.toISOString() };
}

export async function sendSignInCode(email: string, next: string): Promise<CodeRequestState> {
  if (!isEmailAddress(email)) {
    return { status: 'error', email, message: 'Enter an email address, like you@example.com.' };
  }
  const now = new Date();
  if (uiFixturesEnabled()) return fixtureSend(email, now);

  const { error } = await createEmailLinkSender().auth.signInWithOtp({
    email,
    options: { emailRedirectTo: await emailRedirectTo(next) },
  });
  if (error === null) {
    await logEmailSent(now);
    return { status: 'sent', email, sentAt: now.toISOString() };
  }
  const failure = sendFailureOf(error);
  switch (failure.kind) {
    case 'address': {
      const retryAt = addressRetryAt(now, failure.seconds).toISOString();
      return { status: 'limited', email, limit: { kind: 'address', retryAt } };
    }
    case 'hourly': {
      return { status: 'limited', email, limit: await hourlyLimit(now) };
    }
    case 'requests': {
      return {
        status: 'limited',
        email,
        limit: { kind: 'requests', retryAt: requestsRetryAt(now).toISOString() },
      };
    }
    case 'bad_email':
    case 'not_allowed': {
      return { status: 'error', email, message: sendFailureMessage(failure.kind) };
    }
    case 'other': {
      logServerError('auth.send-code', error);
      return { status: 'error', email, message: sendFailureMessage('other') };
    }
    default: {
      return { status: 'error', email, message: sendFailureMessage('other') };
    }
  }
}
