import { describe, expect, it } from 'vitest';
import { notNowHolds, notNowUntil, sessionIdOf } from './passkey-offer.ts';

function part(value: unknown): string {
  return btoa(JSON.stringify(value)).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
}

function token(claims: Record<string, unknown>): string {
  return `${part({ alg: 'ES256' })}.${part(claims)}.signature`;
}

describe('sessionIdOf', () => {
  it('reads the session id claim', () => {
    expect(sessionIdOf(token({ sub: 'u', session_id: 'b3f1c2e0-0000-4000-8000-000000000001' }))).toBe(
      'b3f1c2e0-0000-4000-8000-000000000001',
    );
  });

  it.each([
    [undefined],
    [null],
    [''],
    ['not-a-jwt'],
    ['a.###.c'],
    [token({ sub: 'u' })],
    [token({ session_id: 7 })],
  ])('is null for %j', (value) => {
    expect(sessionIdOf(value)).toBeNull();
  });
});

describe('not now', () => {
  const now = new Date('2026-12-03T10:00:00.000Z');

  it('holds for 30 days on this device, then the offer may return', () => {
    const stored = notNowUntil(now);
    expect([
      stored,
      notNowHolds(stored, now),
      notNowHolds(stored, new Date('2027-01-02T10:00:00.000Z')),
    ]).toStrictEqual(['2027-01-02T10:00:00.000Z', true, false]);
  });

  it('ignores nothing stored or a value it cannot read', () => {
    expect([notNowHolds(null, now), notNowHolds('soon', now)]).toStrictEqual([false, false]);
  });
});
