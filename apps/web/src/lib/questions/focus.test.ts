import { describe, expect, it } from 'vitest';
import { focusParam, needsWiderQueue } from './focus';

const Q = '0b3f1c2e-0005-4000-8000-000000000007';

describe('focusParam (?q= from notifications and agents)', () => {
  it('accepts one question id', () => {
    expect(focusParam(Q)).toBe(Q);
    expect(focusParam(Q.toUpperCase())).toBe(Q);
  });

  it('ignores anything that is not exactly one id', () => {
    expect(focusParam()).toBeNull();
    expect(focusParam('')).toBeNull();
    expect(focusParam('not-a-question')).toBeNull();
    expect(focusParam([Q, Q])).toBeNull();
    expect(focusParam(`${Q}x`)).toBeNull();
  });
});

describe('needsWiderQueue', () => {
  it('re-reads only when the linked question may sit past a full first page', () => {
    expect(needsWiderQueue(['a', 'b'], 'z', 2)).toBe(true);
  });

  it('does not when the link is already there, the page is not full, or there is no link', () => {
    expect(needsWiderQueue(['a', 'z'], 'z', 2)).toBe(false);
    expect(needsWiderQueue(['a'], 'z', 2)).toBe(false);
    expect(needsWiderQueue(['a', 'b'], null, 2)).toBe(false);
  });
});
