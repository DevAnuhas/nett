/**
 * Supabase Auth did not answer the question: it could not be reached, failed on its side (a
 * network error, a 5xx), or throttled the caller (429, its per-IP limits; the server's calls all
 * come from the host's IP). Nothing was refused, so a failed link says sign-in could not be reached
 * rather than that it was spent. Pure.
 */
import { isAuthError, isAuthRetryableFetchError } from '@supabase/supabase-js';

const TOO_MANY_REQUESTS = 429;

export function isAuthOutage(error: unknown): boolean {
  if (isAuthRetryableFetchError(error)) return true;
  if (!isAuthError(error) || typeof error.status !== 'number') return false;
  return error.status === TOO_MANY_REQUESTS || error.status >= 500;
}
