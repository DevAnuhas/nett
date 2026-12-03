/**
 * Checks the emailed 6-digit code with Supabase (verifyOtp type 'email'). On success the session
 * cookies are set on this origin, so it works inside the installed PWA, and the passkey offer is
 * set for the new session. Server only.
 */
import 'server-only';
import { uiFixturesEnabled } from '@/env';
import { createSupabaseServer } from '@/lib/supabase/server';
import { logServerError } from '@/lib/server/log';
import { isCompleteCode, isEmailAddress, normalizeCode } from './inputs.ts';
import { requestsRetryAt, verifyFailureOf } from './limits.ts';
import { offerPasskey } from './passkey-offer-server.ts';

export type CodeCheckState =
  | { status: 'idle' }
  /** Wrong, expired or already used: Supabase does not say which, so the screen words it. */
  | { status: 'rejected' }
  | { status: 'limited'; retryAt: string }
  | { status: 'error'; message: string };

export type CodeCheck = CodeCheckState | { status: 'signed_in' };

export async function verifySignInCode(email: string, rawCode: string): Promise<CodeCheck> {
  const code = normalizeCode(rawCode);
  if (!isEmailAddress(email)) {
    return { status: 'error', message: 'Enter the email address the code was sent to.' };
  }
  if (!isCompleteCode(code)) return { status: 'error', message: 'Enter the 6-digit code from the email.' };

  if (uiFixturesEnabled()) {
    // Dev fixture mode only: the synthetic code 000000 signs in, anything else is refused.
    if (code !== '000000') return { status: 'rejected' };
    await offerPasskey(null);
    return { status: 'signed_in' };
  }

  const supabase = await createSupabaseServer();
  const { data, error } = await supabase.auth.verifyOtp({ email, token: code, type: 'email' });
  if (error === null) {
    await offerPasskey(data.session?.access_token);
    return { status: 'signed_in' };
  }
  const failure = verifyFailureOf(error);
  if (failure.kind === 'rejected') return { status: 'rejected' };
  if (failure.kind === 'requests') {
    return { status: 'limited', retryAt: requestsRetryAt(new Date()).toISOString() };
  }
  logServerError('auth.verify-code', error);
  return { status: 'error', message: 'Signing in did not work. Try again in a moment.' };
}
