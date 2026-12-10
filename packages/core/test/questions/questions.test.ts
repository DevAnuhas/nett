import { describe, expect, it } from 'vitest';
import type { QuestionDraft } from '../../src/types.ts';
import {
  amountMismatchQuestion,
  buildOptions,
  cancelAmbiguousQuestion,
  cashCountQuestion,
  categorizeQuestion,
  feePatternQuestion,
  importMayPush,
  isUrgent,
  movementLine,
  neverPostedQuestion,
  NO_BEST_OPTION,
  OTHER_OPTION,
  personOverpaidQuestion,
  routeAccountQuestion,
  smsUnsureQuestion,
  transferOrSpendQuestion,
  txnDedupeKey,
  withTransactionId,
} from '../../src/questions/index.ts';
import type { OptionPool } from '../../src/questions/index.ts';

const env = { thresholdMajor: 10_000 };
const pool: OptionPool = {
  categories: [
    { id: 'groceries', name: 'Groceries' },
    { id: 'eating-out', name: 'Eating out' },
    { id: 'rent', name: 'Rent' },
    { id: 'shopping', name: 'Shopping' },
  ],
  people: [
    { id: 'kamal', name: 'Kamal Perera', owesMeMinor: 300_000 },
    { id: 'ama', name: 'Ama', owesMeMinor: 0 },
  ],
  ownPlaces: [
    { id: 'combank', name: 'ComBank', kind: 'bank' },
    { id: 'sampath', name: 'Sampath', kind: 'bank' },
  ],
  incomeSources: [
    { id: 'salary', name: 'Salary' },
    { id: 'other-income', name: 'Other income', role: 'other_income' },
  ],
};

/** Shape every draft must have (§6.1). */
function wellFormed(q: QuestionDraft): boolean {
  const ids = q.options.map((o) => o.id);
  const last = q.options.at(-1);
  return (
    q.options.length >= 2 &&
    q.options.length <= 5 &&
    last?.id === 'other' &&
    last.action.type === 'something_else' &&
    new Set(ids).size === ids.length &&
    q.bestOptionId === q.options[0]?.id &&
    !q.prompt.includes('\n') &&
    q.dedupeKey.length > 0
  );
}

describe('buildOptions', () => {
  it('keeps the best guess first, caps at four, appends other and drops duplicates', () => {
    const { options, bestOptionId } = buildOptions([
      { label: 'Rent', action: { type: 'categorize', categoryId: 'rent' } },
      { label: 'Rent again', action: { type: 'categorize', categoryId: 'rent' } },
      { label: 'Groceries', action: { type: 'categorize', categoryId: 'groceries' } },
      { label: 'Void', action: { type: 'void', reason: 'cancelled' } },
      { label: 'Keep', action: { type: 'keep' } },
      { label: 'Fifth', action: { type: 'categorize', categoryId: 'shopping' } },
    ]);
    expect(bestOptionId).toBe('a');
    expect(options.map((o) => [o.id, o.label])).toStrictEqual([
      ['a', 'Rent'],
      ['b', 'Groceries'],
      ['c', 'Void'],
      ['d', 'Keep'],
      ['other', 'Something else'],
    ]);
  });

  it('marks only classifying actions as rulable unless overridden', () => {
    const { options } = buildOptions([
      { label: 'Rent', action: { type: 'categorize', categoryId: 'rent' } },
      { label: 'Kamal', action: { type: 'person', personId: 'k' }, rulable: false },
      { label: 'Void', action: { type: 'void', reason: 'x' } },
    ]);
    expect(options.map((o) => o.rulable)).toStrictEqual([true, false, false, false]);
  });

  it('refuses an empty choice list', () => {
    expect(() => buildOptions([])).toThrow(RangeError);
    expect(() => buildOptions([{ label: 'x', action: { type: 'something_else' } }])).toThrow(RangeError);
  });
});

describe('instant pushes from a statement import (contracts-5 §A)', () => {
  const at = '2026-12-02T10:00:00+05:30';

  it.each([
    ['2026-11-18', true], // 14 days before the import's day: still pushes
    ['2026-11-17', false], // 15 days: history, the queue and the digest only
    ['2026-08-01', false],
    ['2026-12-02', true],
    ['2026-12-05', true], // a date after the import (a bank's posting quirk) is not history
  ])('a payment on %s may push: %s', (date, expected) => {
    expect(importMayPush(date, at, 'Asia/Colombo')).toBe(expected);
  });

  it('counts days in the owner’s zone, not UTC', () => {
    // 20:00 UTC on 1 Dec is already 2 Dec in Colombo.
    expect([
      importMayPush('2026-11-17', '2026-12-01T20:00:00Z', 'Asia/Colombo'),
      importMayPush('2026-11-17', '2026-12-01T20:00:00Z', 'UTC'),
    ]).toStrictEqual([false, true]);
  });
});

