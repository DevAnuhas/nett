/** Money-in questions (§6.1): best guess order, "Sold something" always on offer, never Salary unmatched. */
import { describe, expect, it } from 'vitest';
import {
  isOneOffCredit,
  ONE_OFF_FLOOR,
  personOverpaidQuestion,
  transferOrSpendQuestion,
} from '../../src/questions/index.ts';
import type { MoneyInSignals, OptionPool } from '../../src/questions/index.ts';
import type { Money, QuestionDraft } from '../../src/types.ts';

const env = { thresholdMajor: 10_000 };
const SALARY: Money = { minor: 25_000_000, currency: 'LKR' };
const LKR = (minor: number): Money => ({ minor, currency: 'LKR' });

function pool(over: Partial<OptionPool> = {}): OptionPool {
  return {
    categories: [{ id: 'groceries', name: 'Groceries' }],
    people: [
      { id: 'ama', name: 'Ama Perera', owesMeMinor: 100_000 },
      { id: 'nimal', name: 'Nimal Fernando', owesMeMinor: 100_000 },
      { id: 'kamal', name: 'Kamal Silva', owesMeMinor: 5_000_000 },
    ],
    ownPlaces: [
      { id: 'combank', name: 'ComBank', kind: 'bank' },
      { id: 'sampath', name: 'Sampath savings', kind: 'bank' },
    ],
    incomeSources: [
      { id: 'salary', name: 'Salary', role: null },
      { id: 'interest', name: 'Interest', role: 'interest' },
      { id: 'other-income', name: 'Other income', role: 'other_income' },
    ],
    largestSalary: SALARY,
    ...over,
  };
}

function moneyIn(input: {
  amount: Money;
  counterparty?: string | null;
  pool?: OptionPool;
  signals?: MoneyInSignals;
}): QuestionDraft {
  return transferOrSpendQuestion({
    env,
    subject: { kind: 'new' },
    facts: {
      amount: input.amount,
      direction: 'in',
      date: '2026-10-03',
      counterparty: input.counterparty ?? null,
      preposition: 'to',
      placeName: 'ComBank',
    },
    pool: input.pool ?? pool(),
    placeId: 'combank',
    ...(input.signals ? { moneyIn: input.signals } : {}),
  });
}

const labels = (q: QuestionDraft) => q.options.map((o) => o.label);
const best = (q: QuestionDraft) => q.options.find((o) => o.id === q.bestOptionId)?.label;

describe('money-in best guess', () => {
  it('1. an own place the description names comes first', () => {
    const q = moneyIn({
      amount: LKR(100_000),
      signals: { ownPlaces: [{ id: 'sampath', name: 'Sampath savings' }] },
    });
    expect(labels(q).slice(0, 2)).toStrictEqual(['Transfer from Sampath savings', 'Ama Perera paid me back']);
  });

  it('1. never offers the credited place itself as the other side', () => {
    const q = moneyIn({ amount: LKR(30_000), signals: { ownPlaces: [{ id: 'combank', name: 'ComBank' }] } });
    expect(labels(q)).not.toContain('Transfer from ComBank');
  });

  it('2. a person named by payee alias beats an income profile and a one-off size', () => {
    const q = moneyIn({
      amount: LKR(200_000_000),
      signals: {
        people: [{ id: 'kamal', name: 'Kamal Silva' }],
        incomeSources: [{ id: 'salary', name: 'Salary' }],
      },
    });
    expect(labels(q).slice(0, 3)).toStrictEqual([
      'Kamal Silva paid me back',
      'Salary',
      'Sold something (not income)',
    ]);
  });

  it('2. people owing exactly the amount lead, both when they tie (D-025)', () => {
    const q = moneyIn({ amount: LKR(100_000) });
    expect(labels(q)).toStrictEqual([
      'Ama Perera paid me back',
      'Nimal Fernando paid me back',
      'Other income',
      'Sold something (not income)',
      'Something else',
    ]);
  });

  it('2. a person whose name the payer shares is a guess', () => {
    const q = moneyIn({ amount: LKR(30_000), counterparty: 'K SILVA' });
    expect(best(q)).toBe('Kamal Silva paid me back');
  });

  it('3. an income profile match makes its source the guess', () => {
    const q = moneyIn({
      amount: LKR(24_000_000),
      signals: { incomeSources: [{ id: 'salary', name: 'Salary' }] },
    });
    expect(labels(q).slice(0, 3)).toStrictEqual(['Salary', 'Other income', 'Sold something (not income)']);
  });

  it('4. a one-off large credit (3x the largest salary) guesses a sale', () => {
    const q = moneyIn({ amount: LKR(185_000_000), counterparty: 'SAMPLE AUTO TRADERS' });
    expect(labels(q)).toStrictEqual([
      'Sold something (not income)',
      'Other income',
      'Transfer from Sampath savings',
      'Salary',
      'Something else',
    ]);
    expect(q.options[0]).toMatchObject({ action: { type: 'asset_sale' }, rulable: false });
  });

  it('4. with no salary known, Rs 500,000.00 is the line', () => {
    const noSalary = pool({ largestSalary: null });
    expect([
      best(moneyIn({ amount: LKR(50_000_000), pool: noSalary })),
      best(moneyIn({ amount: LKR(49_999_999), pool: noSalary })),
    ]).toStrictEqual(['Sold something (not income)', 'Other income']);
  });

  it('5. otherwise Other income, never Salary without a profile match, and a sale is still offered', () => {
    const justUnderOneOff = moneyIn({ amount: LKR(74_999_999), counterparty: 'SAMPLE TRADERS' });
    const q = moneyIn({ amount: LKR(3_000_000), counterparty: 'SAMPLE TRADERS' });
    expect([best(justUnderOneOff), labels(q)]).toStrictEqual([
      'Other income',
      [
        'Other income',
        'Sold something (not income)',
        'Kamal Silva paid me back',
        'Transfer from Sampath savings',
        'Something else',
      ],
    ]);
  });

  it('always offers the sale, even with a caller guess and two signals ahead of it', () => {
    const q = transferOrSpendQuestion({
      env,
      subject: { kind: 'new' },
      facts: { amount: LKR(100_000), direction: 'in', date: '2026-10-03', counterparty: null },
      pool: pool(),
      placeId: 'combank',
      guess: { label: 'Interest', action: { type: 'income', incomeAccountId: 'interest' } },
      moneyIn: { ownPlaces: [{ id: 'sampath', name: 'Sampath savings' }] },
    });
    expect(q.options.map((o) => o.action.type)).toStrictEqual([
      'income',
      'transfer',
      'income',
      'asset_sale',
      'something_else',
    ]);
  });

  it('keeps money out as it was: no sale on offer', () => {
    const q = transferOrSpendQuestion({
      env,
      subject: { kind: 'new' },
      facts: { amount: LKR(185_000_000), direction: 'out', date: '2026-10-03', counterparty: 'K SILVA' },
      pool: pool(),
      placeId: 'combank',
    });
    expect(q.options.map((o) => o.action.type)).not.toContain('asset_sale');
  });
});

