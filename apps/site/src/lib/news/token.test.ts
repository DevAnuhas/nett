import { describe, expect, it } from 'vitest';
import { tokenFromQuery } from './token';

describe('tokenFromQuery', () => {
  it('hands on the token as the link carries it', () => {
    expect(tokenFromQuery('Zm9v.YmFy-_')).toBe('Zm9v.YmFy-_');
  });

  it.each([
    ['a missing token', undefined],
    ['a token given twice', ['a', 'b']],
    ['an empty token', ''],
    ['something far too long to be a token', 'x'.repeat(513)],
  ])('hands on nothing for %s', (_case, value) => {
    expect(tokenFromQuery(value)).toBe('');
  });

  it('takes the longest token there could be', () => {
    expect(tokenFromQuery('x'.repeat(512))).toHaveLength(512);
  });
});
