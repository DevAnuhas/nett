/**
 * The typed confirmation, in one place for the web's ConfirmSheet, the web's Start over action and
 * the app API's Start over: case and spacing are forgiven, the words must match.
 */
import { describe, expect, it } from 'vitest';
import {
  DELETE_ACCOUNT_PHRASE,
  START_OVER_PHRASE,
  isDeleteAccountConfirmation,
  isStartOverConfirmation,
  matchesTypedPhrase,
} from '../src/typed-phrase.ts';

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

  it('decides what people type on a phone, and what they should not get away with', () => {
    const typed = [
      'start over',
      'Start over',
      '  Start  Over ',
      'START OVER',
      'start over\n',
      'start\tover',
      'start over',
      'start over',
      'start',
      'start over now',
      'startover',
      'start over.',
      'stärt over',
      '',
      '   ',
    ];
    expect(typed.filter((t) => matchesTypedPhrase(t, START_OVER_PHRASE))).toStrictEqual([
      'start over',
      'Start over',
      '  Start  Over ',
      'START OVER',
      'start over\n',
      'start\tover',
      'start over',
      'start over',
    ]);
  });
});

describe('isStartOverConfirmation', () => {
  it('asks for the owner’s words', () => {
    expect(START_OVER_PHRASE).toBe('start over');
  });

  it.each(['start over', 'Start over', ' START OVER ', 'start  over', '\tstart\nover '])(
    'accepts %j',
    (typed) => {
      expect(isStartOverConfirmation(typed)).toBe(true);
    },
  );

  it.each(['', 'start', 'startover', 'start over now', 'yes', null, undefined, 42, true, ['start over']])(
    'refuses %j',
    (typed) => {
      expect(isStartOverConfirmation(typed)).toBe(false);
    },
  );

  it('refuses an object carrying the phrase', () => {
    expect(isStartOverConfirmation({ typed: 'start over' })).toBe(false);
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
