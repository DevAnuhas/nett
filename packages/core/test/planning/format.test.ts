import { describe, expect, it } from 'vitest';
import {
  formatBps,
  formatDayMonth,
  formatDayMonthYear,
  formatMicro,
  formatMonthYear,
  formatPriceMicro,
} from '../../src/planning/index.ts';

describe('date labels', () => {
  it('formats day + month', () => {
    expect(formatDayMonth('2026-11-28')).toBe('28 Nov');
    expect(formatDayMonth('2026-01-03')).toBe('3 Jan');
  });
  it('formats day + month + year', () => {
    expect(formatDayMonthYear('2027-01-01')).toBe('1 Jan 2027');
  });
  it('formats month + year', () => {
    expect(formatMonthYear('2028-08-15')).toBe('Aug 2028');
  });
});

describe('formatMicro', () => {
  it.each([
    [1_234_567_890, '1,234.567890'],
    [0, '0.000000'],
    [1, '0.000001'],
    [-2_500_000, '−2.500000'],
    [1_000_000_000_000, '1,000,000.000000'],
  ])('%d -> %s', (micro, text) => {
    expect(formatMicro(micro)).toBe(text);
  });
});

describe('formatPriceMicro', () => {
  it('trims trailing zeros but keeps the currency decimals', () => {
    expect(formatPriceMicro(35_456_700, 'LKR')).toBe('Rs 35.4567');
    expect(formatPriceMicro(35_000_000, 'LKR')).toBe('Rs 35.00');
    expect(formatPriceMicro(12_345_678, 'USD')).toBe('$12.345678');
    expect(formatPriceMicro(1_234_500_000, 'LKR')).toBe('Rs 1,234.50');
  });
  it('drops all decimals for a zero-exponent currency when they are zero', () => {
    expect(formatPriceMicro(150_000_000, 'JPY')).toBe('JPY 150');
    expect(formatPriceMicro(150_500_000, 'JPY')).toBe('JPY 150.5');
  });
});

describe('formatBps', () => {
  it.each([
    [1150, '11.50%'],
    [5, '0.05%'],
    [10_000, '100.00%'],
    [0, '0.00%'],
  ])('%d -> %s', (bps, text) => {
    expect(formatBps(bps)).toBe(text);
  });
});
