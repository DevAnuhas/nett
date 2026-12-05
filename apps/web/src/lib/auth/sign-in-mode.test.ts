import { describe, expect, it } from 'vitest';
import { CODE_LIFETIME_SECONDS } from './limits';
import { passkeyFailure, sendLimitMessage, signInErrorMessage } from './messages';
import { PASSKEY_OFFER_BODY } from './passkey-offer';
import { emailStepCopy, parseEmailCodes } from './sign-in-mode';

function allText(copy: ReturnType<typeof emailStepCopy>): string {
  return [copy.submit, copy.submitting, copy.passkeyHint, copy.sent?.title ?? '', copy.sent?.body ?? ''].join(
    ' ',
  );
}

describe('parseEmailCodes', () => {
  it('turns codes on only for the exact value "on"', () => {
    expect(parseEmailCodes('on')).toBe(true);
    for (const value of [undefined, '', 'off', 'On', 'ON', 'true', '1', ' on']) {
      expect(parseEmailCodes(value)).toBe(false);
    }
  });
});

describe('emailStepCopy', () => {
  it('with codes off never asks for a code, because the live email carries only a link', () => {
    const copy = emailStepCopy(false);
    expect(copy.offersHaveCode).toBe(false);
    expect(allText(copy)).not.toMatch(/code/iu);
    expect(copy.submit).toBe('Email me a sign-in link');
  });

  it('with codes off says how long the link works, from the same lifetime the hosted config uses', () => {
    const copy = emailStepCopy(false);
    expect(copy.sent?.body).toContain(`${CODE_LIFETIME_SECONDS / 60} minutes`);
    expect(copy.sent?.body).toMatch(/passkey/u);
  });

  it('with codes off shows a first-time Home Screen app user how to get a passkey there', () => {
    // A first-time user has no passkey yet: the link signs them in in the browser, where Nett
    // offers one, and that passkey then works in the Home Screen app.
    expect(emailStepCopy(false).sent?.body).toContain(
      'No passkey yet? Open the link, sign in in your browser, add the passkey Nett offers, then sign in here with it.',
    );
  });

  it('with codes on offers the code step and "I have a code"', () => {
    const copy = emailStepCopy(true);
    expect(copy.offersHaveCode).toBe(true);
    expect(copy.sent).toBeNull();
    expect(copy.submit).toBe('Email me a code');
  });
});

const NOW = new Date('2026-12-03T10:00:00.000Z');
const SOON = '2026-12-03T10:00:42.000Z';

function clock(instant: Date): string {
  return instant.toISOString().slice(11, 16);
}

/** Everything the sign-in screen and the app shell can say while the email carries only a link. */
function codesOffMessages(): (string | null)[] {
  const copy = emailStepCopy(false);
  return [
    copy.submit,
    copy.submitting,
    copy.passkeyHint,
    copy.sent?.title ?? '',
    copy.sent?.body ?? '',
    sendLimitMessage({ kind: 'address', retryAt: SOON }, NOW, clock, false),
    sendLimitMessage({ kind: 'address', retryAt: NOW.toISOString() }, NOW, clock, false),
    sendLimitMessage({ kind: 'hourly', retryAt: SOON, known: true }, NOW, clock, false),
    sendLimitMessage({ kind: 'hourly', retryAt: SOON, known: false }, NOW, clock, false),
    sendLimitMessage({ kind: 'requests', retryAt: SOON }, NOW, clock, false),
    signInErrorMessage('link'),
    signInErrorMessage('demo'),
    signInErrorMessage('anything'),
    passkeyFailure('AuthError', 'webauthn_verification_failed', false),
    passkeyFailure('AuthError', 'webauthn_challenge_expired', false),
    PASSKEY_OFFER_BODY,
  ];
}

describe('every sign-in message with codes off', () => {
  it('never mentions a code: the screen has no code step and the email no code', () => {
    expect(codesOffMessages().filter((m) => /code/iu.test(String(m)))).toStrictEqual([]);
  });

  it('points a refused resend and a missing passkey back to the link, and a spent link to a passkey', () => {
    expect([
      sendLimitMessage({ kind: 'address', retryAt: SOON }, NOW, clock, false),
      sendLimitMessage({ kind: 'address', retryAt: NOW.toISOString() }, NOW, clock, false),
      signInErrorMessage('link'),
      passkeyFailure('AuthError', 'webauthn_verification_failed', false),
    ]).toStrictEqual([
      'This address asked for a sign-in link, or signed in with one, a moment ago. If a link is on its way, use it; otherwise ask for a new one in 42 seconds.',
      'You can ask for a new link now.',
      'This link was already used or has expired. Links work once, for 15 minutes, and a mail app or link scanner may have opened this one before you. Sign in with a passkey, or ask for one new link: sign-in emails are limited each hour.',
      'No passkey worked for this site. Sign in with an email link, then add a passkey.',
    ]);
  });
});
