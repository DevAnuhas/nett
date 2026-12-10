/**
 * The vectors that pin `estimateSafeToSpend` (onboarding.ts, docs/onboarding.md §3): a picture, a
 * moment and a time zone, the figures worked out by hand, and why the case matters. Hand-worked, so
 * the unit test checks the function against them, never against itself.
 * `scripts/export-onboarding-vectors.ts` writes them to `packages/core/fixtures/onboarding-estimate.json`,
 * which the iPhone app's Swift port runs too: a change here fails whichever side was not updated.
 * Amounts are synthetic.
 */
import type { OnboardingPicture, SafeToSpendEstimate } from './onboarding.ts';
import type { Minor, Money } from './types.ts';

export interface EstimateVector {
  why: string;
  picture: OnboardingPicture;
  /** The moment, as an ISO 8601 instant in UTC ('2027-04-24T18:30:00.000Z'). */
  today: string;
  timeZone: string;
  expected: SafeToSpendEstimate;
}

const COLOMBO = 'Asia/Colombo';
const lkr = (minor: Minor): Money => ({ minor, currency: 'LKR' });

/** Noon in Colombo (06:30 UTC): the same calendar day in Colombo and in UTC. */
const noonInColombo = (date: string): string => `${date}T06:30:00.000Z`;

/**
 * The picture most vectors share. Rs 150,000.00 take-home, less rent 45,000.00, electricity
 * 12,500.00 and 10 % savings (15,000.00), leaves 77,500.00 (7,750,000). Its daily share over a
 * cycle of 28 days is 2,767.00 (276,785.7 cut down), 29: 2,672.00, 30: 2,583.00, 31: 2,500.00.
 */
function usual(payday: number): OnboardingPicture {
  return {
    version: 1,
    institutions: ['boc', 'frimi'],
    payday,
    salary: lkr(15_000_000),
    monthly: [
      { kind: 'rent', label: 'Rent', amount: lkr(4_500_000) },
      { kind: 'bills', label: 'Electricity', amount: lkr(1_250_000) },
      { kind: 'savings', label: 'Savings', percentBp: 1000 },
    ],
  };
}

/** The usual picture's leftover. */
const USUAL_LEFTOVER = 7_750_000;

/** A picture paid from Rs 150,000.00 on the 25th, with these monthly items. */
function paidOn25th(monthly: OnboardingPicture['monthly'], salary: Minor = 15_000_000): OnboardingPicture {
  return { version: 1, institutions: ['hnb'], payday: 25, salary: lkr(salary), monthly };
}

interface Figures {
  lastPayday: string;
  nextPayday: string;
  cycleDays: number;
  daysLeft: number;
  leftover: Minor;
  daily: Minor;
  assumedSpent: Minor;
}

function figures(f: Figures): SafeToSpendEstimate {
  return {
    state: 'estimate',
    daily: lkr(f.daily),
    leftover: lkr(f.leftover),
    cycleDays: f.cycleDays,
    lastPayday: f.lastPayday,
    nextPayday: f.nextPayday,
    daysLeft: f.daysLeft,
    assumedSpent: lkr(f.assumedSpent),
  };
}

/** Payday 25 seen on 25 Apr 2027: a 30-day cycle to 25 May, all of it left. */
const ON_PAYDAY_25_APRIL = figures({
  lastPayday: '2027-04-25',
  nextPayday: '2027-05-25',
  cycleDays: 30,
  daysLeft: 30,
  leftover: USUAL_LEFTOVER,
  daily: 258_300,
  assumedSpent: 1000, // 7,750,000 − 258,300 × 30 (7,749,000): the rounding
});

/** Payday 25 seen on 24 Apr 2027: the last day of a 31-day cycle from 25 Mar. */
const DAY_BEFORE_PAYDAY_25_APRIL = figures({
  lastPayday: '2027-03-25',
  nextPayday: '2027-04-25',
  cycleDays: 31,
  daysLeft: 1,
  leftover: USUAL_LEFTOVER,
  daily: 250_000,
  assumedSpent: 7_500_000, // 7,750,000 − 250,000 × 1
});

/** Payday 25, 10 Apr 2027: 15 days left of the 31-day cycle from 25 Mar. */
const MID_APRIL_DATES = { lastPayday: '2027-03-25', nextPayday: '2027-04-25', cycleDays: 31, daysLeft: 15 };

