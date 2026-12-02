import { describe, expect, it } from 'vitest';
import { openCount } from './answered';

describe('openCount (the nav badge)', () => {
  it('counts the open questions the server listed, minus those answered on this page', () => {
    expect(openCount(['a', 'b', 'c'], new Set())).toBe(3);
    expect(openCount(['a', 'b', 'c'], new Set(['b']))).toBe(2);
  });

  it('never subtracts twice once the server stops listing an answered question', () => {
    expect(openCount(['a', 'c'], new Set(['b']))).toBe(2);
  });

  it('is zero when everything is answered', () => {
    expect(openCount(['a'], new Set(['a']))).toBe(0);
  });
});
