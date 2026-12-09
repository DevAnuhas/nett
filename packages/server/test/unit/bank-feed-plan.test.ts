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

function preview(rows: BankFeedRow[], ledger: FeedLedgerLine[] = [], events: FeedEvent[] = []) {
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
    ledger,
    events,
  });
}

describe('bank feed proposal decisions', () => {
  it('keeps both identical booked payments when each has an independent stable identity', () => {
    const rows = [observation(), observation()];
    expect(
      preview(rows).map((row) => [row.action, row.amount.minor, row.purchaseOutsideCoverage]),
    ).toStrictEqual([
      ['hold', -1201, true],
      ['hold', -1201, true],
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
      observation({ bookingDate: undefined }),
      observation({ bookingDate: '2026-12-02' }),
    ];
    expect(preview(rows).map((row) => row.reason)).toStrictEqual([
      'missing_event_identity',
      'repeated_event_identity',
      'repeated_event_identity',
      'pending',
      'hold',
      'booking_date_unknown',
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
    ).toBe('statement_reconciliation_required');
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

  it('holds booked credits and extreme amounts until genuine reconciliation', () => {
    const rows = [
      observation({ amount: { minor: 1201, currency: 'LKR' } }),
      observation({ amount: { minor: -Number.MAX_SAFE_INTEGER, currency: 'LKR' } }),
    ];
    expect(preview(rows).map((row) => row.reason)).toStrictEqual([
      'statement_reconciliation_required',
      'statement_reconciliation_required',
    ]);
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