/** Twenty items at the largest amount each: nineteen payments and the savings. */
function largestItems(): OnboardingPicture['monthly'] {
  const kinds = ['rent', 'bills', 'loan', 'other'] as const;
  return [
    ...Array.from({ length: 19 }, (_, i) => ({
      kind: kinds[i % kinds.length] ?? 'other',
      label: `Payment ${i + 1}`,
      amount: lkr(10_000_000_000),
    })),
    { kind: 'savings', label: 'Savings', amount: lkr(10_000_000_000) },
  ];
}

export const ESTIMATE_VECTORS: readonly EstimateVector[] = [
  // February: Swift's DateComponents rolls 29-31 February into March unless clamped.
  {
    why: 'payday 29 in a common February is the 28th, and today is that payday',
    picture: usual(29),
    today: noonInColombo('2027-02-28'),
    timeZone: COLOMBO,
    expected: figures({
      lastPayday: '2027-02-28',
      nextPayday: '2027-03-29',
      cycleDays: 29,
      daysLeft: 29,
      leftover: USUAL_LEFTOVER,
      daily: 267_200,
      assumedSpent: 1200, // 7,750,000 − 267,200 × 29 (7,748,800)
    }),
  },
  {
    why: 'payday 30 in a common February is the 28th: the day before it',
    picture: usual(30),
    today: noonInColombo('2027-02-27'),
    timeZone: COLOMBO,
    expected: figures({
      lastPayday: '2027-01-30',
      nextPayday: '2027-02-28',
      cycleDays: 29,
      daysLeft: 1,
      leftover: USUAL_LEFTOVER,
      daily: 267_200,
      assumedSpent: 7_482_800, // 7,750,000 − 267,200
    }),
  },
  {
    why: 'payday 31 in a common February is the 28th: mid-month it is the next payday',
    picture: usual(31),
    today: noonInColombo('2027-02-15'),
    timeZone: COLOMBO,
    expected: figures({
      lastPayday: '2027-01-31',
      nextPayday: '2027-02-28',
      cycleDays: 28,
      daysLeft: 13,
      leftover: USUAL_LEFTOVER,
      daily: 276_700,
      assumedSpent: 4_152_900, // 7,750,000 − 276,700 × 13 (3,597,100)
    }),
  },
  {
    why: 'payday 31 the day after a common February’s: the cycle runs from the 28th',
    picture: usual(31),
    today: noonInColombo('2027-03-01'),
    timeZone: COLOMBO,
    expected: figures({
      lastPayday: '2027-02-28',
      nextPayday: '2027-03-31',
      cycleDays: 31,
      daysLeft: 30,
      leftover: USUAL_LEFTOVER,
      daily: 250_000,
      assumedSpent: 250_000, // 7,750,000 − 250,000 × 30
    }),
  },
  {
    why: 'payday 29 in a leap February is the 29th itself: the 28th is the day before it',
    picture: usual(29),
    today: noonInColombo('2028-02-28'),
    timeZone: COLOMBO,
    expected: figures({
      lastPayday: '2028-01-29',
      nextPayday: '2028-02-29',
      cycleDays: 31,
      daysLeft: 1,
      leftover: USUAL_LEFTOVER,
      daily: 250_000,
      assumedSpent: 7_500_000,
    }),
  },
  {
    why: 'payday 30 in a leap February is the 29th: the day after it',
    picture: usual(30),
    today: noonInColombo('2028-03-01'),
    timeZone: COLOMBO,
    expected: figures({
      lastPayday: '2028-02-29',
      nextPayday: '2028-03-30',
      cycleDays: 30,
      daysLeft: 29,
      leftover: USUAL_LEFTOVER,
      daily: 258_300,
      assumedSpent: 259_300, // 7,750,000 − 258,300 × 29 (7,490,700)
    }),
  },
  {
    why: 'payday 31 in a leap February is the 29th, and today is that payday',
    picture: usual(31),
    today: noonInColombo('2028-02-29'),
    timeZone: COLOMBO,
    expected: figures({
      lastPayday: '2028-02-29',
      nextPayday: '2028-03-31',
      cycleDays: 31,
      daysLeft: 31,
      leftover: USUAL_LEFTOVER,
      daily: 250_000,
      assumedSpent: 0, // 31 days share 7,750,000 exactly
    }),
  },
  {
    why: 'payday 31 in a 30-day month is the 30th: it is the next payday',
    picture: usual(31),
    today: noonInColombo('2027-04-20'),
    timeZone: COLOMBO,
    expected: figures({
      lastPayday: '2027-03-31',
      nextPayday: '2027-04-30',
      cycleDays: 30,
      daysLeft: 10,
      leftover: USUAL_LEFTOVER,
      daily: 258_300,
      assumedSpent: 5_167_000, // 7,750,000 − 258,300 × 10
    }),
  },
  {
    why: 'payday 31 in a 30-day month: today is the 30th, that payday',
    picture: usual(31),
    today: noonInColombo('2027-04-30'),
    timeZone: COLOMBO,
    expected: figures({
      lastPayday: '2027-04-30',
      nextPayday: '2027-05-31',
      cycleDays: 31,
      daysLeft: 31,
      leftover: USUAL_LEFTOVER,
      daily: 250_000,
      assumedSpent: 0,
    }),
  },
  // Around payday.
  {
    why: 'today is payday: only the rounding is assumed spent',
    picture: usual(25),
    today: noonInColombo('2027-04-25'),
    timeZone: COLOMBO,
    expected: ON_PAYDAY_25_APRIL,
  },
  {
    why: 'the day before payday',
    picture: usual(25),
    today: noonInColombo('2027-04-24'),
    timeZone: COLOMBO,
    expected: DAY_BEFORE_PAYDAY_25_APRIL,
  },
  {
    why: 'the day after payday',
    picture: usual(25),
    today: noonInColombo('2027-04-26'),
    timeZone: COLOMBO,
    expected: figures({
      lastPayday: '2027-04-25',
      nextPayday: '2027-05-25',
      cycleDays: 30,
      daysLeft: 29,
      leftover: USUAL_LEFTOVER,
      daily: 258_300,
      assumedSpent: 259_300,
    }),
  },
  {
    why: 'mid-cycle the share is the whole cycle’s, not the days left’s',
    picture: usual(25),
    today: noonInColombo('2027-04-15'),
    timeZone: COLOMBO,
    expected: figures({
      lastPayday: '2027-03-25',
      nextPayday: '2027-04-25',
      cycleDays: 31,
      daysLeft: 10,
      leftover: USUAL_LEFTOVER,
      daily: 250_000, // not 775,000: 7,750,000 over 31 days, not over the 10 left
      assumedSpent: 5_250_000,
    }),
  },
  {
    why: 'payday 1 on the last day of a month',
    picture: usual(1),
    today: noonInColombo('2027-04-30'),
    timeZone: COLOMBO,
    expected: figures({
      lastPayday: '2027-04-01',
      nextPayday: '2027-05-01',
      cycleDays: 30,
      daysLeft: 1,
      leftover: USUAL_LEFTOVER,
      daily: 258_300,
      assumedSpent: 7_491_700, // 7,750,000 − 258,300
    }),
  },
  {
    why: 'across the end of a year',
    picture: usual(25),
    today: noonInColombo('2027-01-05'),
    timeZone: COLOMBO,
    expected: figures({
      lastPayday: '2026-12-25',
      nextPayday: '2027-01-25',
      cycleDays: 31,
      daysLeft: 20,
      leftover: USUAL_LEFTOVER,
      daily: 250_000,
      assumedSpent: 2_750_000, // 7,750,000 − 250,000 × 20
    }),
  },
  // The money.
  {
    why: 'payments more than the salary: a negative leftover shows 0',
    picture: paidOn25th([
      { kind: 'rent', label: 'Rent', amount: lkr(9_000_000) },
      { kind: 'loan', label: 'Car loan', amount: lkr(7_000_000) },
    ]),
    today: noonInColombo('2027-04-10'),
    timeZone: COLOMBO,
    expected: figures({ ...MID_APRIL_DATES, leftover: -1_000_000, daily: 0, assumedSpent: 0 }),
  },
  {
    why: 'payments and savings that take the whole salary leave nothing',
    picture: paidOn25th([
      { kind: 'rent', label: 'Rent', amount: lkr(10_000_000) },
      { kind: 'savings', label: 'Savings', amount: lkr(5_000_000) },
    ]),
    today: noonInColombo('2027-04-10'),
    timeZone: COLOMBO,
    expected: figures({ ...MID_APRIL_DATES, leftover: 0, daily: 0, assumedSpent: 0 }),
  },
  {
    why: 'savings at 100 % of a salary in whole rupees leave nothing',
    picture: paidOn25th([{ kind: 'savings', label: 'Savings', percentBp: 10_000 }]),
    today: noonInColombo('2027-04-10'),
    timeZone: COLOMBO,
    expected: figures({ ...MID_APRIL_DATES, leftover: 0, daily: 0, assumedSpent: 0 }),
  },
  {
    why: 'savings at 100 % round down to the rupee, so a salary’s cents are left, too few for a rupee a day',
    picture: paidOn25th([{ kind: 'savings', label: 'Savings', percentBp: 10_000 }], 15_000_050),
    today: noonInColombo('2027-04-10'),
    timeZone: COLOMBO,
    // 100 % of 150,000.50 is 150,000.00 saved; 0.50 left over 31 days is 1 cent a day, cut to 0.
    expected: figures({ ...MID_APRIL_DATES, leftover: 50, daily: 0, assumedSpent: 50 }),
  },
  {
    why: 'savings fixed at the whole salary, with a bill on top',
    picture: paidOn25th([
      { kind: 'bills', label: 'Electricity', amount: lkr(1_250_000) },
      { kind: 'savings', label: 'Savings', amount: lkr(15_000_000) },
    ]),
    today: noonInColombo('2027-04-10'),
    timeZone: COLOMBO,
    expected: figures({ ...MID_APRIL_DATES, leftover: -1_250_000, daily: 0, assumedSpent: 0 }),
  },
  {
    why: 'a percent of a salary with cents rounds down to the rupee',
    picture: paidOn25th(
      [
        { kind: 'rent', label: 'Rent', amount: lkr(4_000_000) },
        { kind: 'savings', label: 'Savings', percentBp: 1250 },
      ],
      12_345_678,
    ),
    today: noonInColombo('2027-04-25'),
    timeZone: COLOMBO,
    // 12.5 % of 123,456.78 is 15,432.0975: 15,432.00 saved. 123,456.78 − 40,000.00 − 15,432.00 = 68,024.78,
    // over 30 days 2,267.49…: 2,267.00 a day, and 68,024.78 − 68,010.00 = 14.78 is the rounding.
    expected: figures({
      lastPayday: '2027-04-25',
      nextPayday: '2027-05-25',
      cycleDays: 30,
      daysLeft: 30,
      leftover: 6_802_478,
      daily: 226_700,
      assumedSpent: 1478,
    }),
  },
  {
    why: 'a leftover too small for a rupee a day',
    picture: paidOn25th([{ kind: 'rent', label: 'Rent', amount: lkr(14_999_000) }]),
    today: noonInColombo('2027-04-10'),
    timeZone: COLOMBO,
    // Rs 10.00 over 31 days is 32 cents a day, cut down to 0: all of it counts as assumed.
    expected: figures({ ...MID_APRIL_DATES, leftover: 1000, daily: 0, assumedSpent: 1000 }),
  },
  {
    why: 'nothing paid monthly and no banks picked: the whole salary is left',
    picture: { version: 1, institutions: [], payday: 25, salary: lkr(15_000_000), monthly: [] },
    today: noonInColombo('2027-04-10'),
    timeZone: COLOMBO,
    // 15,000,000 / 31 = 483,870.9…: 483,800; 15,000,000 − 483,800 × 15 (7,257,000).
    expected: figures({ ...MID_APRIL_DATES, leftover: 15_000_000, daily: 483_800, assumedSpent: 7_743_000 }),
  },
  {
    why: 'every kind of payment, one kind twice, and fixed savings',
    picture: paidOn25th([
      { kind: 'rent', label: 'Rent', amount: lkr(4_500_000) },
      { kind: 'bills', label: 'Electricity', amount: lkr(1_250_000) },
      { kind: 'bills', label: 'Water', amount: lkr(600_000) },
      { kind: 'loan', label: 'Car loan', amount: lkr(2_000_000) },
      { kind: 'other', label: 'Gym', amount: lkr(300_000) },
      { kind: 'savings', label: 'Savings', amount: lkr(1_000_000) },
    ]),
    today: noonInColombo('2027-04-10'),
    timeZone: COLOMBO,
    // 15,000,000 − 9,650,000 = 5,350,000; / 31 = 172,580.6…: 172,500; − 172,500 × 15 (2,587,500).
    expected: figures({ ...MID_APRIL_DATES, leftover: 5_350_000, daily: 172_500, assumedSpent: 2_762_500 }),
  },
  {
    why: 'the largest salary, nothing paid monthly',
    picture: { version: 1, institutions: ['boc'], payday: 1, salary: lkr(10_000_000_000), monthly: [] },
    today: noonInColombo('2027-01-15'),
    timeZone: COLOMBO,
    // 10,000,000,000 / 31 = 322,580,645.1…: 322,580,600; − 322,580,600 × 17 (5,483,870,200).
    expected: figures({
      lastPayday: '2027-01-01',
      nextPayday: '2027-02-01',
      cycleDays: 31,
      daysLeft: 17,
      leftover: 10_000_000_000,
      daily: 322_580_600,
      assumedSpent: 4_516_129_800,
    }),
  },
  {
    why: 'the largest amounts: twenty monthly items at the largest amount each',
    picture: {
      version: 1,
      institutions: ['boc'],
      payday: 1,
      salary: lkr(10_000_000_000),
      monthly: largestItems(),
    },
    today: noonInColombo('2027-01-15'),
    timeZone: COLOMBO,
    // 10,000,000,000 − 20 × 10,000,000,000
    expected: figures({
      lastPayday: '2027-01-01',
      nextPayday: '2027-02-01',
      cycleDays: 31,
      daysLeft: 17,
      leftover: -190_000_000_000,
      daily: 0,
      assumedSpent: 0,
    }),
  },
  // Today is the calendar date in the time zone given.
  {
    why: 'midnight in Colombo: Colombo’s date counts, though in UTC it is still the day before',
    picture: usual(25),
    today: '2027-04-24T18:30:00.000Z',
    timeZone: COLOMBO,
    expected: ON_PAYDAY_25_APRIL,
  },
  {
    why: 'a millisecond before midnight in Colombo is still the day before payday',
    picture: usual(25),
    today: '2027-04-24T18:29:59.999Z',
    timeZone: COLOMBO,
    expected: DAY_BEFORE_PAYDAY_25_APRIL,
  },
  {
    why: 'the same moment read in UTC is the day before payday',
    picture: usual(25),
    today: '2027-04-24T18:30:00.000Z',
    timeZone: 'UTC',
    expected: DAY_BEFORE_PAYDAY_25_APRIL,
  },
  {
    why: 'a zone behind UTC: still the evening before payday in New York',
    picture: usual(25),
    today: '2027-04-25T03:00:00.000Z',
    timeZone: 'America/New_York',
    expected: DAY_BEFORE_PAYDAY_25_APRIL,
  },
  {
    why: 'a zone far ahead of UTC: already payday in Kiritimati',
    picture: usual(25),
    today: '2027-04-24T10:00:00.000Z',
    timeZone: 'Pacific/Kiritimati',
    expected: ON_PAYDAY_25_APRIL,
  },
  {
    why: 'a time zone the device does not know reads as Colombo',
    picture: usual(25),
    today: '2027-04-24T18:30:00.000Z',
    timeZone: 'Mars/Olympus',
    expected: ON_PAYDAY_25_APRIL,
  },
  // Only an IANA name written exactly as the zone database writes it is known (D-196). JavaScript also
  // reads offsets and any letter case; Swift's TimeZone(identifier:) does not, so both read Colombo.
  {
    why: 'a zone name in the wrong letter case reads as Colombo, not New York',
    picture: usual(25),
    today: '2027-04-25T03:00:00.000Z', // payday in Colombo, still the 24th in New York
    timeZone: 'america/new_york',
    expected: ON_PAYDAY_25_APRIL,
  },
  {
    why: 'utc in lower case reads as Colombo, not UTC',
    picture: usual(25),
    today: '2027-04-24T18:30:00.000Z',
    timeZone: 'utc',
    expected: ON_PAYDAY_25_APRIL,
  },
  {
    why: 'an offset behind UTC is not a zone name: it reads as Colombo',
    picture: usual(25),
    today: '2027-04-25T03:00:00.000Z',
    timeZone: '-04:00',
    expected: ON_PAYDAY_25_APRIL,
  },
  {
    why: 'an offset ahead of UTC is not a zone name: it reads as Colombo',
    picture: usual(25),
    today: '2027-04-24T10:00:00.000Z', // already the 25th at +14:00, still the 24th in Colombo
    timeZone: '+14:00',
    expected: DAY_BEFORE_PAYDAY_25_APRIL,
  },
  {
    why: 'no zone at all reads as Colombo',
    picture: usual(25),
    today: '2027-04-24T18:30:00.000Z',
    timeZone: '',
    expected: ON_PAYDAY_25_APRIL,
  },
  // Days are calendar days in the zone, never 86,400-second intervals: a cycle across a daylight-saving
  // change is an hour short or long, and dividing its seconds would lose or gain a day.
  {
    why: 'a cycle across the spring daylight-saving change in New York is still 31 days',
    picture: usual(1),
    today: '2027-03-20T16:00:00.000Z', // noon EDT; clocks went forward on 14 Mar
    timeZone: 'America/New_York',
    expected: figures({
      lastPayday: '2027-03-01',
      nextPayday: '2027-04-01',
      cycleDays: 31,
      daysLeft: 12,
      leftover: USUAL_LEFTOVER,
      daily: 250_000,
      assumedSpent: 4_750_000, // 7,750,000 − 250,000 × 12
    }),
  },
  {
    why: 'the days left across the spring daylight-saving change in New York',
    picture: usual(1),
    today: '2027-03-10T17:00:00.000Z', // noon EST, four days before the change
    timeZone: 'America/New_York',
    expected: figures({
      lastPayday: '2027-03-01',
      nextPayday: '2027-04-01',
      cycleDays: 31,
      daysLeft: 22,
      leftover: USUAL_LEFTOVER,
      daily: 250_000,
      assumedSpent: 2_250_000, // 7,750,000 − 250,000 × 22
    }),
  },
  {
    why: 'a cycle across the autumn daylight-saving change in New York is still 30 days',
    picture: usual(1),
    today: '2027-11-20T17:00:00.000Z', // noon EST; clocks went back on 7 Nov
    timeZone: 'America/New_York',
    expected: figures({
      lastPayday: '2027-11-01',
      nextPayday: '2027-12-01',
      cycleDays: 30,
      daysLeft: 11,
      leftover: USUAL_LEFTOVER,
      daily: 258_300,
      assumedSpent: 4_908_700, // 7,750,000 − 258,300 × 11 (2,841,300)
    }),
  },
  // The zone can change the year as well as the day.
  {
    why: 'already New Year’s Day, and payday, in Kiritimati while UTC is still on 31 December',
    picture: usual(1),
    today: '2027-12-31T20:00:00.000Z', // 10:00 on 1 Jan 2028 in Kiritimati
    timeZone: 'Pacific/Kiritimati',
    expected: figures({
      lastPayday: '2028-01-01',
      nextPayday: '2028-02-01',
      cycleDays: 31,
      daysLeft: 31,
      leftover: USUAL_LEFTOVER,
      daily: 250_000,
      assumedSpent: 0,
    }),
  },
  {
    why: 'the same moment read in UTC is the last day of the year, the day before payday',
    picture: usual(1),
    today: '2027-12-31T20:00:00.000Z',
    timeZone: 'UTC',
    expected: figures({
      lastPayday: '2027-12-01',
      nextPayday: '2028-01-01',
      cycleDays: 31,
      daysLeft: 1,
      leftover: USUAL_LEFTOVER,
      daily: 250_000,
      assumedSpent: 7_500_000,
    }),
  },
  {
    why: 'still the old year in New York when UTC has reached New Year’s Day',
    picture: usual(1),
    today: '2028-01-01T03:00:00.000Z', // 22:00 on 31 Dec 2027 in New York
    timeZone: 'America/New_York',
    expected: figures({
      lastPayday: '2027-12-01',
      nextPayday: '2028-01-01',
      cycleDays: 31,
      daysLeft: 1,
      leftover: USUAL_LEFTOVER,
      daily: 250_000,
      assumedSpent: 7_500_000,
    }),
  },
  {
    why: 'no salary: no figure',
    picture: { ...usual(25), salary: null },
    today: noonInColombo('2027-04-10'),
    timeZone: COLOMBO,
    expected: { state: 'no_salary' },
  },
];
