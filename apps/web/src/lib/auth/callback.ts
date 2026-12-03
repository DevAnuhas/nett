/**
 * /auth/callback's decision, pure: PKCE email links sent before D-046 was amended. Such a link
 * finishes only where the browser holds the code verifier it stored when it asked; elsewhere it
 * says so. New links land on /auth/continue instead.
 */
import { isAuthPKCECodeVerifierMissingError } from '@supabase/supabase-js';
import { safeNextPath, signInErrorPath } from './paths.ts';

export type CallbackOutcome =
  /** Supabase redirected with an error (used or expired), or nothing arrived. */
  | 'no-code'
  | 'signed-in'
  /** This browser never asked for the link (no verifier): another browser, a mail app's own. */
  | 'verifier-missing'
  /** Supabase refused the code: used, expired, or not this browser's latest. */
  | 'refused';

/** How exchangeCodeForSession ended (`null`: no error). */
export function exchangeOutcome(error: unknown): Exclude<CallbackOutcome, 'no-code'> {
  if (error === null) return 'signed-in';
  return isAuthPKCECodeVerifierMissingError(error) ? 'verifier-missing' : 'refused';
}

/** Where the browser goes next: `next` once signed in, otherwise sign-in with what to do. */
export function callbackDestination(outcome: CallbackOutcome, next: string): string {
  switch (outcome) {
    case 'signed-in': {
      return safeNextPath(next);
    }
    case 'verifier-missing': {
      return signInErrorPath('link-here', next);
    }
    case 'no-code':
    case 'refused': {
      return signInErrorPath('link-spent', next);
    }
    default: {
      return signInErrorPath('link-spent', next);
    }
  }
}
