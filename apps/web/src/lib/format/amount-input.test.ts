import { describe, expect, it } from 'vitest';
import { parseAmountInput } from './amount-input.ts';
import { COMMA_REFUSAL } from './number-input.ts';

describe('parseAmountInput', () => {
  it.each([
    ['1250', 125_000],
    ['1,250.00', 125_000],
    ['  850.5 ', 85_050],
    ['Rs 2,000', 200_000],
    ['0.01', 1],
  ])('accepts %j', (text, minor) => {
    expect(parseAmountInput(text, 'LKR')).toStrictEqual({ ok: true, minor });
  });

  it('treats an empty field as no value, not an error', () => {
    expect(parseAmountInput('   ', 'LKR')).toStrictEqual({ ok: true, minor: null });
  });

  it.each(['abc', '1.234', '1..2'])('explains %j', (text) => {
    const result = parseAmountInput(text, 'LKR');
    expect(result.ok).toBe(false);
    expect(result).toHaveProperty('error', 'Enter an amount like 1,250.00');
  });

  it.each(['2,5', '12,34', '1,00,000', ',5'])('says how to write %j: a dot for decimals', (text) => {
    expect(parseAmountInput(text, 'LKR')).toStrictEqual({ ok: false, error: COMMA_REFUSAL });
  });

  it('rejects negative amounts', () => {
    expect(parseAmountInput('-50', 'LKR')).toStrictEqual({
      ok: false,
      error: 'Enter the amount without a minus sign',
    });
  });

  it('respects zero-decimal currencies', () => {
    expect(parseAmountInput('1200', 'JPY')).toStrictEqual({ ok: true, minor: 1200 });
    expect(parseAmountInput('12.5', 'JPY').ok).toBe(false);
  });
});
