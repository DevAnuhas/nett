import { describe, expect, it } from 'vitest';
import type { BankFeedBatch, BankFeedRow } from '../../src/bank-feed-input.ts';
import { feedFacts, planBankFeed } from '../../src/bank-feed-plan.ts';
import type { FeedEvent, FeedLedgerLine } from '../../src/bank-feed-plan.ts';

function observation(patch: Partial<BankFeedRow> = {}): BankFeedRow {
  return {
    occurrenceId: crypto.randomUUID(),
    eventId: crypto.randomUUID(),
    state: 'booked',
    amount: { minor: -1201, currency: 'LKR' },
    purchaseDate: '2026-12-03',
    bookingDate: '2026-12-05',
    description: 'Sample kiosk',
    ...patch,
  };
}

function preview(
  rows: BankFeedRow[],
  ledger: FeedLedgerLine[] = [],
  events: FeedEvent[] = [],
  verifiedAsOf: string | null = null,
) {
  const batch: BankFeedBatch = {
    batchId: crypto.randomUUID(),
    sourceId: crypto.randomUUID(),
    accountId: crypto.randomUUID(),
    captureId: crypto.randomUUID(),
    coverage: { from: '2026-12-04', to: '2026-12-08' },
    rows,
  };
  return planBankFeed(batch, {
    currency: 'LKR',
    today: '2026-12-09',
    trackFrom: null,
    verifiedAsOf,
    ledger,
    events,
  });
}