describe('isOneOffCredit', () => {
  it.each([
    [LKR(75_000_000), SALARY, true],
    [LKR(74_999_999), SALARY, false],
    [{ minor: 75_000_000, currency: 'USD' }, SALARY, false],
    [ONE_OFF_FLOOR, null, true],
    [LKR(ONE_OFF_FLOOR.minor - 1), null, false],
    [{ minor: 100_000_000, currency: 'USD' }, null, false],
    [LKR(50_000_000), LKR(0), true],
  ] as const)('%j against %j -> %s', (amount, salary, expected) => {
    expect(isOneOffCredit(amount, salary)).toBe(expected);
  });
});

function overpaid(paid: number, largestSalary: Money | null) {
  return personOverpaidQuestion({
    env,
    subject: { kind: 'existing', transactionId: 't1' },
    person: { id: 'ama', name: 'Ama Perera' },
    paid: LKR(paid),
    owed: LKR(100_000),
    date: '2026-10-03',
    pool: pool({ largestSalary }),
  });
}

describe('person_overpaid', () => {
  it('asks about the rest with Other income and a sale, none of it as a rule', () => {
    const q = overpaid(150_000, SALARY);
    expect({ labels: labels(q), rulable: q.options.some((o) => o.rulable) }).toStrictEqual({
      labels: [
        'I owe Ama Perera Rs 500.00',
        'Other income',
        'Sold something (not income)',
        'Salary',
        'Something else',
      ],
      rulable: false,
    });
  });

  it('puts the sale before Other income when the rest is a one-off', () => {
    expect(labels(overpaid(60_100_000, null)).slice(1, 3)).toStrictEqual([
      'Sold something (not income)',
      'Other income',
    ]);
  });
});

function moneyOut(counterparty: string | null, amount: Money, over: Partial<OptionPool> = {}, guess = false) {
  return transferOrSpendQuestion({
    env,
    subject: { kind: 'new' },
    facts: { amount, direction: 'out', date: '2026-10-03', counterparty, preposition: 'to' },
    pool: pool(over),
    placeId: 'combank',
    ...(guess
      ? {
          guess: {
            label: 'Groceries',
            hint: 'Your most used category',
            action: { type: 'categorize', categoryId: 'groceries' },
          },
        }
      : {}),
  });
}

describe('people as a best guess only on evidence (D-025)', () => {
  it('never offers a person for a shared surname: "R SILVA MASON" is not Kamal Silva', () => {
    const q = moneyOut('R SILVA MASON', LKR(1_500_000), {}, true);
    expect([labels(q), q.options[0]?.hint]).toStrictEqual([
      ['Groceries', 'Transfer to Sampath savings', 'Something else'],
      'Your most used category',
    ]);
  });

  it('offers the person a full name with initials names, ahead of a category guess', () => {
    const q = moneyOut('K SILVA', LKR(1_500_000), {}, true);
    expect(labels(q).slice(0, 2)).toStrictEqual(['Kamal Silva owes me', 'Groceries']);
  });

  it('offers paying back the person I owe exactly this amount, with no name at all', () => {
    const owed = [{ id: 'ama', name: 'Ama Perera', owesMeMinor: -1_500_000 }];
    expect(best(moneyOut(null, LKR(1_500_000), { people: owed }))).toBe('Paid Ama Perera back');
  });

  it('never guesses a person for money in from "R SILVA" either', () => {
    const q = moneyIn({ amount: LKR(6_000_000), counterparty: 'R SILVA' });
    expect([best(q), labels(q).some((l) => l.startsWith('Kamal'))]).toStrictEqual(['Other income', false]);
  });
});
