/**
 * nett's own log of the sign-in emails it asked Supabase to send (when only: no address, no user),
 * the facts behind an honest "try again after 4:30 PM". A convenience: a failing log never blocks
 * signing in. Server only.
 */
import 'server-only';
import { getSql, keepAlive } from '@/lib/server/db';
import { logServerError } from '@/lib/server/log';
import { oldestAuthEmailSendSince, recordAuthEmailSend } from '@nett/server/system.ts';
import { hourlyRetryAt, lastHourStart } from './limits.ts';
import type { SendLimit } from './messages.ts';

export async function logEmailSent(now: Date): Promise<void> {
  await keepAlive(recordAuthEmailSend(getSql(), now)).catch((error: unknown) => {
    logServerError('auth.email-log', error);
  });
}

/** The hourly limit with the time it lifts: the oldest send in the last hour + 1 hour. */
export async function hourlyLimit(now: Date): Promise<SendLimit> {
  const oldest = await keepAlive(oldestAuthEmailSendSince(getSql(), lastHourStart(now))).catch(
    (error: unknown) => {
      logServerError('auth.email-log', error);
      return null;
    },
  );
  const { retryAt, known } = hourlyRetryAt(oldest, now);
  return { kind: 'hourly', retryAt: retryAt.toISOString(), known };
}