describe('urgency', () => {
  it('is urgent at or above the threshold in the amount currency', () => {
    expect(isUrgent('categorize', { minor: 1_000_000, currency: 'LKR' }, 10_000)).toBe(true);
    expect(isUrgent('categorize', { minor: -1_000_000, currency: 'LKR' }, 10_000)).toBe(true);
    expect(isUrgent('categorize', { minor: 999_999, currency: 'LKR' }, 10_000)).toBe(false);
    expect(isUrgent('categorize', { minor: 10_000, currency: 'JPY' }, 10_000)).toBe(true);
  });

  it.each(['cancel_ambiguous', 'never_posted', 'amount_mismatch', 'route_account'] as const)(
    '%s is always urgent',
    (kind) => {
      expect(isUrgent(kind, null, 10_000)).toBe(true);
    },
  );
});

describe('dedupe keys', () => {
  it('use the transaction id, with a placeholder until it exists', () => {
    expect(txnDedupeKey('t1', 'categorize')).toBe('txn:t1:categorize');
    expect(withTransactionId(txnDedupeKey(null, 'categorize'), 't9')).toBe('txn:t9:categorize');
    expect(withTransactionId('fee_pattern:sampath:atm_folded:3000', 't9')).toBe(
      'fee_pattern:sampath:atm_folded:3000',
    );
  });
});

describe('movementLine', () => {
  it.each([
    [{ direction: 'out', counterparty: 'K PERERA', preposition: 'to' }, 'Rs 15,000.00 to K PERERA on 3 Nov'],
    [{ direction: 'out', counterparty: 'SAMPLE CAFE' }, 'Rs 15,000.00 at SAMPLE CAFE on 3 Nov'],
    [{ direction: 'out', counterparty: null, placeName: 'ComBank' }, 'Rs 15,000.00 out of ComBank on 3 Nov'],
    [{ direction: 'in', counterparty: 'K PERERA' }, 'Rs 15,000.00 from K PERERA on 3 Nov'],
    [{ direction: 'in', counterparty: null, placeName: 'ComBank' }, 'Rs 15,000.00 into ComBank on 3 Nov'],
    [{ direction: 'in', counterparty: null }, 'Rs 15,000.00 received on 3 Nov'],
  ] as const)('%j -> %s', (facts, expected) => {
    expect(
      movementLine({ amount: { minor: 1_500_000, currency: 'LKR' }, date: '2026-11-03', ...facts }),
    ).toBe(expected);
  });
});

describe('categorize and transfer_or_spend', () => {
  const kPerera = {
    amount: { minor: 1_500_000, currency: 'LKR' },
    direction: 'out' as const,
    date: '2026-11-03',
    counterparty: 'K PERERA',
    preposition: 'to' as const,
  };

  it('asks the contract example prompt with a matching person first', () => {
    const q = transferOrSpendQuestion({
      env,
      subject: { kind: 'new' },
      facts: kPerera,
      pool,
      placeId: 'combank',
    });
    expect(q.prompt).toBe('Rs 15,000.00 to K PERERA on 3 Nov. What was it?');
    expect(q.options.map((o) => o.label)).toStrictEqual([
      'Kamal Perera owes me',
      'Groceries',
      'Eating out',
      'Transfer to Sampath',
      'Something else',
    ]);
    expect(q).toMatchObject({
      kind: 'transfer_or_spend',
      urgent: true,
      dedupeKey: 'txn:new:transfer_or_spend',
    });
    expect(wellFormed(q)).toBe(true);
  });

  it('guesses Other income for money in nobody is named for, then a sale, a debtor and an own place', () => {
    const q = transferOrSpendQuestion({
      env,
      subject: { kind: 'existing', transactionId: 't1' },
      facts: { ...kPerera, direction: 'in', counterparty: null, amount: { minor: 200_000, currency: 'LKR' } },
      pool,
      placeId: 'sampath',
    });
    expect(q.options.map((o) => o.label)).toStrictEqual([
      'Other income',
      'Sold something (not income)',
      'Kamal Perera paid me back',
      'Transfer from ComBank',
      'Something else',
    ]);
    expect(q).toMatchObject({ urgent: false, dedupeKey: 'txn:t1:transfer_or_spend' });
  });

  it('puts the guess first for categorize and stays below the threshold', () => {
    const q = categorizeQuestion({
      env,
      subject: { kind: 'new' },
      facts: {
        ...kPerera,
        counterparty: 'SAMPLE CAFE',
        preposition: 'at',
        amount: { minor: 85_000, currency: 'LKR' },
      },
      pool,
      guess: { label: 'Eating out', action: { type: 'categorize', categoryId: 'eating-out' } },
    });
    expect(q.options.map((o) => o.label)).toStrictEqual([
      'Eating out',
      'Groceries',
      'Rent',
      'Something else',
    ]);
    expect(q.options.slice(0, 3).every((o) => o.rulable)).toBe(true);
    expect(q.urgent).toBe(false);
    expect(wellFormed(q)).toBe(true);
  });
});

