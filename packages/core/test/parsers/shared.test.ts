import { describe, expect, it } from 'vitest';
import { assert, property, string } from 'fast-check';
import { tryParseAmount, normalizeCurrencyCode } from '../../src/parsers/shared/amount.ts';
import { parseCsv } from '../../src/parsers/shared/csv.ts';
import {
  addDays,
  excelSerialToIsoDate,
  instantToLocal,
  isValidTimeZone,
  isoDate,
  localToIso,
  parseIsoInstant,
  resolveTimeZone,
  to24Hour,
} from '../../src/parsers/shared/dates.ts';
import { cleanText, collapseSpaces, decodeText } from '../../src/parsers/shared/text.ts';

describe('collapseSpaces', () => {
  it('trims and collapses every kind of whitespace run', () => {
    expect(collapseSpaces('  PURCHASE \t  SAMPLE  FOOD\r\nAPP  ')).toBe('PURCHASE SAMPLE FOOD APP');
  });
  it('returns an empty string for blank input', () => {
    expect(collapseSpaces(' \n\t ')).toBe('');
  });
});

describe('cleanText', () => {
  it('applies NFKC and removes zero-width characters', () => {
    expect(cleanText('ＯＴＰ is O​T﻿P')).toBe('OTP is OTP');
  });
  it('never throws on lone surrogates', () => {
    assert(
      property(string({ unit: 'binary' }), (s) => {
        expect(cleanText(s)).toBeTypeOf('string');
      }),
    );
  });
});

describe('decodeText', () => {
  const enc = new TextEncoder();
  it('decodes UTF-8 and strips the BOM', () => {
    expect(decodeText(new Uint8Array([239, 187, 191, ...enc.encode('Account')]))).toBe('Account');
  });
  it('decodes UTF-16LE with a BOM', () => {
    expect(decodeText(new Uint8Array([255, 254, 65, 0, 66, 0]))).toBe('AB');
  });
  it('decodes UTF-16BE with a BOM', () => {
    expect(decodeText(new Uint8Array([254, 255, 0, 65, 0, 66]))).toBe('AB');
  });
  it('replaces invalid sequences instead of throwing', () => {
    expect(decodeText(new Uint8Array([65, 195, 40]))).toContain('A');
  });
});

describe('parseCsv', () => {
  it('parses quoted fields with commas, escaped quotes and blank lines', () => {
    const text = 'a,b, c\n\n"1,000.00","say ""hi""",""\r\n"x"\n';
    expect(parseCsv(text)).toStrictEqual([['a', 'b', ' c'], [''], ['1,000.00', 'say "hi"', ''], ['x']]);
  });
  it('handles a trailing record without a newline and CR-only line ends', () => {
    expect(parseCsv('a,b\rc,d')).toStrictEqual([
      ['a', 'b'],
      ['c', 'd'],
    ]);
  });
  it('keeps newlines inside quotes', () => {
    expect(parseCsv('"line1\nline2",z')).toStrictEqual([['line1\nline2', 'z']]);
  });
  it('treats an unterminated quote as running to the end without throwing', () => {
    expect(parseCsv('"abc,def\nghi')).toStrictEqual([['abc,def\nghi']]);
  });
  it('returns no records for empty input', () => {
    expect(parseCsv('')).toStrictEqual([]);
  });
  it('never throws on arbitrary input', () => {
    assert(
      property(string({ unit: 'binary' }), (s) => {
        expect(Array.isArray(parseCsv(s))).toBe(true);
      }),
    );
  });
});

describe('tryParseAmount', () => {
  it.each([
    ['1,250.00', 'LKR', 125_000],
    ['1250.00', 'LKR', 125_000],
    [' 150.00', 'LKR', 15_000],
    ['-50.00', 'LKR', -5000],
    ['3.50', 'USD', 350],
    ['850', 'LKR', 85_000],
  ])('%j %s -> %d', (text, currency, minor) => {
    expect(tryParseAmount(text, currency)).toBe(minor);
  });
  it.each(['', 'abc', '1.2.3', '12.345', 'NaN'])('returns null for %j', (text) => {
    expect(tryParseAmount(text, 'LKR')).toBeNull();
  });
  it('returns null for an invalid currency', () => {
    expect(tryParseAmount('1.00', 'lkr')).toBeNull();
  });
  it('returns null for amounts beyond safe integers', () => {
    expect(tryParseAmount('99999999999999999999.00', 'LKR')).toBeNull();
  });
});

describe('normalizeCurrencyCode', () => {
  it.each([
    ['LKR', 'LKR'],
    ['lkr', 'LKR'],
    ['Rs.', 'LKR'],
    ['RS', 'LKR'],
    ['usd', 'USD'],
    ['GBP', 'GBP'],
  ])('%s -> %s', (input, out) => {
    expect(normalizeCurrencyCode(input)).toBe(out);
  });
  it.each(['', 'US', 'DOLLARS', '12A'])('rejects %j', (input) => {
    expect(normalizeCurrencyCode(input)).toBeNull();
  });
});

