import { describe, expect, it } from 'vitest';
import type { LineView } from '@nett/server/contracts.ts';
import { formatRate, stateLine } from './describe.ts';

const CLEARED: LineView = {
  id: 'l',
  accountId: 'a',
  accountName: 'ComBank',
  accountKind: 'bank',
  amount: { minor: -100, currency: 'LKR' },
  memo: null,
  clearState: 'cleared',
  clearedOn: '2026-11-30',
};

const BASE: { reviewReason: string | null; voidReason: string | null; lines: LineView[] } = {
  reviewReason: null,
  voidReason: null,
  lines: [],
};

describe('stateLine', () => {
  it('says a statement confirmed it when a line is cleared', () => {
    expect(stateLine({ ...BASE, state: 'confirmed', source: 'sms', lines: [CLEARED] })).toStrictEqual({
      kind: 'verified',
      text: 'Confirmed by a statement',
    });
  });

  it('says plainly confirmed for cash entries', () => {
    expect(stateLine({ ...BASE, state: 'confirmed', source: 'manual' }).text).toBe('Confirmed');
  });

  it('names the source of an estimate', () => {
    expect(stateLine({ ...BASE, state: 'estimated', source: 'sms' }).text).toBe('Estimated from an SMS');
    expect(stateLine({ ...BASE, state: 'estimated', source: 'agent' }).text).toBe(
      'Estimated: added by your agent',
    );
  });

  it('explains why it needs review', () => {
    expect(
      stateLine({ ...BASE, state: 'needs_review', source: 'sms', reviewReason: 'never_posted' }),
    ).toStrictEqual({
      kind: 'attention',
      text: 'Never reached the statement',
    });
    expect(
      stateLine({ ...BASE, state: 'needs_review', source: 'sms', reviewReason: 'new_reason' }).text,
    ).toBe('Needs a look');
  });

  it('gives the void reason', () => {
    expect(
      stateLine({ ...BASE, state: 'void', source: 'sms', voidReason: 'Cancelled authorisation' }).text,
    ).toBe('Void: Cancelled authorisation');
  });
});

describe('formatRate', () => {
  it('formats parts per million exactly', () => {
    expect(formatRate(346_000_000, 'USD', 'LKR')).toBe('Rs 346.00 per USD');
    expect(formatRate(1_234_567_891, 'GBP', 'LKR')).toBe('Rs 1,234.56 per GBP');
  });
});
