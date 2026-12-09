/** Learned templates' date formats: code infers them from the real file, never the model. */
import { describe, expect, it } from 'vitest';
import { inferDateFormat, inOrder, onlyFormatReading, readDate } from '../../src/formats/dates.ts';

const OLDEST = { order: 'oldest_first', date1904: false } as const;
const NEWEST = { order: 'newest_first', date1904: false } as const;

describe('readDate', () => {
  it.each([
    ['2026-08-03', 'iso', '2026-08-03'],
    ['2026/08/03', 'iso', '2026-08-03'],
    ['03/08/2026', 'dmy', '2026-08-03'],
    ['3-8-2026', 'dmy', '2026-08-03'],
    ['03.08.2026', 'dmy', '2026-08-03'],
    ['08/03/2026', 'mdy', '2026-08-03'],
    ['03/08/26', 'dmy_short', '2026-08-03'],
    ['08/03/26', 'mdy_short', '2026-08-03'],
    ['03 Aug 2026', 'd_mon_y', '2026-08-03'],
    ['3-AUG-26', 'd_mon_y', '2026-08-03'],
    ['03 August 2026', 'd_mon_y', '2026-08-03'],
    ['30 Sept 2026', 'd_mon_y', '2026-09-30'],
    ['Aug 03, 2026', 'mon_d_y', '2026-08-03'],
    ['August 3 2026', 'mon_d_y', '2026-08-03'],
    ['03/08/2026 14:22', 'dmy', '2026-08-03'],
    ['03 Aug 2026 2:22 PM', 'd_mon_y', '2026-08-03'],
  ] as const)('reads %s as %s', (text, format, iso) => {
    expect(readDate(text, format, false)).toBe(iso);
  });

  it.each([
    ['31/02/2026', 'dmy'],
    ['13/13/2026', 'dmy'],
    ['03 Smarch 2026', 'd_mon_y'],
    ['03/08/2026', 'iso'],
    ['03/08/2026', 'dmy_short'],
    ['', 'dmy'],
    ['TOTAL', 'dmy'],
  ] as const)('refuses %s as %s', (text, format) => {
    expect(readDate(text, format, false)).toBeNull();
  });

  it('reads Excel serials only from numeric cells', () => {
    expect(readDate(46_330, 'excel', false)).toBe('2026-11-04');
    expect(readDate('46329', 'excel', false)).toBeNull();
    expect(readDate(46_329, 'dmy', false)).toBeNull();
  });
});

describe('inferDateFormat', () => {
  it('finds the one format that reads every cell', () => {
    expect(inferDateFormat(['02/11/2026', '13/11/2026'], OLDEST)).toStrictEqual({ ok: true, format: 'dmy' });
    expect(inferDateFormat(['11/02/2026', '11/13/2026'], OLDEST)).toStrictEqual({ ok: true, format: 'mdy' });
    expect(inferDateFormat(['15-Nov-2026', '03-Nov-2026'], NEWEST)).toStrictEqual({
      ok: true,
      format: 'd_mon_y',
    });
  });

  it('uses the row order to tell day-first from month-first', () => {
    // Both read every cell; only month-first is in order (12 Mar, then 1 Apr).
    expect(inferDateFormat(['03/12/2026', '04/01/2026'], OLDEST)).toStrictEqual({ ok: true, format: 'mdy' });
    // Neither reading is in order.
    expect(inferDateFormat(['03/12/2026', '02/01/2026'], OLDEST)).toStrictEqual({
      ok: false,
      reason: 'order',
    });
    expect(inferDateFormat(['30/11/2026', '01/12/2026', '05/12/2026'], OLDEST)).toStrictEqual({
      ok: true,
      format: 'dmy',
    });
    // 1 Nov then 1 Dec, or 11 Jan then 12 Jan: both in order, different dates.
    expect(inferDateFormat(['01/11/2026', '01/12/2026'], OLDEST)).toStrictEqual({
      ok: false,
      reason: 'ambiguous',
      candidates: ['dmy', 'mdy'],
    });
  });

  it('treats formats that give the same dates as one answer', () => {
    expect(inferDateFormat(['05/05/2026', '06/06/2026'], OLDEST)).toStrictEqual({ ok: true, format: 'dmy' });
  });

  it('refuses cells that are not dates, and an empty list', () => {
    expect(inferDateFormat(['02/11/2026', 'SAMPLE'], OLDEST)).toStrictEqual({
      ok: false,
      reason: 'unreadable',
    });
    expect(inferDateFormat([], OLDEST)).toStrictEqual({ ok: false, reason: 'no_dates' });
    expect(inferDateFormat([null], OLDEST)).toStrictEqual({ ok: false, reason: 'unreadable' });
  });

  it('reads Excel serial cells', () => {
    expect(inferDateFormat([46_329, 46_334], OLDEST)).toStrictEqual({ ok: true, format: 'excel' });
  });
});

describe('onlyFormatReading', () => {
  it('breaks a tie with another date the file prints', () => {
    expect(onlyFormatReading(['dmy', 'mdy'], ['30/11/2026'], false)).toBe('dmy');
    expect(onlyFormatReading(['dmy', 'mdy'], ['11/30/2026'], false)).toBe('mdy');
    expect(onlyFormatReading(['dmy', 'mdy'], ['01/11/2026'], false)).toBeNull();
    expect(onlyFormatReading(['dmy', 'mdy'], [], false)).toBeNull();
  });
});

describe('inOrder', () => {
  it('allows equal neighbours either way', () => {
    expect(inOrder(['2026-11-01', '2026-11-01', '2026-11-02'], 'oldest_first')).toBe(true);
    expect(inOrder(['2026-11-02', '2026-11-01', '2026-11-01'], 'newest_first')).toBe(true);
    expect(inOrder(['2026-11-02', '2026-11-01'], 'oldest_first')).toBe(false);
  });
});
