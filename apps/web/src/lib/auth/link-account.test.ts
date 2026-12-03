import { describe, expect, it } from 'vitest';
import {
  LINK_SIGN_IN_MAX_AGE_SECONDS,
  freshEmailSignIn,
  maskEmail,
  unverifiedClaims,
} from './link-account.ts';

function base64Url(text: string): string {
  const bytes = new TextEncoder().encode(text);
  return btoa(String.fromCodePoint(...bytes))
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replaceAll('=', '');
}

function tokenWith(claims: unknown): string {
  return `${base64Url('{"alg":"ES256"}')}.${base64Url(JSON.stringify(claims))}.c2ln`;
}

const NOW = new Date('2026-12-04T10:00:00.000Z');
const nowSeconds = NOW.getTime() / 1000;

describe('unverifiedClaims', () => {
  it('reads the payload of a token, UTF-8 included', () => {
    expect(unverifiedClaims(tokenWith({ sub: 'u-1', email: 'zoë@example.com' }))).toStrictEqual({
      sub: 'u-1',
      email: 'zoë@example.com',
    });
  });

  it.each([
    ['no token', undefined],
    ['not three parts', 'abc'],
    ['an empty payload', 'a..c'],
    ['a payload that is not JSON', `${base64Url('{}')}.${base64Url('not json')}.c2ln`],
    ['a payload that is not an object', tokenWith(['a'])],
  ])('gives null for %s, never throwing', (_label, token) => {
    expect(unverifiedClaims(token)).toBeNull();
  });
});

describe('maskEmail', () => {
  it.each([
    ['owner@gmail.com', 'o•••@gmail.com'],
    ['o@example.com', 'o•••@example.com'],
    ['Zoë.Perera@mail.example', 'Z•••@mail.example'],
  ])("shows %s as %s: enough to know your own, not enough to read someone else's", (email, masked) => {
    expect(maskEmail(email)).toBe(masked);
  });

  it.each(['', 'no-at-sign', '@example.com', 'someone@'])('gives null for %j', (email) => {
    expect(maskEmail(email)).toBeNull();
  });
});

describe('freshEmailSignIn (the session an email link made, minutes ago)', () => {
  const otp = (secondsAgo: number) => ({ amr: [{ method: 'otp', timestamp: nowSeconds - secondsAgo }] });

  it('accepts an email-link session made just now, or up to the limit ago', () => {
    expect([
      freshEmailSignIn(otp(5), NOW),
      freshEmailSignIn(otp(LINK_SIGN_IN_MAX_AGE_SECONDS), NOW),
    ]).toStrictEqual([true, true]);
  });

  it('refuses one made longer ago than a link lives', () => {
    expect(freshEmailSignIn(otp(LINK_SIGN_IN_MAX_AGE_SECONDS + 1), NOW)).toBe(false);
  });

  it('allows a minute of clock difference with Auth, not more', () => {
    expect([freshEmailSignIn(otp(-60), NOW), freshEmailSignIn(otp(-61), NOW)]).toStrictEqual([true, false]);
  });

  it.each([
    ['a password sign-in', { amr: [{ method: 'password', timestamp: nowSeconds }] }],
    ['a passkey sign-in', { amr: [{ method: 'webauthn', timestamp: nowSeconds }] }],
    ['no amr at all', {}],
    ['an amr that is not a list', { amr: 'otp' }],
    ['a timestamp that is not a number', { amr: [{ method: 'otp', timestamp: 'now' }] }],
  ])('refuses %s: the session did not come from an email link', (_label, claims) => {
    expect(freshEmailSignIn(claims, NOW)).toBe(false);
  });

  it('accepts a fresh otp entry beside others', () => {
    const claims = {
      amr: [
        { method: 'password', timestamp: nowSeconds - 9000 },
        { method: 'otp', timestamp: nowSeconds - 30 },
      ],
    };
    expect(freshEmailSignIn(claims, NOW)).toBe(true);
  });
});
