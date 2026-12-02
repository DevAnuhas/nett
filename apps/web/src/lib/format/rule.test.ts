import { describe, expect, it } from 'vitest';
import { ruleOrigin, ruleUsage } from './rule.ts';

describe('ruleUsage', () => {
  it('says when a rule has not been used', () => {
    expect(ruleUsage({ hitCount: 0, lastHitAt: null }, '2026-12-02')).toBe('Not used yet');
  });

  it('counts and dates its use', () => {
    expect(ruleUsage({ hitCount: 1, lastHitAt: '2026-11-30T09:02:00+05:30' }, '2026-12-02')).toBe(
      'Filed 1 transaction, last on 30 Nov',
    );
    expect(ruleUsage({ hitCount: 23, lastHitAt: '2025-12-30T09:02:00+05:30' }, '2026-12-02')).toBe(
      'Filed 23 transactions, last on 30 Dec 2025',
    );
  });
});

describe('ruleOrigin', () => {
  it('names where the rule came from', () => {
    expect(ruleOrigin({ createdVia: 'agent', createdAt: '2026-08-29T08:15:00+05:30' }, '2026-12-02')).toBe(
      'Added by your agent, 29 Aug',
    );
  });
});
