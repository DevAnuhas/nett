import { describe, expect, it } from 'vitest';
import {
  isPublicPath,
  parseEmailOtpType,
  requestOrigin,
  safeNextPath,
  signInErrorPath,
  signInPath,
} from './paths.ts';

describe('isPublicPath', () => {
  it.each([
    '/sign-in',
    '/auth/callback',
    '/offline',
    '/dev/design',
    '/shortcuts/nett-v1.shortcut',
    '/institutions/combank.svg',
  ])('lets %s through', (path) => {
    expect(isPublicPath(path)).toBe(true);
  });

  it.each(['/', '/timeline', '/import/abc', '/sign-inx', '/devtools', '/authz'])('protects %s', (path) => {
    expect(isPublicPath(path)).toBe(false);
  });
});

describe('safeNextPath', () => {
  it('keeps same-site paths with queries', () => {
    expect(safeNextPath('/timeline?t=abc')).toBe('/timeline?t=abc');
  });

  it.each([
    'https://evil.example/',
    '//evil.example',
    String.raw`/\evil.example`,
    'data:text/html,hello',
    'timeline',
    '/\u0000x',
  ])('refuses %j', (value) => {
    expect(safeNextPath(value)).toBe('/');
  });

  it('never loops back into auth pages', () => {
    expect(safeNextPath('/sign-in')).toBe('/');
    expect(safeNextPath('/auth/callback?code=x')).toBe('/');
  });

  it('defaults to home', () => {
    expect(safeNextPath(null)).toBe('/');
    expect(safeNextPath('')).toBe('/');
  });
});

describe('signInPath', () => {
  it('carries the destination', () => {
    expect(signInPath('/import/abc?x=1')).toBe('/sign-in?next=%2Fimport%2Fabc%3Fx%3D1');
  });

  it('omits next for home', () => {
    expect(signInPath('/')).toBe('/sign-in');
  });
});

describe('signInErrorPath', () => {
  it('names the error and keeps where the person was going', () => {
    expect(signInErrorPath('link-spent', '/import/abc?x=1')).toBe(
      '/sign-in?next=%2Fimport%2Fabc%3Fx%3D1&error=link-spent',
    );
  });

  it('omits next for home, and never keeps an unsafe one', () => {
    expect([signInErrorPath('link-here', '/'), signInErrorPath('link-here', '//evil.example')]).toStrictEqual(
      ['/sign-in?error=link-here', '/sign-in?error=link-here'],
    );
  });
});

describe('parseEmailOtpType', () => {
  it('accepts the email link types Supabase sends', () => {
    expect(parseEmailOtpType('magiclink')).toBe('magiclink');
    expect(parseEmailOtpType('recovery')).toBe('recovery');
  });

  it('refuses anything else', () => {
    expect(parseEmailOtpType('sms')).toBeNull();
    expect(parseEmailOtpType(null)).toBeNull();
  });
});

describe('requestOrigin', () => {
  it('prefers the configured app URL', () => {
    expect(requestOrigin('https://nett-ledger.vercel.app/', 'evil.example', 'https')).toBe(
      'https://nett-ledger.vercel.app',
    );
  });

  it('uses the forwarded host and scheme otherwise', () => {
    expect(requestOrigin(undefined, 'localhost:3217', 'http')).toBe('http://localhost:3217');
  });

  it('refuses a malformed host header', () => {
    expect(requestOrigin(undefined, 'evil.example/@x', 'https')).toBe('https://localhost:3000');
    expect(requestOrigin(undefined, 'a.example', 'javascript')).toBe('https://a.example');
  });
});

describe('oauth consent round trip', () => {
  it('needs a session, and sign-in returns to the same consent request', () => {
    const consent = '/oauth/consent?authorization_id=auth_7Kq2Lm9X';
    expect(isPublicPath('/oauth/consent')).toBe(false);
    expect(safeNextPath(consent)).toBe(consent);
    expect(signInPath(consent)).toContain(encodeURIComponent(consent));
  });
});
