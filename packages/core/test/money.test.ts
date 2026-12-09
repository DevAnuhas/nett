import { describe, expect, it } from 'vitest';
import { array, assert, constantFrom, integer, property, stringMatching } from 'fast-check';
import {
  allocate,
  convertMinor,
  formatMoney,
  formatMoneyWhole,
  formatPlain,
  groupThousands,
  impliedRatePpm,
  MINUS,
  MoneyError,
  parseAmount,
  readDecimal,
  roundToWholeMajor,
  truncateToWholeMajor,
} from '../src/money.ts';

// A comma is read only as a thousands separator. Anything else with a comma is refused, never
// guessed: a decimal comma ('2,5', as some keypads type it) must not become 25.
describe('readDecimal', () => {
  it.each([
    ['1,234.50', '1234', '50'],
    ['1234.50', '1234', '50'],
    ['12,345,678.9', '12345678', '9'],
    ['100,000', '100000', ''],
    ['0.000001', '0', '000001'],
    [' 15 ', '15', ''],
  ])('reads %j as %s . %s', (text, whole, fraction) => {
    expect(readDecimal(text)).toStrictEqual({ ok: true, whole, fraction });
  });

  it.each([
    '2,5',
    '35,4554',
    '1,00,000',
    ',5',
    '1,',
    '1,2345',
    '1,234,56',
    '12,34.5',
    '1.2,3',
    '1234,567',
    '12345,678.9',
    '0,500',
    '0,123',
    '00,123',
    '0,000.5',
  ])('refuses %j: a comma that is not a thousands separator', (text) => {
    expect(readDecimal(text)).toStrictEqual({ ok: false, reason: 'misplaced-comma' });
  });

  it.each(['', 'abc', '1.2.3', '-1', '1e3', '12.', '.5', 'Rs 5'])('refuses %j: not a number', (text) => {
    expect(readDecimal(text)).toStrictEqual({ ok: false, reason: 'not-a-number' });
  });

  it('reads every amount formatted with thousands commas as the same digits', () => {
    assert(
      property(integer({ min: 0, max: 9e14 }), (minor) => {
        const text = formatPlain(minor, 'LKR');
        const [whole = '', fraction = ''] = text.replaceAll(',', '').split('.');
        expect(readDecimal(text)).toStrictEqual({ ok: true, whole, fraction });
      }),
    );
  });

  it('refuses a comma followed by anything but exactly three digits', () => {
    assert(
      property(
        stringMatching(/^[1-9]\d{0,5}$/u),
        constantFrom(1, 2, 4, 5),
        stringMatching(/^\d{6}$/u),
        (whole, digits, tail) => {
          expect(readDecimal(`${whole},${tail.slice(0, digits)}`)).toStrictEqual({
            ok: false,
            reason: 'misplaced-comma',
          });
        },
      ),
    );
  });

  // '1234,567' is no thousands grouping: the first group has at most three digits.
  it('refuses a first group of more than three digits before a comma', () => {
    assert(
      property(stringMatching(/^[1-9]\d{3,8}$/u), stringMatching(/^\d{3}$/u), (whole, group) => {
        expect(readDecimal(`${whole},${group}`)).toStrictEqual({ ok: false, reason: 'misplaced-comma' });
      }),
    );
  });
});

describe('parseAmount', () => {
  it.each([
    ['1,250.00', 125_000],
    ['-50.00', -5000],
    [' 150.00', 15_000],
    ['5,030.00', 503_000],
    ['100,000.00', 10_000_000],
    ['0.00', 0],
    ['-0.00', 0],
    ['+300', 30_000],
    ['(1,000.00)', -100_000],
    ['Rs. 5,000.00', 500_000],
    ['LKR 850.00', 85_000],
    ['12.5', 1250],
    ['12.500', 1250],
  ])('%s -> %d', (text, minor) => {
    expect(parseAmount(text)).toBe(minor);
  });

  it('parses USD', () => {
    expect(parseAmount('3.50', 'USD')).toBe(350);
  });

  it.each([
    '',
    'abc',
    '1,25.00',
    '1.2.3',
    '12.345',
    '1,2345.00',
    '--5',
    '2,5',
    '35,4554',
    '1,00,000',
    ',5',
    '1,',
    '0,123',
    '0,500.00',
  ])('rejects %j', (text) => {
    expect(() => parseAmount(text)).toThrow(MoneyError);
  });
});

