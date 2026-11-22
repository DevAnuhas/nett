import { describe, expect, it } from 'vitest';
import { cycleStatus, paydayNotification, savingsTransferQuestion } from '../../src/planning/index.ts';

const input = {
  cycleId: 'c1',
  incomeTransactionId: 't1',
  income: { minor: 25_000_000, currency: 'LKR' },
  incomeDate: '2026-11-25',
  savings: { minor: 5_000_000, currency: 'LKR' },
  from: { id: 'from', name: 'Sample current' },
  to: { id: 'to', name: 'Sample savings' },
};

describe('savingsTransferQuestion', () => {
  it('asks in one plain line with the amounts and the date, best guess first', () => {
    expect(savingsTransferQuestion(input)).toStrictEqual({
      kind: 'savings_transfer',
      prompt: 'Payday: Rs 250,000.00 on 25 Nov. Move Rs 50,000.00 to Sample savings first?',
      detail:
        'From Sample current to Sample savings. It is recorded as an estimate until the statements show it.',
      options: [
        {
          id: 'a',
          label: 'Move Rs 50,000.00',
          hint: 'Sample current → Sample savings',
          action: { type: 'confirm_savings', amountMinor: 5_000_000 },
          rulable: false,
        },
        { id: 'b', label: 'Not this time', action: { type: 'skip_savings' }, rulable: false },
        { id: 'other', label: 'Something else', action: { type: 'something_else' }, rulable: false },
      ],
      bestOptionId: 'a',
      subject: { kind: 'existing', transactionId: 't1' },
      amount: { minor: 5_000_000, currency: 'LKR' },
      urgent: false,
      dedupeKey: 'cycle:c1:savings_transfer',
      context: { cycleId: 'c1', incomeTransactionId: 't1', fromAccountId: 'from', toAccountId: 'to' },
    });
  });
});

describe('paydayNotification', () => {
  it('names amounts but never accounts or numbers beyond them', () => {
    expect(paydayNotification({ ...input, questionId: 'q1' })).toStrictEqual({
      kind: 'payday',
      title: 'Payday',
      body: 'Rs 250,000.00 landed. Move Rs 50,000.00 to savings first?',
      url: '/questions?q=q1',
      dedupeKey: 'payday:c1',
    });
  });
  it('links to the plan when the question could not be raised', () => {
    expect(paydayNotification({ ...input, questionId: null }).url).toBe('/plan');
  });
});

describe('cycleStatus', () => {
  const cycle = { startsOn: '2026-11-25', endsOn: '2026-12-24' };
  it.each([
    ['2026-11-24', 'future'],
    ['2026-11-25', 'current'],
    ['2026-12-24', 'current'],
    ['2026-12-25', 'overdue'],
    ['2027-01-23', 'overdue'],
    ['2027-01-24', 'stale'],
  ] as const)('on %s it is %s (30-day grace)', (today, status) => {
    expect(cycleStatus(cycle, today, 30)).toBe(status);
  });
});
