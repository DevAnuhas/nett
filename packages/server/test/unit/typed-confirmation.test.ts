import { describe, expect, it } from 'vitest';
import {
  DELETE_ACCOUNT_PHRASE,
  isDeleteAccountConfirmation,
  matchesTypedPhrase,
} from '../../src/typed-confirmation.ts';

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

describe('isDeleteAccountConfirmation', () => {
  it('is the phrase “delete my account”, by the same rule as every typed confirmation', () => {
    expect(DELETE_ACCOUNT_PHRASE).toBe('delete my account');
    expect(isDeleteAccountConfirmation('delete my account')).toBe(true);
    expect(isDeleteAccountConfirmation(' Delete  my Account ')).toBe(true);
  });

  it('refuses another phrase, nothing typed, and anything that is not text', () => {
    const refused: unknown[] = [
      'start over',
      'delete my',
      '',
      '   ',
      null,
      undefined,
      1,
      true,
      {},
      ['delete my account'],
    ];
    expect(refused.map((typed) => isDeleteAccountConfirmation(typed))).toStrictEqual(
      refused.map(() => false),
    );
  });
});
