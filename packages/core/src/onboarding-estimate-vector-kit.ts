/**
 * What the estimate vectors share (onboarding-estimate-vectors.ts, onboarding-estimate-zone-vectors.ts):
 * the vector's shape, the usual pictures and the figures worked out by hand for them. Amounts are
 * synthetic.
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

export const COLOMBO = 'Asia/Colombo';
export const lkr = (minor: Minor): Money => ({ minor, currency: 'LKR' });

/** Noon in Colombo (06:30 UTC): the same calendar day in Colombo and in UTC. */
export const noonInColombo = (date: string): string => `${date}T06:30:00.000Z`;

/**
 * The picture most vectors share. Rs 150,000.00 take-home, less rent 45,000.00, electricity
 * 12,500.00 and 10 % savings (15,000.00), leaves 77,500.00 (7,750,000). Its daily share over a
 * cycle of 28 days is 2,767.00 (276,785.7 cut down), 29: 2,672.00, 30: 2,583.00, 31: 2,500.00.
 */
export function usual(payday: number): OnboardingPicture {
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
export const USUAL_LEFTOVER = 7_750_000;

/** A picture paid from Rs 150,000.00 on the 25th, with these monthly items. */
export function paidOn25th(
  monthly: OnboardingPicture['monthly'],
  salary: Minor = 15_000_000,
): OnboardingPicture {
  return { version: 1, institutions: ['hnb'], payday: 25, salary: lkr(salary), monthly };
}

export interface Figures {
  lastPayday: string;
  nextPayday: string;
  cycleDays: number;
  daysLeft: number;
  leftover: Minor;
  daily: Minor;
  assumedSpent: Minor;
}

export function figures(f: Figures): SafeToSpendEstimate {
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
export const ON_PAYDAY_25_APRIL = figures({
  lastPayday: '2027-04-25',
  nextPayday: '2027-05-25',
  cycleDays: 30,
  daysLeft: 30,
  leftover: USUAL_LEFTOVER,
  daily: 258_300,
  assumedSpent: 1000, // 7,750,000 − 258,300 × 30 (7,749,000): the rounding
});

/** Payday 25 seen on 24 Apr 2027: the last day of a 31-day cycle from 25 Mar. */
export const DAY_BEFORE_PAYDAY_25_APRIL = figures({
  lastPayday: '2027-03-25',
  nextPayday: '2027-04-25',
  cycleDays: 31,
  daysLeft: 1,
  leftover: USUAL_LEFTOVER,
  daily: 250_000,
  assumedSpent: 7_500_000, // 7,750,000 − 250,000 × 1
});

/** Payday 25, 10 Apr 2027: 15 days left of the 31-day cycle from 25 Mar. */
export const MID_APRIL_DATES = {
  lastPayday: '2027-03-25',
  nextPayday: '2027-04-25',
  cycleDays: 31,
  daysLeft: 15,
};

/** Twenty items at the largest amount each: nineteen payments and the savings. */
export function largestItems(): OnboardingPicture['monthly'] {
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
