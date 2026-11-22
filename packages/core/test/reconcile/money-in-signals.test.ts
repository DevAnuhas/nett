/** What an unidentified credit's description says (money-in question signals, §6.1). */
import { describe, expect, it } from 'vitest';
import {
  daysFromPayday,
  incomeProfilesMatching,
  moneyInSignals,
  ownPlaceNamedIn,
  ownPlacesNamedIn,
  peopleNamedIn,
  personNamedIn,
} from '../../src/reconcile/index.ts';
import type { IncomeProfileRef } from '../../src/reconcile/index.ts';
import { BANK, context, SAMPATH } from './fixtures.ts';

describe('daysFromPayday', () => {
  it.each([
    ['2026-11-25', 25, 0],
    ['2026-11-22', 25, 3],
    ['2026-11-28', 25, 3],
    ['2026-12-01', 31, 1], // 30 Nov is November's 31st
    ['2026-03-01', 31, 1], // 28 Feb
    ['2026-01-02', 31, 2], // 31 Dec, across the year
    ['2026-02-14', 1, 13],
  ] as const)('%s with payday on the %i -> %i days', (date, day, expected) => {
    expect(daysFromPayday(date, day)).toBe(expected);
  });
});

describe('incomeProfilesMatching', () => {
  const salary: IncomeProfileRef = {
    accountId: 'inc-salary',
    name: 'Salary',
    payerPattern: 'SAMPLE EMPLOYER',
    expectedMinor: 25_000_000,
    expectedDay: 25,
  };
  const rent: IncomeProfileRef = {
    accountId: 'inc-rent',
    name: 'Rent received',
    payerPattern: null,
    expectedMinor: 23_000_000,
    expectedDay: null,
  };
  const ids = (description: string, amount: number, date: string) =>
    incomeProfilesMatching({ description, amount, date }, [salary, rent]).map((p) => p.accountId);

  it('matches the payer pattern on any day and amount', () => {
    expect(ids('SAMPLE EMPLOYER BONUS', 1000, '2026-11-10')).toStrictEqual(['inc-salary']);
  });

  it('matches the expected amount (±15 %) only near the expected day, closest amount first', () => {
    expect([
      ids('CEFT INWARD', 24_500_000, '2026-11-21'),
      ids('CEFT INWARD', 24_500_000, '2026-11-12'),
    ]).toStrictEqual([['inc-salary', 'inc-rent'], ['inc-rent']]);
  });

  it('matches nothing outside ±15 %, and lists a profile once when both rules hit', () => {
    expect([
      ids('CEFT INWARD', 29_000_000, '2026-11-25'),
      ids('SAMPLE EMPLOYER', 28_000_000, '2026-11-25'),
    ]).toStrictEqual([[], ['inc-salary']]);
  });
});

describe('alias matches', () => {
  const ama = { id: 'p-ama', name: 'Ama Perera', payeePatterns: ['AMA PERERA'], owedMinor: 0 };
  const nimal = { id: 'p-nimal', name: 'Nimal Fernando', payeePatterns: ['NIMAL FERNANDO'], owedMinor: 0 };

  it('lists every person named; the single-match form gives up on several', () => {
    const text = 'AMA PERERA NIMAL FERNANDO';
    expect([
      peopleNamedIn(text, [ama, nimal]).map((p) => p.id),
      personNamedIn(text, [ama, nimal]),
    ]).toStrictEqual([['p-ama', 'p-nimal'], null]);
  });

  it('lists every other own place named; the single-match form gives up on several', () => {
    const places = [
      ...context().ownPlaces,
      {
        id: 'w',
        name: 'Wallet',
        kind: 'wallet' as const,
        aliases: [{ kind: 'payee_pattern' as const, value: 'SAMPLE WALLET' }],
      },
    ];
    const text = 'TO 8000000001 FROM 100000000001 SAMPLE WALLET';
    expect([
      ownPlacesNamedIn(text, places, BANK).map((p) => p.id),
      ownPlaceNamedIn(text, places, BANK),
    ]).toStrictEqual([[SAMPATH, 'w'], null]);
  });
});

describe('moneyInSignals', () => {
  it('names own places, people and income sources as question choices', () => {
    const ctx = context({
      people: [{ id: 'p-ama', name: 'Ama Perera', payeePatterns: ['AMA PERERA'], owedMinor: 0 }],
      incomeProfiles: [
        {
          accountId: 'inc-salary',
          name: 'Salary',
          payerPattern: 'SAMPLE EMPLOYER',
          expectedMinor: null,
          expectedDay: null,
        },
      ],
    });
    expect(
      moneyInSignals(ctx, {
        description: 'SAMPLE EMPLOYER AMA PERERA 100000000001',
        amount: 1000,
        date: '2026-11-25',
        placeId: BANK,
      }),
    ).toStrictEqual({
      ownPlaces: [ctx.ownPlaces[1]],
      people: [ctx.people[0]],
      incomeSources: [{ id: 'inc-salary', name: 'Salary' }],
    });
  });
});
