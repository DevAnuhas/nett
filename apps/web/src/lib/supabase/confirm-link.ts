/**
 * Supabase Auth for /auth/confirm (lib/auth/confirm-link.ts): spends an email's token hash with
 * `verifyOtp`, through a client that keeps no session and writes no cookie. The session it yields
 * is only handed to the "Continue as" step, which ends it and starts a fresh one. Server only.
 */
import 'server-only';
import { isAuthOutage } from '@/lib/auth/auth-outage';
import type { VerifyTokenHash } from '@/lib/auth/confirm-link';
import { statelessAuth } from '@/lib/supabase/stateless';

export const supabaseVerifyTokenHash: VerifyTokenHash = async (tokenHash, type) => {
  const { data, error } = await statelessAuth().verifyOtp({ token_hash: tokenHash, type });
  if (error !== null) return isAuthOutage(error) ? { kind: 'unavailable' } : { kind: 'refused' };
  if (data.session === null) return { kind: 'no-session' };
  return { kind: 'session', accessToken: data.session.access_token, email: data.user?.email ?? null };
};
