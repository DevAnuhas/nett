import { describe, expect, it } from 'vitest';
import { NettError } from '../../../src/errors.ts';
import {
  assertInstitution,
  createAccountSchema,
  parseInput,
  setPlanSchema,
} from '../../../src/planning/validate.ts';

const ID = '00000000-0000-4000-8000-000000000001';
const ID2 = '00000000-0000-4000-8000-000000000002';

function plan(input: unknown) {
  return parseInput(setPlanSchema, input, 'plan');
}

function rejects(input: unknown): NettError {
  try {
    plan(input);
  } catch (error) {
    if (error instanceof NettError) return error;
    throw error;
  }
  throw new Error('expected invalid_input');
}

describe('setPlanSchema', () => {
  it('accepts every section in its documented shape', () => {
    const inputs = [
      { section: 'savings', mode: 'percent', value: 2000, fromAccountId: ID, toAccountId: ID2 },
      { section: 'savings', mode: 'none', value: 0 },
      { section: 'reserved', amountMinor: 0 },
      { section: 'income', name: 'Salary', isSalary: true, expectedMinor: 25_000_000, expectedDay: 25 },
      { section: 'income', accountId: ID, isSalary: false, payerPattern: null },
      { section: 'cap', categoryId: ID, capMinor: null },
      {
        section: 'shared_bill',
        template: {
          name: 'Phone',
          matchPattern: 'sample telco',
          myCategoryId: ID,
          myWeight: 1,
          shares: [{ personId: ID2, weight: 1 }],
        },
      },
      {
        section: 'goal',
        goal: { name: 'Land', targetMode: 'per_unit', unitPriceMinor: 150_000_000, quantityMilli: 10_000 },
      },
      { section: 'holding', holding: { kind: 'mmf', name: 'Sample MMF', unitsMicro: 1_000_000 } },
      { section: 'holding_price', holdingId: ID, priceMicro: 35_456_700, asOf: '2026-11-28' },
      { section: 'project', project: { name: 'Kitchen', budgetMinor: null } },
      { section: 'savings_decision', cycleId: ID, decision: 'confirm', amountMinor: 100 },
    ];
    for (const input of inputs) expect(plan(input).section).toBe(input.section);
  });

  it('normalises patterns', () => {
    const parsed = plan({
      section: 'income',
      name: 'Salary',
      isSalary: true,
      payerPattern: '  sample   employer ',
    });
    expect(parsed).toMatchObject({ payerPattern: 'SAMPLE EMPLOYER' });
  });

  it.each([
    [{ section: 'savings', mode: 'percent', value: 0 }, 'value'],
    [{ section: 'savings', mode: 'percent', value: 10_001 }, 'value'],
    [{ section: 'savings', mode: 'fixed', value: 0 }, 'value'],
    [{ section: 'savings', mode: 'fixed', value: 12.5 }, 'value'],
    [{ section: 'reserved', amountMinor: -1 }, 'amountMinor'],
    [{ section: 'reserved', amountMinor: 2 ** 53 }, 'amountMinor'],
    [{ section: 'reserved', amount: 100 }, 'amount'],
    [{ section: 'income', isSalary: true }, 'accountId'],
    [{ section: 'income', name: 'Salary', isSalary: true, expectedDay: 32 }, 'expectedDay'],
    [{ section: 'cap', categoryId: 'groceries', capMinor: 100 }, 'categoryId'],
    [{ section: 'cap', categoryId: ID, capMinor: 0 }, 'capMinor'],
    [{ section: 'holding_price', holdingId: ID, priceMicro: 1, asOf: '2026-02-30' }, 'asOf'],
    [{ section: 'goal', goal: { name: 'X', targetMode: 'fixed', depositBps: 0 } }, 'goal.depositBps'],
    [
      { section: 'goal', goal: { name: 'X', targetMode: 'fixed', fundingAccountIds: [ID, ID] } },
      'goal.fundingAccountIds',
    ],
    [{ section: 'goal', goal: { name: '   ', targetMode: 'fixed' } }, 'goal.name'],
    [
      {
        section: 'shared_bill',
        template: {
          name: 'P',
          matchPattern: 'TELCO',
          myCategoryId: ID,
          myWeight: 1,
          shares: [
            { personId: ID2, weight: 1 },
            { personId: ID2, weight: 2 },
          ],
        },
      },
      'template.shares',
    ],
    [
      {
        section: 'shared_bill',
        template: { name: 'P', matchPattern: 'TELCO', myCategoryId: ID, myWeight: 1, shares: [] },
      },
      'template.shares',
    ],
    [{ section: 'savings_decision', cycleId: ID, decision: 'maybe' }, 'decision'],
    [{ section: 'nope' }, 'section'],
  ])('rejects %j (problem at %s)', (input, where) => {
    const error = rejects(input);
    expect(error.code).toBe('invalid_input');
    expect(error.message).toContain(where);
  });
});

describe('createAccountSchema', () => {
  it('rejects system kinds and bad currencies', () => {
    expect(() => parseInput(createAccountSchema, { kind: 'equity', name: 'X' }, 'account')).toThrow(
      NettError,
    );
    expect(() =>
      parseInput(createAccountSchema, { kind: 'bank', name: 'X', currency: 'lkr' }, 'account'),
    ).toThrow(NettError);
  });
  it('trims names', () => {
    expect(parseInput(createAccountSchema, { kind: 'person', name: '  Kamal ' }, 'account').name).toBe(
      'Kamal',
    );
  });
});

/** The refusal assertInstitution gives this place and code. */
function refusal(kind: Parameters<typeof assertInstitution>[0], bankCode: string): string {
  try {
    assertInstitution(kind, bankCode);
  } catch (error) {
    if (error instanceof NettError && error.code === 'invalid_input') return error.message;
    throw error;
  }
  throw new Error(`expected ${kind} ${bankCode} to be refused`);
}

describe('assertInstitution', () => {
  it.each([
    ['bank', 'combank'],
    ['credit_card', 'sampath'],
    ['wallet', 'paypal'],
  ] as const)('takes %s %s: a bank on an account or a card, a provider on a wallet', (kind, code) => {
    expect(() => {
      assertInstitution(kind, code);
    }).not.toThrow();
  });

  it.each([
    ['bank', 'visa', 'Visa is a card network, not a bank'],
    ['credit_card', 'visa', 'Visa is a card network, not a bank'],
    ['credit_card', 'amex', 'American Express is a card network, not a bank'],
    ['bank', 'frimi', 'FriMi is a wallet, not a bank'],
    ['credit_card', 'paypal', 'PayPal is a wallet, not a bank'],
    ['wallet', 'combank', 'Commercial Bank of Ceylon is a bank, not a wallet provider'],
    ['wallet', 'mastercard', 'Mastercard is a card network, not a wallet provider'],
    ['bank', 'samplebank', 'Unknown bank or wallet: samplebank'],
    ['cash', 'genie', 'Only bank accounts, credit cards and wallets have a bank or provider'],
  ] as const)('refuses %s %s, naming what it is and what the place needs', (kind, code, message) => {
    expect(refusal(kind, code)).toBe(message);
  });
});
