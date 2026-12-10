/**
 * `estimateSafeToSpend` (docs/onboarding.md §3, D-182): the reveal's figure from the typed picture
 * alone. The shared vectors pin exact figures (onboarding-estimate-vectors.test.ts); these pin the rules and
 * the properties that hold for every picture and every day.
 */
import { array, assert, constant, constantFrom, integer, oneof, property, record, tuple } from 'fast-check';
import { describe, expect, it } from 'vitest';
import { estimateSafeToSpend } from '../src/onboarding.ts';
import type { MonthlyItem, OnboardingPicture, PaymentKind } from '../src/onboarding.ts';
import {
  addMonths,
  daysBetween,
  daysInMonth,
  fromEpochDay,
  paydaysAround,
  PlanningError,
} from '../src/planning/index.ts';

const DAY_MS = 86_400_000;
const lkr = (minor: number) => ({ minor, currency: 'LKR' });

/** Noon in Colombo on a calendar day: the same calendar day in Colombo and in UTC. */
const colomboNoon = (date: string) => ({
  today: new Date(`${date}T06:30:00.000Z`),
  timeZone: 'Asia/Colombo',
});

function picture(over: Partial<OnboardingPicture> = {}): OnboardingPicture {
  return {
    version: 1,
    institutions: ['boc'],
    payday: 25,
    salary: lkr(15_000_000),
    monthly: [
      { kind: 'rent', label: 'Rent', amount: lkr(4_500_000) },
      { kind: 'bills', label: 'Electricity', amount: lkr(1_250_000) },
      { kind: 'savings', label: 'Savings', percentBp: 1000 },
    ],
    ...over,
  };
}

function estimate(p: OnboardingPicture, at: { today: Date; timeZone: string }) {
  const result = estimateSafeToSpend(p, at);
  if (result.state !== 'estimate') throw new Error(`expected an estimate, got ${JSON.stringify(result)}`);
  return result;
}

const around = (lastPayday: string, nextPayday: string) => ({ lastPayday, nextPayday });

describe('paydaysAround (cycle.ts: the paydays the estimate and the typed cycle share)', () => {
  it('finds the payday on or before today and the one after it', () => {
    expect(paydaysAround('2027-03-10', 25)).toStrictEqual(around('2027-02-25', '2027-03-25'));
    expect(paydaysAround('2027-03-26', 25)).toStrictEqual(around('2027-03-25', '2027-04-25'));
  });

  it('counts today as the last payday on payday itself', () => {
    expect(paydaysAround('2027-03-25', 25)).toStrictEqual(around('2027-03-25', '2027-04-25'));
    expect(paydaysAround('2027-01-01', 1)).toStrictEqual(around('2027-01-01', '2027-02-01'));
  });

  it('takes the last day of a month that lacks the payday', () => {
    expect(paydaysAround('2027-02-28', 31)).toStrictEqual(around('2027-02-28', '2027-03-31'));
    expect(paydaysAround('2027-02-27', 30)).toStrictEqual(around('2027-01-30', '2027-02-28'));
    expect(paydaysAround('2028-02-28', 29)).toStrictEqual(around('2028-01-29', '2028-02-29'));
    expect(paydaysAround('2027-04-20', 31)).toStrictEqual(around('2027-03-31', '2027-04-30'));
  });

  it('crosses the end of a year either way', () => {
    expect(paydaysAround('2027-01-05', 25)).toStrictEqual(around('2026-12-25', '2027-01-25'));
    expect(paydaysAround('2026-12-31', 31)).toStrictEqual(around('2026-12-31', '2027-01-31'));
  });

  it('refuses a payday no month has, as a bug', () => {
    for (const payday of [0, 32, 1.5, Number.NaN]) {
      expect(() => paydaysAround('2027-03-10', payday)).toThrow(PlanningError);
    }
  });

  it('refuses a day that is not one, as a bug', () => {
    expect(() => paydaysAround('10/03/2027', 25)).toThrow(PlanningError);
  });
});

