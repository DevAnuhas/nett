import { describe, expect, it } from 'vitest';
import { ruleOrigin, ruleUndone, ruleUsage } from './rule.ts';

const ZONE = 'Asia/Colombo';

describe('ruleUsage', () => {
  it('says when a rule has not been used', () => {
    expect(ruleUsage({ hitCount: 0, lastHitAt: null }, '2026-12-02', ZONE)).toBe('Not used yet');
  });

  it('counts and dates its use', () => {
    expect(ruleUsage({ hitCount: 1, lastHitAt: '2026-11-30T09:02:00+05:30' }, '2026-12-02', ZONE)).toBe(
      'Filed 1 transaction, last on 30 Nov',
    );
    expect(ruleUsage({ hitCount: 23, lastHitAt: '2025-12-30T09:02:00+05:30' }, '2026-12-02', ZONE)).toBe(
      'Filed 23 transactions, last on 30 Dec 2025',
    );
  });
});

describe('ruleOrigin', () => {
  it('names where the rule came from', () => {
    expect(
      ruleOrigin({ createdVia: 'agent', createdAt: '2026-08-29T08:15:00+05:30' }, '2026-12-02', ZONE),
    ).toBe('Added by your agent, 29 Aug');
  });
});

describe('ruleUndone', () => {
  it('dates when a rule was undone, with the year when it is not this one', () => {
    expect(ruleUndone({ undoneAt: '2026-10-30T09:00:00.000Z' }, '2026-12-02', ZONE)).toBe('Undone 30 Oct');
    expect(ruleUndone({ undoneAt: '2025-10-30T09:00:00.000Z' }, '2026-12-02', ZONE)).toBe(
      'Undone 30 Oct 2025',
    );
  });

  it('says only Undone when the day is not known', () => {
    expect(ruleUndone({ undoneAt: null }, '2026-12-02', ZONE)).toBe('Undone');
  });
});

describe('rule dates on the owner’s calendar', () => {
  it('dates an instant by the owner’s day, not the UTC date', () => {
    // 19:00 UTC on 29 Oct is 00:30 on 30 Oct in Colombo.
    const instant = '2026-10-29T19:00:00.000Z';
    expect([
      ruleUndone({ undoneAt: instant }, '2026-12-02', ZONE),
      ruleUsage({ hitCount: 2, lastHitAt: instant }, '2026-12-02', ZONE),
      ruleOrigin({ createdVia: 'manual', createdAt: instant }, '2026-12-02', ZONE),
    ]).toStrictEqual(['Undone 30 Oct', 'Filed 2 transactions, last on 30 Oct', 'Written by you, 30 Oct']);
  });
});
