import { assert, date as arbDate, integer, property } from 'fast-check';
import { describe, expect, it } from 'vitest';
import { JOB_HOURS, jobsDue, localTime, weekKey } from '../../../src/platform/cron.ts';
import type { OwnerSchedule } from '../../../src/platform/cron.ts';

const OWNER: OwnerSchedule = {
  userId: 'u',
  timeZone: 'Asia/Colombo',
  digestHour: 20,
  cashCheckWeekday: 0,
  isDemo: false,
};

describe('localTime', () => {
  it('reads the wall clock in the owner zone, including half-hour offsets', () => {
    // 14:45 UTC on Sunday 6 Dec 2026 = 20:15 in Colombo (+05:30), 14:45 in London.
    const now = new Date('2026-12-06T14:45:00Z');
    expect(localTime(now, 'Asia/Colombo')).toStrictEqual({ date: '2026-12-06', hour: 20, weekday: 0 });
    expect(localTime(now, 'Europe/London')).toStrictEqual({ date: '2026-12-06', hour: 14, weekday: 0 });
    expect(localTime(new Date('2026-12-06T19:00:00Z'), 'Asia/Colombo')).toStrictEqual({
      date: '2026-12-07',
      hour: 0,
      weekday: 1,
    });
  });

  it('falls back to Colombo for an unknown zone', () => {
    expect(localTime(new Date('2026-12-06T14:45:00Z'), 'Mars/Olympus').hour).toBe(20);
  });
});

describe('jobsDue', () => {
  it('runs the evening digest and the weekly cash check from the digest hour on', () => {
    expect(jobsDue(OWNER, new Date('2026-12-06T14:30:00Z'))).toStrictEqual(['digest', 'cash_check']); // Sun 20:00
    expect(jobsDue(OWNER, new Date('2026-12-06T13:30:00Z'))).toStrictEqual([]); // Sun 19:00
    expect(jobsDue(OWNER, new Date('2026-12-07T14:30:00Z'))).toStrictEqual(['digest']); // Mon 20:00
  });

  it('runs the review sweep at 05:00 local and the demo reset at 03:00 for demo owners only', () => {
    const sweep = new Date(Date.UTC(2026, 11, 7, JOB_HOURS.reviewSweep) - 5.5 * 3_600_000);
    const reset = new Date(Date.UTC(2026, 11, 7, JOB_HOURS.demoReset) - 5.5 * 3_600_000);
    expect(jobsDue(OWNER, sweep)).toStrictEqual(['review_sweep']);
    expect(jobsDue(OWNER, reset)).toStrictEqual([]);
    expect(jobsDue({ ...OWNER, isDemo: true }, reset)).toStrictEqual(['demo_reset']);
  });

  it('runs each daily job in exactly one hour of every local day', () => {
    assert(
      property(
        arbDate({ min: new Date('2026-01-01'), max: new Date('2030-01-01'), noInvalidDate: true }),
        integer({ min: 0, max: 23 }),
        (day, digestHour) => {
          const owner = { ...OWNER, digestHour, isDemo: true };
          const start = Date.UTC(day.getUTCFullYear(), day.getUTCMonth(), day.getUTCDate()) - 5.5 * 3_600_000;
          const hours = Array.from({ length: 24 }, (_, h) => jobsDue(owner, new Date(start + h * 3_600_000)));
          expect(hours.filter((jobs) => jobs.includes('review_sweep'))).toHaveLength(1);
          expect(hours.filter((jobs) => jobs.includes('demo_reset'))).toHaveLength(1);
          expect(hours.findIndex((jobs) => jobs.includes('digest'))).toBe(digestHour);
        },
      ),
    );
  });
});

describe('weekKey', () => {
  it('matches known ISO weeks, including year boundaries', () => {
    expect(
      ['2026-12-31', '2027-01-01', '2027-01-03', '2027-01-04', '2021-01-03', '2026-06-15'].map((d) =>
        weekKey(d),
      ),
    ).toStrictEqual(['2026-W53', '2026-W53', '2026-W53', '2027-W01', '2020-W53', '2026-W25']);
  });

  it('gives Monday to Sunday of one week the same key', () => {
    assert(
      property(
        arbDate({ min: new Date('2020-01-06'), max: new Date('2035-01-01'), noInvalidDate: true }),
        (day) => {
          const monday = new Date(Date.UTC(day.getUTCFullYear(), day.getUTCMonth(), day.getUTCDate()));
          monday.setUTCDate(monday.getUTCDate() - ((monday.getUTCDay() + 6) % 7));
          const keys = Array.from({ length: 7 }, (_, i) =>
            weekKey(new Date(monday.getTime() + i * 86_400_000).toISOString().slice(0, 10)),
          );
          expect(new Set(keys).size).toBe(1);
          expect(weekKey(new Date(monday.getTime() + 7 * 86_400_000).toISOString().slice(0, 10))).not.toBe(
            keys[0],
          );
        },
      ),
    );
  });
});