describe('estimateSafeToSpend', () => {
  it('says there is no salary instead of a figure', () => {
    expect(estimateSafeToSpend(picture({ salary: null }), colomboNoon('2027-04-10'))).toStrictEqual({
      state: 'no_salary',
    });
    expect(
      estimateSafeToSpend(picture({ salary: null, monthly: [] }), colomboNoon('2027-04-10')),
    ).toStrictEqual({
      state: 'no_salary',
    });
  });

  it('takes the payments and the savings off the salary', () => {
    // 150,000.00 − 45,000.00 − 12,500.00 − 10 % (15,000.00) = 77,500.00
    expect(estimate(picture(), colomboNoon('2027-04-10')).leftover).toStrictEqual(lkr(7_750_000));
  });

  it('rounds a percent of the salary down to the rupee, as the plan’s savings proposal does', () => {
    // 12.5 % of 123,456.78 is 15,432.0975: savings 15,432.00, so 108,024.78 is left.
    const p = picture({
      salary: lkr(12_345_678),
      monthly: [{ kind: 'savings', label: 'S', percentBp: 1250 }],
    });
    expect(estimate(p, colomboNoon('2027-04-10')).leftover).toStrictEqual(lkr(10_802_478));
  });

  it('takes a fixed savings amount as typed', () => {
    const p = picture({ monthly: [{ kind: 'savings', label: 'S', amount: lkr(1_234_567) }] });
    expect(estimate(p, colomboNoon('2027-04-10')).leftover).toStrictEqual(lkr(15_000_000 - 1_234_567));
  });

  it('counts every kind of payment, and the same kind more than once', () => {
    const monthly: MonthlyItem[] = [
      { kind: 'rent', label: 'Rent', amount: lkr(100) },
      { kind: 'bills', label: 'Water', amount: lkr(200) },
      { kind: 'bills', label: 'Power', amount: lkr(300) },
      { kind: 'loan', label: 'Loan', amount: lkr(400) },
      { kind: 'other', label: 'Gym', amount: lkr(500) },
    ];
    expect(estimate(picture({ monthly }), colomboNoon('2027-04-10')).leftover).toStrictEqual(
      lkr(15_000_000 - 1500),
    );
  });

  it('spreads the leftover over the whole cycle, not the days left (D-182)', () => {
    // Payday 25; on 15 Apr 2027 ten days are left of a 31-day cycle (25 Mar to 25 Apr).
    const r = estimate(picture(), colomboNoon('2027-04-15'));
    expect(r).toStrictEqual({
      state: 'estimate',
      daily: lkr(250_000),
      leftover: lkr(7_750_000),
      cycleDays: 31,
      lastPayday: '2027-03-25',
      nextPayday: '2027-04-25',
      daysLeft: 10,
      assumedSpent: lkr(7_750_000 - 250_000 * 10),
    });
  });

  it('cuts the daily figure down to whole rupees, and counts the cut in what was assumed spent', () => {
    // 77,500.00 over 30 days is 2,583.333…: 2,583.00 a day; on payday the 10.00 cut is all that is assumed.
    const r = estimate(picture(), colomboNoon('2027-04-25'));
    expect(r.daily).toStrictEqual(lkr(258_300));
    expect(r.cycleDays).toBe(30);
    expect(r.daysLeft).toBe(30);
    expect(r.assumedSpent).toStrictEqual(lkr(1000));
  });

  it('shows 0 and keeps the shortfall when the payments are more than the salary', () => {
    const p = picture({ monthly: [{ kind: 'rent', label: 'Rent', amount: lkr(16_000_000) }] });
    const r = estimate(p, colomboNoon('2027-04-10'));
    expect(r.leftover).toStrictEqual(lkr(-1_000_000));
    expect(r.daily).toStrictEqual(lkr(0));
    expect(r.assumedSpent).toStrictEqual(lkr(0));
  });

  it('reads today in the time zone it is given', () => {
    // 18:30 UTC on 24 Apr is midnight in Colombo: payday there, the day before payday in UTC.
    const today = new Date('2027-04-24T18:30:00.000Z');
    expect(estimate(picture(), { today, timeZone: 'Asia/Colombo' }).lastPayday).toBe('2027-04-25');
    expect(estimate(picture(), { today, timeZone: 'UTC' }).lastPayday).toBe('2027-03-25');
  });

  it('falls back to Colombo for a time zone it does not know', () => {
    const today = new Date('2027-04-24T18:30:00.000Z');
    expect(estimate(picture(), { today, timeZone: 'Mars/Olympus' })).toStrictEqual(
      estimate(picture(), { today, timeZone: 'Asia/Colombo' }),
    );
  });

  it.each([
    'america/new_york',
    'AMERICA/NEW_YORK',
    'utc',
    'asia/calcutta',
    '-04:00',
    '+14:00',
    '+05:30',
    'Z',
    '',
  ])('reads %j, which is not a zone name as the database writes it, as Colombo (D-196)', (timeZone) => {
    const today = new Date('2027-04-25T03:00:00.000Z');
    expect(estimate(picture(), { today, timeZone })).toStrictEqual(
      estimate(picture(), { today, timeZone: 'Asia/Colombo' }),
    );
  });

  it.each([
    ['Europe/Kyiv', 'Europe/Kiev'],
    ['Asia/Kolkata', 'Asia/Calcutta'],
    ['Etc/UTC', 'UTC'],
    ['US/Eastern', 'America/New_York'],
  ])('reads %s as itself, though some engines write it as %s', (name, rewritten) => {
    // Midnight in Kyiv and London's evening: names some JavaScript engines rewrite must not fall back.
    for (const today of [new Date('2027-04-24T21:30:00.000Z'), new Date('2027-04-25T03:00:00.000Z')]) {
      expect(estimate(picture(), { today, timeZone: name })).toStrictEqual(
        estimate(picture(), { today, timeZone: rewritten }),
      );
    }
  });

  it('reads New York as New York, so the fallback above is a real difference', () => {
    const today = new Date('2027-04-25T03:00:00.000Z');
    expect(estimate(picture(), { today, timeZone: 'America/New_York' }).lastPayday).toBe('2027-03-25');
    expect(estimate(picture(), { today, timeZone: 'Asia/Colombo' }).lastPayday).toBe('2027-04-25');
  });

  it('does not depend on the banks picked or the labels typed', () => {
    const plain = picture({
      institutions: [],
      monthly: [{ kind: 'rent', label: 'A', amount: lkr(4_500_000) }],
    });
    const named = picture({
      institutions: ['hnb', 'frimi'],
      monthly: [{ kind: 'rent', label: 'Flat', amount: lkr(4_500_000) }],
    });
    expect(estimate(named, colomboNoon('2027-04-10'))).toStrictEqual(
      estimate(plain, colomboNoon('2027-04-10')),
    );
  });

  it.each([0, 32, 1.5])('refuses payday %j, which no picture can have, as a bug, salary or not', (payday) => {
    const at = colomboNoon('2027-04-10');
    expect(() => estimateSafeToSpend(picture({ payday }), at)).toThrow(PlanningError);
    expect(() => estimateSafeToSpend(picture({ payday, salary: null }), at)).toThrow(PlanningError);
  });

  it('refuses a moment that is not one, as a bug', () => {
    expect(() => estimateSafeToSpend(picture(), { today: new Date('not a date'), timeZone: 'UTC' })).toThrow(
      PlanningError,
    );
  });
});

