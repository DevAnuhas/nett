import { array, assert, property, stringMatching } from 'fast-check';
import { describe, expect, it } from 'vitest';
import { knownSenders } from '@nett/core/parsers/index.ts';
import { senderPattern, senderRegExp } from './senders';

describe('senderPattern', () => {
  it('anchors every plug-in sender id in one case-insensitive alternation', () => {
    expect(senderPattern(['COMBANK', 'SAMPATHTXN'])).toBe('(?i)^(COMBANK|SAMPATHTXN)$');
  });

  it('matches every registered bank sender, in any case', () => {
    const re = senderRegExp(knownSenders());
    for (const sender of knownSenders()) {
      expect(re.test(sender)).toBe(true);
      expect(re.test(sender.toLowerCase())).toBe(true);
    }
  });

  it('refuses look-alikes: prefixes, suffixes and phone numbers', () => {
    const re = senderRegExp(['COMBANK']);
    expect(re.test('COMBANK2')).toBe(false);
    expect(re.test('XCOMBANK')).toBe(false);
    expect(re.test('+94770000000')).toBe(false);
    expect(re.test('')).toBe(false);
  });

  it('escapes regex characters so a sender id is matched literally', () => {
    const re = senderRegExp(['A.B', 'C+D']);
    expect(re.test('A.B')).toBe(true);
    expect(re.test('AxB')).toBe(false);
    expect(re.test('C+D')).toBe(true);
    expect(re.test('CCD')).toBe(false);
  });

  it('drops duplicates and blanks, and throws with nothing to match', () => {
    expect(senderPattern(['COMBANK', 'combank', ' ', 'COMBANK'])).toBe('(?i)^(COMBANK)$');
    expect(() => senderPattern([])).toThrow(RangeError);
  });

  it('matches exactly the listed ids for any printable sender list', () => {
    const id = stringMatching(/^[!-~]{1,16}$/u);
    assert(
      property(array(id, { minLength: 1, maxLength: 5 }), id, (ids, probe) => {
        const re = senderRegExp(ids);
        const listed = ids.some((x) => x.toUpperCase() === probe.toUpperCase());
        expect(re.test(probe)).toBe(listed);
      }),
    );
  });
});
