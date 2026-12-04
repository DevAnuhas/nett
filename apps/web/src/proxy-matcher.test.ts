import { describe, expect, it } from 'vitest';
import { config } from './proxy';

/** The proxy (session refresh, sign-in redirect) runs only where Next's matcher says. */
function runsOn(pathname: string): boolean {
  return config.matcher.some((pattern) => new RegExp(`^${pattern}$`, 'u').test(pathname));
}

describe('proxy matcher', () => {
  it.each(['/', '/settings', '/questions', '/sign-in', '/auth/confirm'])('covers app route %s', (path) => {
    expect(runsOn(path)).toBe(true);
  });

  it.each([
    '/institutions/combank.svg',
    '/institutions/boc.png',
    '/shortcuts/nett-v3.shortcut',
    '/icons/icon-192.png',
    '/_next/static/chunks/app.js',
    '/sw.js',
    '/api/cron/tick',
  ])('leaves public file %s alone (no redirect to sign-in)', (path) => {
    expect(runsOn(path)).toBe(false);
  });
});
