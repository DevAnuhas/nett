import { describe, expect, it } from 'vitest';
import {
  cadenceToleranceDays,
  detectRecurringCharges,
  detectRecurringSeries,
  followingDate,
} from '../src/recurring.ts';
import type { ChargeObservation } from '../src/recurring.ts';

function observations(dates: readonly string[], description = 'Sample hosting'): ChargeObservation[] {
  return dates.map((date, i) => ({
    id: `sample-charge-${i}`,
    merchant: 'SAMPLE HOSTING',
    date,
    description,
    amount: { minor: 129_900, currency: 'LKR' },
  }));
}

function withAmount(
  input: readonly ChargeObservation[],
  index: number,
  amount: ChargeObservation['amount'],
): ChargeObservation[] {
  return input.map((charge, i) => (i === index ? { ...charge, amount } : charge));
}

describe('recurring statement evidence', () => {
  it('follows a month-end anchor across February and a shortened month', () => {
    const input = observations(['2026-01-31', '2026-02-28', '2026-03-31', '2026-04-30']);
    expect(detectRecurringCharges(input.toReversed(), '2026-05-04')).toStrictEqual([
      {
        merchant: 'SAMPLE HOSTING',
        amount: { minor: 129_900, currency: 'LKR' },
        cadence: 'monthly',
        evidence: input.map(({ id, date }) => ({ id, date })),
        nextExpected: '2026-05-31',
      },
    ]);
    expect(detectRecurringCharges(input, '2026-06-05')).toStrictEqual([]);
  });

  it('keeps month-end forecasts after February becomes the first observed charge', () => {
    const legacySpellings = observations(['2026-02-28', '2026-03-31', '2026-04-30', '2026-05-31']);
    legacySpellings[0]!.merchant = 'Sample hosting';
    legacySpellings[1]!.merchant = 'SAMPLE  HOSTING';
    expect(detectRecurringCharges(legacySpellings, '2026-06-02')).toMatchObject([
      { merchant: 'SAMPLE HOSTING', cadence: 'monthly', nextExpected: '2026-06-30' },
    ]);
  });

  it.each(['Sample reload', 'Sample TOP-UP', 'Sample prepaId airtime'])(
    'leaves %s unclassified',
    (description) => {
      const input = observations(['2026-01-04', '2026-02-04', '2026-03-04', '2026-04-04'], description);
      expect(detectRecurringCharges(input, '2026-04-10')).toStrictEqual([]);
    },
  );

  it('refuses inconsistent dates, mixed currencies, changed amounts, and duplicate evidence', () => {
    const same = observations(['2026-01-04', '2026-02-04', '2026-03-04', '2026-04-04']);
    const irregular = observations(['2026-01-04', '2026-02-14', '2026-03-04', '2026-04-04']);
    const currency = withAmount(same, 2, { minor: 129_900, currency: 'USD' });
    const repriced = withAmount(same, 3, { minor: 135_000, currency: 'LKR' });
    const repeated = observations(['2026-01-04', '2026-02-04', '2026-03-04', '2026-03-04']);
    const today = '2026-04-10';
    expect(
      [irregular, currency, repriced, repeated].map((list) => detectRecurringCharges(list, today)),
    ).toStrictEqual([[], [], [], []]);
  });
});

describe('cadence steps', () => {
  it('steps one cadence on from a date', () => {
    expect(followingDate('2026-12-03', 'weekly')).toBe('2026-12-10');
    expect(followingDate('2026-12-15', 'monthly')).toBe('2027-01-15');
    expect(followingDate('2026-11-15', 'quarterly')).toBe('2027-02-15');
    expect(followingDate('2026-12-15', 'yearly')).toBe('2027-12-15');
  });

  it('clamps a monthly step to a shorter month', () => {
    expect(followingDate('2027-01-31', 'monthly')).toBe('2027-02-28');
  });

  it('gives the days a charge may sit from its expected date, as detection allows', () => {
    expect(cadenceToleranceDays('weekly')).toBe(1);
    expect(cadenceToleranceDays('monthly')).toBe(2);
    expect(cadenceToleranceDays('quarterly')).toBe(2);
    expect(cadenceToleranceDays('yearly')).toBe(3);
  });
});

describe('detectRecurringSeries (confirmed series that missed a charge)', () => {
  const monthly = observations(['2026-01-31', '2026-02-28', '2026-03-31', '2026-04-30']);

  it('reports a plausible series exactly as detectRecurringCharges does, marked not lapsed', () => {
    const [series] = detectRecurringSeries(monthly, '2026-05-04');
    expect(series).toStrictEqual({ ...detectRecurringCharges(monthly, '2026-05-04')[0], lapsed: false });
  });

  it('keeps a series whose next charge is overdue past the tolerance, with the estimate it missed', () => {
    const series = detectRecurringSeries(monthly, '2026-06-05');
    expect(series.map((s) => [s.cadence, s.nextExpected, s.lapsed])).toStrictEqual([
      ['monthly', '2026-05-31', true],
    ]);
    // Suggestions never offer a lapsed series.
    expect(detectRecurringCharges(monthly, '2026-06-05')).toStrictEqual([]);
  });

  it('marks a weekly series lapsed one day past its tolerance', () => {
    const weekly = observations(['2026-11-03', '2026-11-10', '2026-11-17', '2026-11-24', '2026-12-01']);
    expect(detectRecurringSeries(weekly, '2026-12-09').map((s) => [s.nextExpected, s.lapsed])).toStrictEqual([
      ['2026-12-08', false],
    ]);
    expect(detectRecurringSeries(weekly, '2026-12-10').map((s) => [s.nextExpected, s.lapsed])).toStrictEqual([
      ['2026-12-08', true],
    ]);
  });

  it('still finds nothing where the evidence does not fit a cadence', () => {
    const uneven = observations(['2026-01-31', '2026-02-14', '2026-03-31', '2026-04-30']);
    expect(detectRecurringSeries(uneven, '2026-06-05')).toStrictEqual([]);
  });
});
