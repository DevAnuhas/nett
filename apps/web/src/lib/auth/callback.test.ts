import { describe, expect, it } from 'vitest';
import {
  AuthApiError,
  AuthPKCECodeVerifierMissingError,
  AuthRetryableFetchError,
} from '@supabase/supabase-js';
import { callbackDestination, exchangeOutcome } from './callback.ts';

describe('exchangeOutcome (/auth/callback, PKCE links sent before D-046 was amended)', () => {
  it('reads a clean exchange as signed in', () => {
    expect(exchangeOutcome(null)).toBe('signed-in');
  });

  it('reads a missing code verifier as a link opened in another browser', () => {
    expect(exchangeOutcome(new AuthPKCECodeVerifierMissingError())).toBe('verifier-missing');
  });

  it('reads Auth that could not be reached, or failed, as unavailable: nothing was refused', () => {
    expect([
      exchangeOutcome(new AuthRetryableFetchError('fetch failed', 0)),
      exchangeOutcome(new AuthApiError('upstream', 503, 'unexpected_failure')),
      exchangeOutcome(new AuthApiError('Request rate limit reached', 429, 'over_request_rate_limit')),
    ]).toStrictEqual(['unavailable', 'unavailable', 'unavailable']);
  });

  it('reads any other refusal (code used, expired, or not this one) as spent', () => {
    expect(exchangeOutcome(new AuthApiError('invalid flow state', 400, 'flow_state_not_found'))).toBe(
      'refused',
    );
  });
});

describe('callbackDestination', () => {
  it('continues to next once signed in', () => {
    expect(callbackDestination('signed-in', '/timeline?t=1')).toBe('/timeline?t=1');
  });

  it.each([
    ['verifier-missing', '/sign-in?next=%2Ftimeline&error=link-here'],
    ['refused', '/sign-in?next=%2Ftimeline&error=link-spent'],
    ['no-code', '/sign-in?next=%2Ftimeline&error=link-spent'],
    ['unavailable', '/sign-in?next=%2Ftimeline&error=link-unavailable'],
  ] as const)('sends %s to sign-in with its message, keeping next', (outcome, path) => {
    expect(callbackDestination(outcome, '/timeline')).toBe(path);
  });

  it('drops next when it is home', () => {
    expect(callbackDestination('no-code', '/')).toBe('/sign-in?error=link-spent');
  });
});