describe('bank feed proposal decisions', () => {
  it('posts both identical booked payments when each has an independent stable identity', () => {
    const rows = [observation(), observation()];
    expect(
      preview(rows).map((row) => [row.action, row.amount.minor, row.purchaseOutsideCoverage]),
    ).toStrictEqual([
      ['create', -1201, true],
      ['create', -1201, true],
    ]);
  });

  it('holds weak identifiers, repeated identities, pending authorizations and holds separately', () => {
    const eventId = crypto.randomUUID();
    const rows = [
      observation({ eventId: undefined }),
      observation({ eventId }),
      observation({ eventId }),
      observation({ state: 'pending' }),
      observation({ state: 'hold' }),
      observation({ bookingDate: undefined, purchaseDate: undefined }),
      observation({ bookingDate: '2026-12-02' }),
    ];
    expect(preview(rows).map((row) => row.reason)).toStrictEqual([
      'missing_event_identity',
      'repeated_event_identity',
      'repeated_event_identity',
      'pending',
      'hold',
      'date_unknown',
      'booking_outside_coverage',
    ]);
  });

  it('holds multiple candidates and nearby possible split movements instead of creating', () => {
    const line: FeedLedgerLine = {
      id: crypto.randomUUID(),
      transaction_id: crypto.randomUUID(),
      on_account: true,
      amount_minor: -1201,
      currency: 'LKR',
      state: 'estimated',
      purchase_date: '2026-12-03',
      cleared_on: null,
      statement_row_id: null,
      revision: '1',
    };
    expect(
      preview(
        [observation({ matchTransactionId: line.transaction_id })],
        [
          line,
          {
            ...line,
            id: crypto.randomUUID(),
            transaction_id: crypto.randomUUID(),
          },
        ],
      )[0]?.reason,
    ).toBe('ambiguous_candidates');
    expect(
      preview([observation()], [{ ...line, amount_minor: -1200, purchase_date: '2026-12-02' }])[0]?.reason,
    ).toBe('match_facts_conflict');
    const competing = preview(
      [observation({ matchTransactionId: line.transaction_id }), observation()],
      [line],
    );
    expect(competing.map((decision) => decision.action)).toStrictEqual(['hold', 'hold']);
    const repeated = observation({ matchTransactionId: line.transaction_id });
    const duplicateTargets = preview(
      [
        observation({ matchTransactionId: line.transaction_id }),
        repeated,
        { ...repeated, occurrenceId: crypto.randomUUID() },
      ],
      [line],
    );
    expect(duplicateTargets.map((decision) => decision.reason)).toStrictEqual([
      'many_to_one',
      'repeated_event_identity',
      'repeated_event_identity',
    ]);
  });

  it('holds a new row booked inside the verified statement period, and posts one booked after it', () => {
    const inside = observation({ purchaseDate: '2026-12-04', bookingDate: '2026-12-05' });
    const after = observation({ purchaseDate: '2026-12-06', bookingDate: '2026-12-06' });
    // Without a booking day, the effective day decides.
    const effective = observation({
      purchaseDate: undefined,
      bookingDate: undefined,
      effectiveDate: '2026-12-05',
    });
    expect(preview([inside, after, effective], [], [], '2026-12-05').map((row) => row.reason)).toStrictEqual([
      'overlaps_verified_statement',
      null,
      'overlaps_verified_statement',
    ]);
  });

  it('holds a known event whose facts changed only in a date the ledger does not hold', () => {
    const first = observation();
    const line: FeedLedgerLine = {
      id: crypto.randomUUID(),
      transaction_id: crypto.randomUUID(),
      on_account: true,
      amount_minor: -1201,
      currency: 'LKR',
      state: 'estimated',
      purchase_date: '2026-12-03',
      cleared_on: null,
      statement_row_id: null,
      revision: '1',
      feed_event_key: `event:${first.eventId}`,
    };
    const known = {
      event_key: `event:${first.eventId}`,
      facts: feedFacts(first),
      transaction_id: line.transaction_id,
    };
    const moved = { ...first, occurrenceId: crypto.randomUUID(), effectiveDate: '2026-12-04' };
    expect(preview([moved], [line], [known])).toMatchObject([
      { action: 'hold', reason: 'known_event_conflict' },
    ]);
  });

  it('holds a new fee row whose sum with a same-day posting from an earlier capture is an existing line', () => {
    const base = {
      on_account: true,
      currency: 'LKR',
      state: 'estimated' as const,
      purchase_date: '2026-12-03',
      cleared_on: null,
      statement_row_id: null,
      revision: '1',
    };
    const sms: FeedLedgerLine = {
      ...base,
      id: crypto.randomUUID(),
      transaction_id: crypto.randomUUID(),
      amount_minor: -1300,
      description: 'SAMPLE KIOSK',
    };
    const principal: FeedLedgerLine = {
      ...base,
      id: crypto.randomUUID(),
      transaction_id: crypto.randomUUID(),
      amount_minor: -1000,
      description: 'Sample kiosk',
      feed_event_key: `event:${crypto.randomUUID()}`,
    };
    const fee = observation({ amount: { minor: -300, currency: 'LKR' }, description: 'Synthetic fee' });
    expect(preview([fee], [sms, principal])).toMatchObject([
      {
        action: 'hold',
        reason: 'folded_overlap',
        candidates: [sms.transaction_id, principal.transaction_id].toSorted(),
      },
    ]);
    // The same capture observing the principal again keeps it an observation, never a second claim.
    const eventId = principal.feed_event_key?.slice('event:'.length);
    const again = observation({ eventId, amount: { minor: -1000, currency: 'LKR' } });
    const known = {
      event_key: `event:${eventId}`,
      facts: feedFacts(again),
      transaction_id: principal.transaction_id,
    };
    expect(
      preview([again, fee], [sms, principal], [known]).map((row) => [row.action, row.candidates]),
    ).toStrictEqual([
      ['observe', []],
      ['hold', [sms.transaction_id, principal.transaction_id].toSorted()],
    ]);
    // On another day it is not a fold.
    const later = observation({ amount: { minor: -300, currency: 'LKR' }, purchaseDate: '2026-12-04' });
    expect(preview([later], [sms, principal])).toMatchObject([{ action: 'create' }]);
  });

  it('posts a booked credit without fabricating a booking date', () => {
    const rows = [observation({ amount: { minor: 1201, currency: 'LKR' }, bookingDate: undefined })];
    expect(preview(rows)).toMatchObject([{ action: 'create', bookingDate: null }]);
  });

  it('counts a conflicting known event against another proposed link', () => {
    const line: FeedLedgerLine = {
      id: crypto.randomUUID(),
      transaction_id: crypto.randomUUID(),
      on_account: true,
      amount_minor: -1201,
      currency: 'LKR',
      state: 'estimated',
      purchase_date: '2026-12-03',
      cleared_on: null,
      statement_row_id: null,
      revision: '1',
    };
    const collision = observation({ matchTransactionId: line.transaction_id });
    const known = {
      event_key: `event:${collision.eventId}`,
      facts: feedFacts(collision),
      transaction_id: crypto.randomUUID(),
    };
    const fresh = observation({ matchTransactionId: line.transaction_id });
    expect(preview([collision, fresh], [line], [known]).map((row) => row.reason)).toStrictEqual([
      'known_event_conflict',
      'many_to_one',
    ]);
  });
});
