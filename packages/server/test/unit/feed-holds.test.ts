/** Which new payment a held bank message settles into, without a database. Synthetic data only. */
import { describe, expect, it } from 'vitest';
import type { FeedLine } from '../../src/engine/feed-duplicates.ts';
import { settlesInto } from '../../src/engine/feed-holds.ts';

function payment(patch: Partial<FeedLine> = {}): FeedLine {
  return {
    transaction_id: crypto.randomUUID(),
    amount_minor: -1000,
    currency: 'LKR',
    description: 'Sample cafe',
    merchant: 'SAMPLE CAFE',
    purchase_date: '2026-12-03',
    cleared_on: null,
    sms_seen: false,
    ...patch,
  };
}

const MOVEMENT = {
  accountId: crypto.randomUUID(),
  date: '2026-12-03',
  amount: { minor: -1000, currency: 'LKR' },
  description: 'SAMPLE CAFE',
};

function choose(posted: FeedLine[], recorded: FeedLine[], claimed: string[] = []): string | null {
  return settlesInto({ posted, recorded, movement: MOVEMENT, claimed: new Set(claimed) });
}

describe('the payment a held message settles into', () => {
  it('is the one new payment the join would take, past a tipped posting that only could be it', () => {
    const added = payment();
    expect(choose([payment({ amount_minor: -1080 })], [added])).toBe(added.transaction_id);
  });

  it('is none when an existing posting fits exactly too, or only an existing one does', () => {
    const added = payment();
    expect(choose([payment()], [added])).toBeNull();
    expect(choose([payment()], [payment({ amount_minor: -500 })])).toBeNull();
  });

  it('skips payments that already have an SMS or that another message just took', () => {
    const taken = payment();
    const other = payment({ sms_seen: true });
    expect(choose([other], [taken], [taken.transaction_id])).toBeNull();
    // Two identical coffees: the first SMS joined the feed posting, the second, held, is added by hand.
    const added = payment();
    expect(choose([payment({ sms_seen: true })], [added])).toBe(added.transaction_id);
  });

  it('holds when the feed read was cut off at its limit, as the join does', () => {
    const added = payment();
    const crowd = Array.from({ length: 1201 }, () =>
      payment({ amount_minor: -9999, description: 'Sample other' }),
    );
    expect(choose(crowd, [added])).toBeNull();
    expect(choose(crowd.slice(0, 1200), [added])).toBe(added.transaction_id);
  });
});