describe('dates', () => {
  it('formats ISO dates with zero padding', () => {
    expect(isoDate(2026, 8, 3)).toBe('2026-08-03');
  });

  it('adds days across month and year ends', () => {
    expect(addDays('2026-11-30', 1)).toBe('2026-12-01');
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2026-03-01', -1)).toBe('2026-02-28');
  });

  it.each([
    [12, 'AM', 0],
    [12, 'PM', 12],
    [1, 'AM', 1],
    [1, 'PM', 13],
    [11, 'PM', 23],
  ] as const)('to24Hour(%d, %s) = %d', (h, m, out) => {
    expect(to24Hour(h, m)).toBe(out);
  });
  it.each([0, 13, -1])('to24Hour rejects hour %d', (h) => {
    expect(to24Hour(h, 'AM')).toBeNull();
  });

  it('knows valid and invalid time zones', () => {
    expect(isValidTimeZone('Asia/Colombo')).toBe(true);
    expect(isValidTimeZone('Mars/Olympus')).toBe(false);
    expect(isValidTimeZone('')).toBe(false);
    expect(resolveTimeZone('Mars/Olympus')).toBe('Asia/Colombo');
    expect(resolveTimeZone('Europe/London')).toBe('Europe/London');
  });

  it('renders local times in Colombo with +05:30', () => {
    expect(
      localToIso({ year: 2026, month: 11, day: 17, hour: 14, minute: 34, second: 0 }, 'Asia/Colombo'),
    ).toBe('2026-11-17T14:34:00+05:30');
  });

  it('follows daylight saving time in other zones', () => {
    const base = { day: 1, hour: 12, minute: 0, second: 0, year: 2026 };
    expect(localToIso({ ...base, month: 7 }, 'Europe/London')).toBe('2026-07-01T12:00:00+01:00');
    expect(localToIso({ ...base, month: 12 }, 'Europe/London')).toBe('2026-12-01T12:00:00+00:00');
    expect(localToIso({ ...base, month: 1 }, 'America/New_York')).toBe('2026-01-01T12:00:00-05:00');
  });

  it('returns a valid instant for a time inside a DST gap', () => {
    const iso = localToIso(
      { year: 2026, month: 3, day: 8, hour: 2, minute: 30, second: 0 },
      'America/New_York',
    );
    expect(parseIsoInstant(iso)).not.toBeNull();
  });

  it.each([
    ['New York', 'America/New_York', { year: 2026, month: 3, day: 8 }, '2026-03-08T03:30:00-04:00'],
    ['London', 'Europe/London', { year: 2026, month: 3, day: 29, hour: 1 }, '2026-03-29T02:30:00+01:00'],
    ['Auckland', 'Pacific/Auckland', { year: 2026, month: 9, day: 27 }, '2026-09-27T03:30:00+13:00'],
  ])('moves a time inside %s’s DST gap to the time after it', (_name, zone, day, expected) => {
    expect(localToIso({ hour: 2, minute: 30, second: 0, ...day }, zone)).toBe(expected);
  });

  it('parses ISO instants with offsets', () => {
    expect(parseIsoInstant('2026-11-17T14:36:02+05:30')).toBe(Date.UTC(2026, 10, 17, 9, 6, 2));
    expect(parseIsoInstant('2026-11-17T09:06:02Z')).toBe(Date.UTC(2026, 10, 17, 9, 6, 2));
    expect(parseIsoInstant('2026-11-17T09:06:02.123Z')).toBe(Date.UTC(2026, 10, 17, 9, 6, 2, 123));
    expect(parseIsoInstant('2026-11-17T14:36+0530')).toBe(Date.UTC(2026, 10, 17, 9, 6, 0));
  });
  it.each([
    '',
    'yesterday',
    '2026-02-30T10:00:00Z',
    '2026-11-17T25:00:00Z',
    '2026-11-17T10:00:00',
    '2026-11-17',
  ])('rejects %j', (text) => {
    expect(parseIsoInstant(text)).toBeNull();
  });

  it('converts instants to local wall time', () => {
    expect(instantToLocal(Date.UTC(2026, 10, 30, 18, 45, 0), 'Asia/Colombo')).toStrictEqual({
      year: 2026,
      month: 12,
      day: 1,
      hour: 0,
      minute: 15,
      second: 0,
    });
  });

  it('converts Excel serial dates in both date systems', () => {
    expect(excelSerialToIsoDate(46_328, false)).toBe('2026-11-02');
    expect(excelSerialToIsoDate(44_866, true)).toBe('2026-11-02');
    expect(excelSerialToIsoDate(46_328.75, false)).toBe('2026-11-02');
    expect(excelSerialToIsoDate(-1, false)).toBeNull();
    expect(excelSerialToIsoDate(Number.NaN, false)).toBeNull();
  });
});
