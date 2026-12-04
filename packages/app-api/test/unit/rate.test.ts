/** Rate limit arithmetic (the counter itself is tested against Postgres in test/db). */
import { describe, expect, it } from 'vitest';
import { APP_LIMITS } from '../../src/limits.ts';
import { isFirstRefusal, overLimit, rateMinute, retryAfterSeconds } from '../../src/rate.ts';

describe('rateMinute', () => {
  it('floors to the clock minute', () => {
    expect(rateMinute(new Date('2026-12-04T10:15:59.999Z')).toISOString()).toBe('2026-12-04T10:15:00.000Z');
    expect(rateMinute(new Date('2026-12-04T10:15:00.000Z')).toISOString()).toBe('2026-12-04T10:15:00.000Z');
  });
});

describe('retryAfterSeconds', () => {
  it('counts whole seconds to the next minute, never 0', () => {
    expect(retryAfterSeconds(new Date('2026-12-04T10:15:00.000Z'))).toBe(60);
    expect(retryAfterSeconds(new Date('2026-12-04T10:15:00.001Z'))).toBe(60);
    expect(retryAfterSeconds(new Date('2026-12-04T10:15:30.000Z'))).toBe(30);
    expect(retryAfterSeconds(new Date('2026-12-04T10:15:59.999Z'))).toBe(1);
  });
});

describe('overLimit', () => {
  const { requestsPerMinute: R, writesPerMinute: W } = APP_LIMITS;

  it('lets the 120th request and the 20th write through', () => {
    expect(overLimit({ requests: R, writes: W }, true)).toBeNull();
  });

  it('refuses the 121st request, read or write', () => {
    expect(overLimit({ requests: R + 1, writes: 0 }, false)).toBe('requests');
    expect(overLimit({ requests: R + 1, writes: 1 }, true)).toBe('requests');
  });

  it('refuses the 21st write but not a read in the same minute', () => {
    expect(overLimit({ requests: W + 1, writes: W + 1 }, true)).toBe('writes');
    expect(overLimit({ requests: W + 2, writes: W + 1 }, false)).toBeNull();
  });

  it('audits only the first refusal of a window', () => {
    expect(isFirstRefusal({ requests: R + 1, writes: 0 }, false)).toBe(true);
    expect(isFirstRefusal({ requests: R + 2, writes: 0 }, false)).toBe(false);
    expect(isFirstRefusal({ requests: 30, writes: W + 1 }, true)).toBe(true);
    expect(isFirstRefusal({ requests: 31, writes: W + 2 }, true)).toBe(false);
    expect(isFirstRefusal({ requests: 10, writes: 1 }, true)).toBe(false);
  });

  it('has the contract limits', () => {
    expect(APP_LIMITS).toStrictEqual({
      maxFileBodyBytes: 7_500_000,
      maxJsonBodyBytes: 65_536,
      maxFileBytes: 5_250_000,
      requestsPerMinute: 120,
      writesPerMinute: 20,
      resetsPerHour: 3,
    });
  });
});
