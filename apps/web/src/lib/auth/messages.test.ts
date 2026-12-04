import { describe, expect, it } from 'vitest';
import {
  codeRejectedMessage,
  passkeyFailure,
  sendFailureMessage,
  sendLimitMessage,
  signInErrorMessage,
  verifyLimitMessage,
} from './messages.ts';

const NOW = new Date('2026-12-03T10:00:00.000Z');
/** A fixed clock face, as the browser's Intl formatter would give in its own zone. */
const clock = (instant: Date) =>
  `${instant.getUTCHours()}:${String(instant.getUTCMinutes()).padStart(2, '0')} UTC`;

describe('signInErrorMessage', () => {
  it('stays quiet without an error', () => {
    expect(signInErrorMessage(null)).toBeNull();
    expect(signInErrorMessage('')).toBeNull();
  });

  it('says a PKCE link opened in another browser cannot finish, and what works instead', () => {
    expect(signInErrorMessage('link-here')).toBe(
      "This link was opened in a different browser from the one that asked for it, so it can't finish here. Sign in with a passkey, or ask for one new link: new links work in any browser.",
    );
  });

  it('says what spends a link, then a passkey, then one new link and why only one', () => {
    expect(signInErrorMessage('link-spent')).toBe(
      'This link was already used or has expired. Links work once, for 15 minutes, and a mail app or link scanner may have opened this one before you. Sign in with a passkey, or ask for one new link: sign-in emails are limited each hour.',
    );
  });

  it('says plainly when sign-in could not be reached, so the link did not sign anyone in', () => {
    expect(signInErrorMessage('link-unavailable')).toBe(
      "nett couldn't reach sign-in just now, so this link didn't sign you in. Wait a minute, then sign in with a passkey, or ask for one new link.",
    );
  });

  it.each(['link', 'link-here', 'link-spent', 'link-unavailable'])(
    '%s offers a passkey before one new link, and never sends anyone to Safari',
    (code) => {
      const words = String(signInErrorMessage(code));
      expect({
        passkeyFirst: words.indexOf('Sign in with a passkey') < words.indexOf('ask for one new link'),
        oneLinkOnly: /ask for a new|ask for another/iu.test(words),
        safari: /safari/iu.test(words),
      }).toStrictEqual({ passkeyFirst: true, oneLinkOnly: false, safari: false });
    },
  );

  it('reads the old ?error=link as a spent link', () => {
    expect(signInErrorMessage('link')).toBe(signInErrorMessage('link-spent'));
  });

  it('never reflects arbitrary query text', () => {
    expect(signInErrorMessage('<script>alert(1)</script>')).toBe('Sign-in did not work. Try again.');
  });
});

describe('sendLimitMessage', () => {
  it('counts the real seconds down for the same address, then says it is time', () => {
    const limit = { kind: 'address', retryAt: '2026-12-03T10:00:42.000Z' } as const;
    expect([
      sendLimitMessage(limit, NOW, clock, true),
      sendLimitMessage(limit, new Date('2026-12-03T10:00:41.000Z'), clock, true),
      sendLimitMessage(limit, new Date('2026-12-03T10:00:42.000Z'), clock, true),
    ]).toStrictEqual([
      'This address asked for a code, or signed in, a moment ago. If you have the code, use it with "I have a code"; otherwise ask for another in 42 seconds.',
      'This address asked for a code, or signed in, a moment ago. If you have the code, use it with "I have a code"; otherwise ask for another in 1 second.',
      'You can ask for a new code now.',
    ]);
  });

  it('names the time for the hourly limit, and says "within the hour" when the log knew nothing', () => {
    expect([
      sendLimitMessage(
        { kind: 'hourly', retryAt: '2026-12-03T10:30:00.000Z', known: true },
        NOW,
        clock,
        true,
      ),
      sendLimitMessage(
        { kind: 'hourly', retryAt: '2026-12-03T11:00:00.000Z', known: false },
        NOW,
        clock,
        false,
      ),
    ]).toStrictEqual([
      'nett can only send a few sign-in emails an hour right now. Try again after 10:30 UTC, or use a passkey.',
      'nett can only send a few sign-in emails an hour right now. Try again within the hour (by 11:00 UTC), or use a passkey.',
    ]);
  });

  it('never says "wait a minute": too many requests counts its seconds', () => {
    expect(
      sendLimitMessage({ kind: 'requests', retryAt: '2026-12-03T10:00:10.000Z' }, NOW, clock, true),
    ).toBe('Too many tries from here just now. Try again in 10 seconds.');
  });
});

describe('sendFailureMessage', () => {
  it.each([
    ['bad_email', 'Check the email address.'],
    ['not_allowed', 'This email cannot sign in here.'],
    ['other', 'The email could not be sent. Try again in a moment.'],
  ] as const)('%s', (kind, message) => {
    expect(sendFailureMessage(kind)).toBe(message);
  });
});

describe('codeRejectedMessage', () => {
  it('says wrong, expired, or either, from when this screen sent the code', () => {
    expect([
      codeRejectedMessage(new Date('2026-12-03T09:58:00.000Z'), NOW),
      codeRejectedMessage(new Date('2026-12-03T09:40:00.000Z'), NOW),
      codeRejectedMessage(null, NOW),
    ]).toStrictEqual([
      'That code is not right. Check the latest email from nett and try again.',
      'That code has expired. Send a new code.',
      'That code did not work. It may be mistyped or more than 15 minutes old: check it, or send a new code.',
    ]);
  });
});

describe('verifyLimitMessage', () => {
  it('says when the next try works', () => {
    expect([
      verifyLimitMessage(new Date('2026-12-03T10:00:10.000Z'), NOW),
      verifyLimitMessage(NOW, NOW),
    ]).toStrictEqual(['Too many tries. Try again in 10 seconds.', 'You can try the code again now.']);
  });
});

describe('passkeyFailure', () => {
  it('says nothing when the person cancels', () => {
    expect(passkeyFailure('NotAllowedError', 'unknown', true)).toBeNull();
    expect(passkeyFailure(undefined, 'ERROR_CEREMONY_ABORTED', false)).toBeNull();
  });

  it('explains an expired challenge and a missing passkey, naming the email sign-in there is', () => {
    expect(passkeyFailure('AuthError', 'webauthn_challenge_expired', true)).toMatch(/took too long/u);
    expect(passkeyFailure('AuthError', 'webauthn_verification_failed', true)).toMatch(/email code/u);
    expect(passkeyFailure('AuthError', 'webauthn_verification_failed', false)).toMatch(/email link/u);
  });

  it('blames the browser, not a missing passkey, where passkeys cannot work at this address (D-104)', () => {
    expect([
      passkeyFailure('SecurityError', undefined, true, 'unknown'),
      passkeyFailure('SecurityError', undefined, false, 'none'),
      passkeyFailure('NotAllowedError', undefined, true, 'none'),
      passkeyFailure('AuthError', 'webauthn_verification_failed', true, 'related'),
    ]).toStrictEqual([
      "This browser can't use your passkey at this address yet. Sign in with an email code instead.",
      "This browser can't use your passkey at this address yet. Sign in with an email link instead.",
      null,
      'No passkey worked for this site. Sign in with an email code, then add a passkey.',
    ]);
  });
});