/** Any calendar day from 2000 to 2099, at noon UTC, read in UTC. */
const anyDay = integer({ min: 10_957, max: 47_481 });
const anyPayday = integer({ min: 1, max: 31 });
const atNoonUtc = (epochDay: number) => ({
  today: new Date(epochDay * DAY_MS + DAY_MS / 2),
  timeZone: 'UTC',
});

function isPaydayOf(date: string, payday: number): boolean {
  const [year, month, day] = date.split('-').map(Number);
  return day === Math.min(payday, daysInMonth(year ?? 0, month ?? 0));
}

/** 'YYYY-MM' of the month after a date's. */
function monthAfter(date: string): string {
  return addMonths(`${date.slice(0, 7)}-01`, 1).slice(0, 7);
}

describe('estimateSafeToSpend: the dates, for every payday and every day', () => {
  it('finds the paydays around today, one month apart', () => {
    assert(
      property(anyDay, anyPayday, (epochDay, payday) => {
        const today = fromEpochDay(epochDay);
        const r = estimate(picture({ payday }), atNoonUtc(epochDay));
        expect(daysBetween(r.lastPayday, today)).toBeGreaterThanOrEqual(0);
        expect(daysBetween(today, r.nextPayday)).toBeGreaterThan(0);
        expect([isPaydayOf(r.lastPayday, payday), isPaydayOf(r.nextPayday, payday)]).toStrictEqual([
          true,
          true,
        ]);
        expect(r.nextPayday.slice(0, 7)).toBe(monthAfter(r.lastPayday));
      }),
    );
  });

  it('counts the cycle and the days left between them', () => {
    assert(
      property(anyDay, anyPayday, (epochDay, payday) => {
        const r = estimate(picture({ payday }), atNoonUtc(epochDay));
        expect(r.cycleDays).toBe(daysBetween(r.lastPayday, r.nextPayday));
        expect(r.daysLeft).toBe(daysBetween(fromEpochDay(epochDay), r.nextPayday));
        expect([28, 29, 30, 31]).toContain(r.cycleDays);
        expect(r.daysLeft).toBeGreaterThanOrEqual(1);
        expect(r.daysLeft).toBeLessThanOrEqual(r.cycleDays);
      }),
    );
  });
});

