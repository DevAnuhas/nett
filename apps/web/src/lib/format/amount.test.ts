import { describe, expect, it } from 'vitest';
import { assert, constantFrom, integer, property } from 'fast-check';
import { formatMoney, MINUS } from '@nett/core/money.ts';
import { amountParts, amountTone } from './amount.ts';

describe('amountParts', () => {
  it('splits a positive LKR amount', () => {
    expect(amountParts({ minor: 345_000, currency: 'LKR' })).toStrictEqual({
      sign: '',
      symbol: 'Rs ',
      integer: '3,450',
      fraction: '.00',
    });
  });

  it('uses the true minus sign for money out', () => {
    expect(amountParts({ minor: -125_000, currency: 'LKR' })).toStrictEqual({
      sign: MINUS,
      symbol: 'Rs ',
      integer: '1,250',
      fraction: '.00',
    });
  });

  it('adds a plus only when asked', () => {
    expect(amountParts({ minor: 500_000, currency: 'LKR' }, 'always').sign).toBe('+');
    expect(amountParts({ minor: 500_000, currency: 'LKR' }, 'auto').sign).toBe('');
  });

  it('drops the sign for absolute display', () => {
    expect(amountParts({ minor: -500_000, currency: 'LKR' }, 'never').sign).toBe('');
  });

  it('never signs zero', () => {
    expect(amountParts({ minor: 0, currency: 'LKR' }, 'always')).toStrictEqual({
      sign: '',
      symbol: 'Rs ',
      integer: '0',
      fraction: '.00',
    });
  });

  it('handles zero-decimal currencies without a fraction', () => {
    expect(amountParts({ minor: -1200, currency: 'JPY' })).toStrictEqual({
      sign: MINUS,
      symbol: 'JPY ',
      integer: '1,200',
      fraction: '',
    });
  });

  it('handles symbols glued to the number', () => {
    expect(amountParts({ minor: 350, currency: 'USD' })).toStrictEqual({
      sign: '',
      symbol: '$',
      integer: '3',
      fraction: '.50',
    });
  });

  it('handles three-decimal currencies', () => {
    expect(amountParts({ minor: 1_234_567, currency: 'KWD' }).fraction).toBe('.567');
  });

  it('always reassembles to exactly formatMoney', () => {
    assert(
      property(
        integer({ min: -Number.MAX_SAFE_INTEGER, max: Number.MAX_SAFE_INTEGER }),
        constantFrom('LKR', 'USD', 'JPY', 'KWD', 'EUR', 'XAF'),
        constantFrom('auto', 'always', 'never'),
        (minor, currency, sign: 'auto' | 'always' | 'never') => {
          const p = amountParts({ minor, currency }, sign);
          expect(`${p.sign}${p.symbol}${p.integer}${p.fraction}`).toBe(
            formatMoney({ minor, currency }, { sign }),
          );
        },
      ),
    );
  });
});

describe('amountTone', () => {
  it('colours money in only when the sign is shown', () => {
    expect(amountTone({ minor: 100, currency: 'LKR' }, 'always', 'auto')).toBe('positive');
    expect(amountTone({ minor: 100, currency: 'LKR' }, 'auto', 'auto')).toBe('neutral');
  });

  it('never colours money out red', () => {
    expect(amountTone({ minor: -100, currency: 'LKR' }, 'always', 'auto')).toBe('neutral');
  });

  it('keeps zero neutral', () => {
    expect(amountTone({ minor: 0, currency: 'LKR' }, 'always', 'auto')).toBe('neutral');
  });

  it('respects an explicit tone', () => {
    expect(amountTone({ minor: -100, currency: 'LKR' }, 'auto', 'attention')).toBe('attention');
    expect(amountTone({ minor: 100, currency: 'LKR' }, 'always', 'neutral')).toBe('neutral');
  });
});
