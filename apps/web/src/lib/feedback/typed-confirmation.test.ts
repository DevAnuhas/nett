import { describe, expect, it } from 'vitest';
import { matchesTypedPhrase } from './typed-confirmation';

describe('matchesTypedPhrase', () => {
  it('accepts the phrase exactly', () => {
    expect(matchesTypedPhrase('start over', 'start over')).toBe(true);
  });

  it('forgives case, outer spaces and repeated spaces (phone keyboards)', () => {
    expect(matchesTypedPhrase('  Start  Over ', 'start over')).toBe(true);
    expect(matchesTypedPhrase('START OVER', 'Start over')).toBe(true);
  });

  it('refuses a partial, a longer or a different phrase', () => {
    expect(matchesTypedPhrase('start', 'start over')).toBe(false);
    expect(matchesTypedPhrase('start over now', 'start over')).toBe(false);
    expect(matchesTypedPhrase('startover', 'start over')).toBe(false);
  });

  it('never matches an empty phrase, so a missing phrase cannot be confirmed by typing nothing', () => {
    expect(matchesTypedPhrase('', '')).toBe(false);
    expect(matchesTypedPhrase('   ', ' ')).toBe(false);
  });
});