describe('other kinds', () => {
  it('cancel_ambiguous names no merchant when the cancel could not be read', () => {
    const q = cancelAmbiguousQuestion({
      env,
      merchantPrefix: '',
      placeName: 'ComBank debit card',
      eventId: 'e2',
      candidates: [],
    });
    expect(q.prompt).toBe('A purchase on ComBank debit card was cancelled. Which one?');
  });

  it('cancel_ambiguous lists candidates and a way out', () => {
    const q = cancelAmbiguousQuestion({
      env,
      merchantPrefix: 'SAMPLE FOOD DELIVERY',
      placeName: 'ComBank debit card',
      eventId: 'e1',
      candidates: [
        {
          transactionId: 't1',
          amount: { minor: 125_000, currency: 'LKR' },
          merchant: 'SAMPLE FOOD DELIVERY',
          date: '2026-11-28',
        },
        {
          transactionId: 't2',
          amount: { minor: 90_000, currency: 'LKR' },
          merchant: 'SAMPLE FOOD DELIVERY',
          date: '2026-11-27',
        },
      ],
    });
    expect(q.options.map((o) => o.action.type)).toStrictEqual([
      'void_transaction',
      'void_transaction',
      'keep',
      'something_else',
    ]);
    expect(q.options[0]?.label).toBe('Rs 1,250.00 at SAMPLE FOOD DELIVERY, 28 Nov');
    expect(q).toMatchObject({ urgent: true, dedupeKey: 'event:e1:cancel_ambiguous' });
    expect(wellFormed(q)).toBe(true);
  });

  it('fee_pattern is asked once per bank and remainder', () => {
    const q = feePatternQuestion({
      env,
      subject: { kind: 'new' },
      bankCode: 'sampath',
      placeName: 'Sampath',
      amount: { minor: 503_000, currency: 'LKR' },
      remainderMinor: 3000,
      date: '2026-11-26',
    });
    expect(q.prompt).toBe('Rs 5,030.00 from an ATM on 26 Nov (Sampath). Was Rs 30.00 of it a fee?');
    expect(q.options.map((o) => o.action)).toStrictEqual([
      { type: 'fee_split', feeMinor: 3000 },
      { type: 'no_fee' },
      { type: 'something_else' },
    ]);
    expect(q.dedupeKey).toBe('fee_pattern:sampath:atm_folded:3000');
    expect(q.options.some((o) => o.rulable)).toBe(false);
  });

  it('never_posted offers cancelled / pending / the probable row', () => {
    const q = neverPostedQuestion({
      env,
      transactionId: 't1',
      placeName: 'ComBank',
      facts: {
        amount: { minor: 85_000, currency: 'LKR' },
        direction: 'out',
        date: '2026-11-03',
        counterparty: 'SAMPLE CAFE',
      },
      probableRow: { transactionId: 't2', amount: { minor: 90_000, currency: 'LKR' }, date: '2026-11-04' },
    });
    expect(q.prompt).toBe(
      'Rs 850.00 at SAMPLE CAFE on 3 Nov never showed up on the ComBank statement. What happened?',
    );
    expect(q.options.map((o) => o.label)).toStrictEqual([
      "It's the Rs 900.00 row on 4 Nov",
      'It was cancelled',
      "It's still pending",
      'Something else',
    ]);
    expect(q).toMatchObject({
      urgent: true,
      dedupeKey: 'txn:t1:never_posted',
      context: { duplicateOfTransactionId: 't2' },
    });
  });

  it('route_account offers existing places and a new one', () => {
    const q = routeAccountQuestion({
      env,
      bankCode: 'combank',
      bankName: 'ComBank',
      ref: { kind: 'card_last4', value: '9876' },
      candidates: [{ id: 'combank', name: 'ComBank savings' }],
      originalId: 'o1',
    });
    expect(q.prompt).toBe('A ComBank SMS mentions your card ending 9876. Which account is it?');
    expect(q.options.map((o) => o.action)).toStrictEqual([
      { type: 'route_account', accountId: 'combank' },
      { type: 'new_account', kind: 'credit_card', bankCode: 'combank' },
      { type: 'something_else' },
    ]);
    expect(q).toMatchObject({ urgent: true, dedupeKey: 'route:combank:card_last4:9876' });
  });

  it('amount_mismatch, cash_count and person_overpaid are well formed', () => {
    const mismatch = amountMismatchQuestion({
      env,
      transactionId: 't1',
      counterparty: 'SAMPLE CAFE',
      date: '2026-11-03',
      statementAmount: { minor: 110_000, currency: 'LKR' },
      estimateAmount: { minor: 100_000, currency: 'LKR' },
    });
    const cash = cashCountQuestion({
      env,
      expected: { minor: 450_000, currency: 'LKR' },
      accountId: 'cash',
      weekKey: '2026-W49',
    });
    const overpaid = personOverpaidQuestion({
      env,
      subject: { kind: 'new' },
      person: { id: 'kamal', name: 'Kamal' },
      paid: { minor: 500_000, currency: 'LKR' },
      owed: { minor: 300_000, currency: 'LKR' },
      date: '2026-11-21',
      pool,
    });
    expect([mismatch, cash, overpaid].every((q) => wellFormed(q))).toBe(true);
    expect(cash).toMatchObject({
      prompt: 'How much cash do you have?',
      detail: 'Nett expects Rs 4,500.00.',
      dedupeKey: 'cash_count:2026-W49',
      urgent: false,
    });
    expect(overpaid.prompt).toBe(
      'Kamal sent Rs 5,000.00 on 21 Nov but owed you Rs 3,000.00. What was the other Rs 2,000.00?',
    );
    expect(overpaid.options.some((o) => o.rulable)).toBe(false);
  });

  it('the other option is shared and inert', () => {
    expect(OTHER_OPTION).toStrictEqual({
      id: 'other',
      label: 'Something else',
      action: { type: 'something_else' },
      rulable: false,
    });
  });
});