describe('formatMoney', () => {
  it('formats LKR as Rs 12,450.00', () => {
    expect(formatMoney({ minor: 1_245_000, currency: 'LKR' })).toBe('Rs 12,450.00');
  });
  it('uses a true minus for negatives', () => {
    expect(formatMoney({ minor: -125_000, currency: 'LKR' })).toBe(`${MINUS}Rs 1,250.00`);
  });
  it('can force a plus sign', () => {
    expect(formatMoney({ minor: 500_000, currency: 'LKR' }, { sign: 'always' })).toBe('+Rs 5,000.00');
  });
  it('formats zero without sign', () => {
    expect(formatMoney({ minor: 0, currency: 'LKR' }, { sign: 'always' })).toBe('Rs 0.00');
  });
  it('formats USD and codes', () => {
    expect(formatMoney({ minor: 350, currency: 'USD' })).toBe('$3.50');
    expect(formatMoney({ minor: 350, currency: 'USD' }, { code: true })).toBe('USD 3.50');
  });
  it('handles zero-decimal currencies', () => {
    expect(formatPlain(1_234_567, 'JPY')).toBe('1,234,567');
  });
  it('round-trips parse(format(x)) for any safe amount (absolute value)', () => {
    assert(
      property(integer({ min: -9e14, max: 9e14 }), (minor) => {
        expect(parseAmount(formatPlain(minor, 'LKR'))).toBe(Math.abs(minor));
      }),
    );
  });
  it('round-trips signed amounts through formatMoney', () => {
    assert(
      property(integer({ min: -9e14, max: 9e14 }), (minor) => {
        const text = formatMoney({ minor, currency: 'LKR' }, { code: true });
        expect(parseAmount(text.replace('LKR ', ''))).toBe(minor);
      }),
    );
  });
});

describe('convertMinor / impliedRatePpm', () => {
  it('converts USD 3.50 at 346 LKR/USD to Rs 1,211.00', () => {
    expect(convertMinor(350, 346_000_000, 'USD', 'LKR')).toBe(121_100);
  });
  it('rounds half-even', () => {
    // 0.01 USD * 0.5 = 0.005 -> 0 (even), 0.03 * 0.5 = 0.015 -> 0.02
    expect(convertMinor(1, 500_000, 'USD', 'USD')).toBe(0);
    expect(convertMinor(3, 500_000, 'USD', 'USD')).toBe(2);
  });
  it('derives the effective rate from a posted amount', () => {
    expect(impliedRatePpm(350, 121_100, 'USD', 'LKR')).toBe(346_000_000);
    expect(impliedRatePpm(350, 121_540, 'USD', 'LKR')).toBe(347_257_143);
  });
  it('handles exponent differences', () => {
    expect(convertMinor(1000, 2_500_000, 'JPY', 'LKR')).toBe(250_000);
  });
});

describe('allocate', () => {
  it('splits 4,000.00 four ways evenly', () => {
    expect(allocate(400_000, [1, 1, 1, 1])).toStrictEqual([100_000, 100_000, 100_000, 100_000]);
  });
  it('gives leftover cents to the earliest parts', () => {
    expect(allocate(100, [1, 1, 1])).toStrictEqual([34, 33, 33]);
  });
  it('splits negative totals', () => {
    expect(allocate(-100, [1, 1, 1])).toStrictEqual([-34, -33, -33]);
  });
  it('never gives a zero-weight part anything', () => {
    expect(allocate(101, [0, 1, 1])).toStrictEqual([0, 51, 50]);
  });
  it('always sums exactly (property)', () => {
    const weightsArb = array(integer({ min: 0, max: 1000 }), { minLength: 1, maxLength: 12 }).filter(
      (w: number[]) => w.some((x) => x > 0),
    );
    assert(
      property(integer({ min: -1e12, max: 1e12 }), weightsArb, (total: number, weights: number[]) => {
        const parts = allocate(total, weights);
        expect(parts.reduce((a, b) => a + b, 0)).toBe(total);
        const zeroWeightParts = parts.filter((_, i) => weights[i] === 0);
        expect(zeroWeightParts.every((p) => p === 0)).toBe(true);
        const sumW = weights.reduce((a, b) => a + b, 0);
        const maxError = Math.max(...parts.map((p, i) => Math.abs(p - (total * weights[i]!) / sumW)));
        expect(maxError).toBeLessThan(1);
      }),
    );
  });
  it('rejects bad weights', () => {
    expect(() => allocate(100, [])).toThrow(MoneyError);
    expect(() => allocate(100, [0, 0])).toThrow(MoneyError);
    expect(() => allocate(100, [1.5])).toThrow(MoneyError);
  });
});