interface Payment {
  kind: PaymentKind;
  amount: number;
}
const anyPaymentKind = constantFrom<PaymentKind>('rent', 'bills', 'loan', 'other');

function payments(list: readonly Payment[]): MonthlyItem[] {
  return list.map((p) => ({ kind: p.kind, label: 'Payment', amount: lkr(p.amount) }));
}

/**
 * A salary with up to 19 payments and a savings item, each at most a 21st of the salary, so something
 * is always left: the share-out is tested on every run, not only when random amounts happen to fit.
 */
const anyAffordablePicture = integer({ min: 2100, max: 10_000_000_000 }).chain((salary) => {
  const share = integer({ min: 1, max: Math.floor(salary / 21) });
  const savings = oneof(
    constant<MonthlyItem[]>([]),
    share.map((minor): MonthlyItem[] => [{ kind: 'savings', label: 'Savings', amount: lkr(minor) }]),
    integer({ min: 1, max: 400 }).map((percentBp): MonthlyItem[] => [
      { kind: 'savings', label: 'Savings', percentBp },
    ]),
  );
  return tuple(
    array(record({ kind: anyPaymentKind, amount: share }), { maxLength: 19 }),
    savings,
    anyPayday,
  ).map(([list, saved, payday]) =>
    picture({ salary: lkr(salary), payday, monthly: [...payments(list), ...saved] }),
  );
});

/** A salary and one payment at least as large, plus any others: nothing is left. */
const anyOvercommittedPicture = integer({ min: 1, max: 10_000_000_000 }).chain((salary) =>
  tuple(
    integer({ min: salary, max: 10_000_000_000 }),
    array(record({ kind: anyPaymentKind, amount: integer({ min: 1, max: 10_000_000_000 }) }), {
      maxLength: 18,
    }),
    anyPayday,
  ).map(([rent, list, payday]) =>
    picture({
      salary: lkr(salary),
      payday,
      monthly: [{ kind: 'rent', label: 'Rent', amount: lkr(rent) }, ...payments(list)],
    }),
  ),
);

describe('estimateSafeToSpend: the money, for every picture', () => {
  it('shares out all of a positive leftover, in whole rupees, never above an even share', () => {
    assert(
      property(anyAffordablePicture, anyDay, (p, epochDay) => {
        const r = estimate(p, atNoonUtc(epochDay));
        // Something is left, and the share is the largest in whole rupees: one more a day would be too much.
        expect({ left: r.leftover.minor > 0, cents: r.daily.minor % 100 }).toStrictEqual({
          left: true,
          cents: 0,
        });
        expect(r.daily.minor * r.cycleDays).toBeLessThanOrEqual(r.leftover.minor);
        expect(r.leftover.minor).toBeLessThan((r.daily.minor + 100) * r.cycleDays);
        // What was assumed spent and what is still to be spent add up to the leftover.
        expect(r.assumedSpent.minor + r.daily.minor * r.daysLeft).toBe(r.leftover.minor);
        expect(r.assumedSpent.minor).toBeGreaterThanOrEqual(0);
      }),
    );
  });

  it('shows 0 and assumes nothing spent when nothing is left', () => {
    assert(
      property(anyOvercommittedPicture, anyDay, (p, epochDay) => {
        const r = estimate(p, atNoonUtc(epochDay));
        expect(r.leftover.minor).toBeLessThanOrEqual(0);
        expect(r.daily).toStrictEqual(lkr(0));
        expect(r.assumedSpent).toStrictEqual(lkr(0));
      }),
    );
  });

  it('assumes nothing but the rounding on payday itself', () => {
    assert(
      property(
        anyAffordablePicture,
        integer({ min: 2000, max: 2099 }),
        integer({ min: 1, max: 12 }),
        (p, year, month) => {
          // The payday in that month, worked out apart from the code under test.
          const day = `${year}-${String(month).padStart(2, '0')}-${String(Math.min(p.payday, daysInMonth(year, month))).padStart(2, '0')}`;
          const r = estimate(p, colomboNoon(day));
          expect(r.lastPayday).toBe(day);
          expect(r.daysLeft).toBe(r.cycleDays);
          expect(r.assumedSpent.minor).toBeLessThan(100 * r.cycleDays);
        },
      ),
    );
  });

  it('is in rupees', () => {
    assert(
      property(oneof(anyAffordablePicture, anyOvercommittedPicture), anyDay, (p, epochDay) => {
        const r = estimate(p, atNoonUtc(epochDay));
        expect([r.daily, r.leftover, r.assumedSpent].map((m) => m.currency)).toStrictEqual([
          'LKR',
          'LKR',
          'LKR',
        ]);
      }),
    );
  });
});
