import { describe, expect, it } from 'vitest';
import type { AgentTokenView } from '@nett/server/contracts.ts';
import {
  DEFAULT_TOKEN_EXPIRY,
  TOKEN_EXPIRY_OPTIONS,
  expiryDays,
  lastUsedLine,
  parseTokenExpiry,
  tokenLine,
} from './token-expiry';

const ZONE = 'Asia/Colombo';
const TODAY = '2026-12-04';
// 10:00 in Colombo on 4 Dec.
const NOW = new Date('2026-12-04T04:30:00.000Z');

function token(over: Partial<AgentTokenView> = {}): AgentTokenView {
  return {
    id: '0b3f1c2e-0011-4000-8000-0000000000e1',
    name: 'Claude Code',
    scope: 'read',
    tokenPrefix: 'nett_pat_Zt8m',
    createdAt: '2026-11-01T10:00:00.000Z',
    lastUsedAt: null,
    expiresAt: null,
    revokedAt: null,
    ...over,
  };
}

const at = { now: NOW, today: TODAY, timeZone: ZONE };

describe('the expiry choices', () => {
  it('offers the app’s four, in its words, with Never first and the default', () => {
    expect(TOKEN_EXPIRY_OPTIONS.map((o) => [o.value, o.label])).toStrictEqual([
      ['never', 'Never'],
      ['30', 'After 30 days'],
      ['90', 'After 90 days'],
      ['365', 'After a year'],
    ]);
    expect(DEFAULT_TOKEN_EXPIRY).toBe('never');
  });

  it('turns each choice into the days the server takes, Never into none', () => {
    expect(TOKEN_EXPIRY_OPTIONS.map((o) => expiryDays(o.value))).toStrictEqual([null, 30, 90, 365]);
  });

  it('reads back only the values it offers', () => {
    expect(parseTokenExpiry('90')).toBe('90');
    expect(parseTokenExpiry('never')).toBe('never');
    for (const bad of ['', '7', '366', 'Never', ' 30', '30 ']) expect(parseTokenExpiry(bad)).toBeNull();
  });
});

describe('tokenLine', () => {
  it('says a token that never expires and was never used, as before', () => {
    expect(tokenLine(token(), at)).toBe('Not used yet. Token nett_pat_Zt8m…');
  });

  it('adds the day a token stops working', () => {
    expect(tokenLine(token({ expiresAt: '2027-01-03T04:30:00.000Z' }), at)).toBe(
      'Not used yet. Token nett_pat_Zt8m… Expires 3 Jan 2027.',
    );
    expect(tokenLine(token({ expiresAt: '2026-12-20T04:30:00.000Z' }), at)).toBe(
      'Not used yet. Token nett_pat_Zt8m… Expires 20 Dec.',
    );
  });

  it('dates the expiry in the owner’s time zone, not UTC', () => {
    // 20:00 UTC on 2 Jan is 1:30 AM on 3 Jan in Colombo.
    expect(tokenLine(token({ expiresAt: '2027-01-02T20:00:00.000Z' }), at)).toContain('Expires 3 Jan 2027.');
  });

  it('says Expired from the moment it stops working', () => {
    expect(tokenLine(token({ expiresAt: NOW.toISOString() }), at)).toBe(
      'Not used yet. Token nett_pat_Zt8m… Expired.',
    );
    expect(tokenLine(token({ expiresAt: '2026-11-30T00:00:00.000Z' }), at)).toContain('Expired.');
    expect(tokenLine(token({ expiresAt: new Date(NOW.getTime() + 1000).toISOString() }), at)).toContain(
      'Expires 4 Dec.',
    );
  });

  it('keeps the last use, dated locally', () => {
    // 19:00 UTC on 3 Dec is 12:30 AM on 4 Dec in Colombo.
    expect(tokenLine(token({ lastUsedAt: '2026-12-03T19:00:00.000Z' }), at)).toBe(
      'Last used 4 Dec. Token nett_pat_Zt8m…',
    );
  });
});

describe('lastUsedLine', () => {
  it('says when, or that it has not been used', () => {
    expect(lastUsedLine(null, TODAY, ZONE)).toBe('Not used yet');
    expect(lastUsedLine('2026-12-01T22:04:51+05:30', TODAY, ZONE)).toBe('Last used 1 Dec');
  });
});
