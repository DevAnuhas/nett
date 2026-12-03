/**
 * Supabase Auth could not be reached or failed on its side (a network error, a 5xx): nothing was
 * refused, so a failed link says sign-in could not be reached rather than that it was spent. Pure.
 */
import { isAuthError, isAuthRetryableFetchError } from '@supabase/supabase-js';

export function isAuthOutage(error: unknown): boolean {
  if (isAuthRetryableFetchError(error)) return true;
  return isAuthError(error) && typeof error.status === 'number' && error.status >= 500;
}
