import { describe, expect, it } from 'vitest';
import { isPublicPath, safeNextPath, signInPath } from './paths.ts';

describe('isPublicPath', () => {
  it.each(['/sign-in', '/auth/callback', '/offline', '/dev/design'])('lets %s through', (path) => {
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