describe('smsUnsureQuestion (D-132)', () => {
  const accounts = [
    { id: 'a1', name: 'Sample current' },
    { id: 'a2', name: 'Sample savings' },
    { id: 'a3', name: 'Sample card' },
    { id: 'a4', name: 'Sample loan' },
    { id: 'a5', name: 'Sample travel card' },
  ];
  const ask = (direction: 'out' | 'in' | null, likelyAccountId: string | null) =>
    smsUnsureQuestion({
      originalId: '00000000-0000-4000-8000-0000000000aa',
      amount: { minor: 125_000, currency: 'LKR' },
      sender: 'SAMPLEBNK',
      accounts,
      likelyAccountId,
      direction,
      day: '2026-11-14',
      merchant: 'SAMPLE CAFE',
      reason: 'wording',
      smsKind: 'card_purchase',
    });

  it('offers out and in on the likely account first, then every other account, then Not a payment', () => {
    const q = ask('in', 'a2');
    expect(q.options.map((o) => [o.id, o.label])).toStrictEqual([
      ['i1', 'Rs 1,250.00 into Sample savings'],
      ['o1', 'Rs 1,250.00 out of Sample savings'],
      ['i2', 'Rs 1,250.00 into Sample current'],
      ['o2', 'Rs 1,250.00 out of Sample current'],
      ['i3', 'Rs 1,250.00 into Sample card'],
      ['o3', 'Rs 1,250.00 out of Sample card'],
      ['i4', 'Rs 1,250.00 into Sample loan'],
      ['o4', 'Rs 1,250.00 out of Sample loan'],
      ['i5', 'Rs 1,250.00 into Sample travel card'],
      ['o5', 'Rs 1,250.00 out of Sample travel card'],
      ['n', 'Not a payment'],
    ]);
  });

  it('is never urgent, never rulable, has no Something else, and names the sender when no account is likely', () => {
    const q = ask(null, null);
    expect([
      q.urgent,
      q.options.some((o) => o.rulable),
      q.options.some((o) => o.id === 'other'),
    ]).toStrictEqual([false, false, false]);
    expect([q.prompt, q.detail]).toStrictEqual([
      'A bank text from SAMPLEBNK said Rs 1,250.00. What was it?',
      'From SAMPLEBNK on 14 Nov. Its words don’t show which way the money went.',
    ]);
  });

  it('marks no best guess when no account is likely: an id no option has, never null', () => {
    const q = ask('out', null);
    expect([q.bestOptionId, q.options.some((o) => o.id === q.bestOptionId)]).toStrictEqual([
      NO_BEST_OPTION,
      false,
    ]);
  });

  it('marks the likely account in the likely direction as the best guess', () => {
    expect(ask('in', 'a2').bestOptionId).toBe('i1');
  });

  it('marks no best guess when the words give no direction, even with a likely account (a refund)', () => {
    const q = ask(null, 'a2');
    expect([q.bestOptionId, q.options[0]?.id]).toStrictEqual([NO_BEST_OPTION, 'o1']);
  });
});