describe('roundToWholeMajor / formatMoneyWhole (display only: whole rupees, half away from zero)', () => {
  it('rounds x.50 away from zero and x.49 toward it', () => {
    expect(roundToWholeMajor({ minor: 14_649_250, currency: 'LKR' })).toStrictEqual({
      minor: 14_649_300,
      currency: 'LKR',
    });
    expect(roundToWholeMajor({ minor: 14_649_249, currency: 'LKR' })).toStrictEqual({
      minor: 14_649_200,
      currency: 'LKR',
    });
    expect(formatMoneyWhole({ minor: 14_649_299, currency: 'LKR' })).toBe('Rs 146,493');
  });

  it('rounds negatives away from zero too, and keeps the true minus', () => {
    expect(roundToWholeMajor({ minor: -150, currency: 'LKR' })).toStrictEqual({
      minor: -200,
      currency: 'LKR',
    });
    expect(roundToWholeMajor({ minor: -149, currency: 'LKR' })).toStrictEqual({
      minor: -100,
      currency: 'LKR',
    });
    expect(formatMoneyWhole({ minor: -1_240_050, currency: 'LKR' })).toBe(`${MINUS}Rs 12,401`);
  });

  it('formats zero, and a negative that rounds to zero, without a sign', () => {
    expect(formatMoneyWhole({ minor: 0, currency: 'LKR' })).toBe('Rs 0');
    expect(roundToWholeMajor({ minor: -40, currency: 'LKR' })).toStrictEqual({ minor: 0, currency: 'LKR' });
    expect(formatMoneyWhole({ minor: -40, currency: 'LKR' })).toBe('Rs 0');
  });

  it('works for other currencies and exponents', () => {
    expect(formatMoneyWhole({ minor: 350, currency: 'USD' })).toBe('$4');
    expect(formatMoneyWhole({ minor: 1500, currency: 'JPY' })).toBe('JPY 1,500');
    expect(roundToWholeMajor({ minor: 2500, currency: 'KWD' })).toStrictEqual({
      minor: 3000,
      currency: 'KWD',
    });
    expect(formatMoneyWhole({ minor: 2499, currency: 'KWD' })).toBe('KWD 2');
  });

  it('never drifts: the result is always a whole number of major units, within half a unit', () => {
    assert(
      property(integer({ min: -9_000_000_000_000, max: 9_000_000_000_000 }), (minor) => {
        const rounded = roundToWholeMajor({ minor, currency: 'LKR' }).minor;
        expect(Math.abs(rounded % 100)).toBe(0);
        expect(Math.abs(rounded - minor)).toBeLessThanOrEqual(50);
      }),
    );
  });
});

describe('groupThousands', () => {
  it.each([
    ['0', '0'],
    ['7', '7'],
    ['999', '999'],
    ['1000', '1,000'],
    ['1240', '1,240'],
    ['100000', '100,000'],
    ['1234567', '1,234,567'],
  ])('groups %j as %j, as formatPlain does', (digits, grouped) => {
    expect(groupThousands(digits)).toBe(grouped);
  });

  it.each(['', '-1', '1.5', '1,000', ' 12', 'x'])('refuses %j: digits only', (text) => {
    expect(() => groupThousands(text)).toThrow(RangeError);
  });
});

const lkrWhole = (minor: number) => ({ minor, currency: 'LKR' });

describe('truncateToWholeMajor (Safe to spend figures: whole units, down toward zero)', () => {
  it('drops the cents, never rounding up', () => {
    expect(truncateToWholeMajor(lkrWhole(608_695))).toStrictEqual(lkrWhole(608_600));
    expect(truncateToWholeMajor(lkrWhole(608_699))).toStrictEqual(lkrWhole(608_600));
    expect(truncateToWholeMajor(lkrWhole(99))).toStrictEqual(lkrWhole(0));
  });

  it('keeps an exact whole amount and zero as they are', () => {
    expect(truncateToWholeMajor(lkrWhole(608_600))).toStrictEqual(lkrWhole(608_600));
    expect(truncateToWholeMajor(lkrWhole(0))).toStrictEqual(lkrWhole(0));
  });

  it('moves a negative amount toward zero, never to minus zero', () => {
    expect(truncateToWholeMajor(lkrWhole(-4347))).toStrictEqual(lkrWhole(-4300));
    expect(truncateToWholeMajor(lkrWhole(-99))).toStrictEqual(lkrWhole(0));
    expect(Object.is(truncateToWholeMajor(lkrWhole(-99)).minor, -0)).toBe(false);
  });

  it('follows the currency’s exponent', () => {
    expect(truncateToWholeMajor({ minor: 1234, currency: 'JPY' })).toStrictEqual({
      minor: 1234,
      currency: 'JPY',
    });
    expect(truncateToWholeMajor({ minor: 12_345, currency: 'KWD' })).toStrictEqual({
      minor: 12_000,
      currency: 'KWD',
    });
    expect(truncateToWholeMajor({ minor: -12_345, currency: 'KWD' })).toStrictEqual({
      minor: -12_000,
      currency: 'KWD',
    });
  });

  it('is never further from the amount than one unit, and never above it in size', () => {
    assert(
      property(integer({ min: -1_000_000_000, max: 1_000_000_000 }), (minor) => {
        const whole = truncateToWholeMajor(lkrWhole(minor)).minor;
        expect(Math.abs(whole)).toBeLessThanOrEqual(Math.abs(minor));
        expect(Math.abs(minor - whole)).toBeLessThan(100);
        expect(Math.abs(whole % 100)).toBe(0);
      }),
    );
  });
});
