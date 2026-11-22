import { describe, expect, it } from 'vitest';
import { magicLinkFailure, passkeyFailure, signInErrorMessage } from './messages.ts';

describe('signInErrorMessage', () => {
  it('stays quiet without an error', () => {
    expect(signInErrorMessage(null)).toBeNull();
    expect(signInErrorMessage('')).toBeNull();
  });

  it('explains expired links', () => {
    expect(signInErrorMessage('link')).toMatch(/expired or was already used/u);
  });

  it('never reflects arbitrary query text', () => {
    expect(signInErrorMessage('<script>alert(1)</script>')).toBe('Sign-in did not work. Try again.');
  });
});

describe('magicLinkFailure', () => {
  it('recognises rate limits by status or code', () => {
    expect(magicLinkFailure(429, 'over_request_rate_limit')).toMatch(/Too many/u);
    expect(magicLinkFailure(400, 'over_email_send_rate_limit')).toMatch(/Too many/u);
  });

  it('points at the address when it is invalid', () => {
    expect(magicLinkFailure(400, 'email_address_invalid')).toBe('Check the email address.');
  });

  it('has a calm fallback', () => {
    expect(magicLinkFailure(500, 'unexpected_failure')).toBe(
      'The email could not be sent. Try again in a moment.',
    );
  });
});

describe('passkeyFailure', () => {
  it('says nothing when the person cancels', () => {
    expect(passkeyFailure('NotAllowedError', 'unknown')).toBeNull();
    expect(passkeyFailure(undefined, 'ERROR_CEREMONY_ABORTED')).toBeNull();
  });

  it('explains an expired challenge and a missing passkey', () => {
    expect(passkeyFailure('AuthError', 'webauthn_challenge_expired')).toMatch(/took too long/u);
    expect(passkeyFailure('AuthError', 'webauthn_verification_failed')).toMatch(/email link/u);
  });
});
