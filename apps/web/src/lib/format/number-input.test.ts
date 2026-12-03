import { describe, expect, it } from 'vitest';
import { COMMA_REFUSAL, commaRefusal } from './number-input.ts';

describe('commaRefusal', () => {
  it.each(['2,5', '35,4554', '1,00,000', ',5', '1,'])('explains %j', (text) => {
    expect(commaRefusal(text)).toBe(COMMA_REFUSAL);
  });

  it.each(['', '2.5', '1,234.50', '100,000', 'abc'])('says nothing about %j', (text) => {
    expect(commaRefusal(text)).toBeNull();
  });
});
