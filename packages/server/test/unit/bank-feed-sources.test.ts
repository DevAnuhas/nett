import { describe, expect, it } from 'vitest';
import { bankFeedBatch } from '../../src/bank-feed-input.ts';
import type { BankFeedBatch, BankFeedRow } from '../../src/bank-feed-input.ts';
import { feedFacts, planBankFeed } from '../../src/bank-feed-plan.ts';
import type { FeedEvent, FeedLedgerLine } from '../../src/bank-feed-plan.ts';
import type { Ctx } from '../../src/db.ts';
import { matchFeedEvidence } from '../../src/engine/feed-duplicates.ts';

// Synthetic merchants, amounts and dates only.
const DAY = '2026-12-03';

function observation(patch: Partial<BankFeedRow> = {}): BankFeedRow {
  return {
    occurrenceId: crypto.randomUUID(),
    eventId: crypto.randomUUID(),
    state: 'booked',
    amount: { minor: -1201, currency: 'LKR' },
    purchaseDate: DAY,
    bookingDate: '2026-12-05',
    description: 'Sample kiosk',
    ...patch,
  };
}

function ledgerLine(patch: Partial<FeedLedgerLine> = {}): FeedLedgerLine {
  return {
    id: crypto.randomUUID(),
    transaction_id: crypto.randomUUID(),
    on_account: true,
    amount_minor: -1201,
    currency: 'LKR',
    state: 'estimated',
    purchase_date: DAY,
    cleared_on: null,
    statement_row_id: null,
    revision: '1',
    description: 'SAMPLE KIOSK COLOMBO 03',
    feed_event_key: null,
    ...patch,
  };
}

function plan(rows: BankFeedRow[], ledger: FeedLedgerLine[] = [], events: FeedEvent[] = []) {
  const batch: BankFeedBatch = {
    batchId: crypto.randomUUID(),
    sourceId: crypto.randomUUID(),
    accountId: crypto.randomUUID(),
    captureId: crypto.randomUUID(),
    coverage: { from: '2026-12-01', to: '2026-12-08' },
    rows,
  };
  return planBankFeed(batch, { currency: 'LKR', today: '2026-12-09', trackFrom: null, ledger, events });
}

interface FeedRow {
  transaction_id: string;
  event_key: string;
  amount_minor: number;
  currency: string;
  description: string;
  purchase_date: string;
  cleared_on: string | null;
  sms_seen: boolean;
}

function feedRow(patch: Partial<FeedRow> = {}): FeedRow {
  return {
    transaction_id: crypto.randomUUID(),
    event_key: `event:${crypto.randomUUID()}`,
    amount_minor: -1201,
    currency: 'LKR',
    description: 'Sample kiosk',
    purchase_date: DAY,
    cleared_on: null,
    sms_seen: false,
    ...patch,
  };
}

/** A context whose only query is the feed evidence read, answered with these rows. */
function readingFeed(rows: FeedRow[]): Ctx {
  const tx = async () => rows;
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- fake the one SQL tag matchFeedEvidence calls
  return { tx, userId: crypto.randomUUID(), now: new Date('2026-12-09T06:00:00Z') } as unknown as Ctx;
}

describe('a feed posting never doubles an SMS estimate whose amount differs', () => {
  it('holds a feed row over a same-day foreign-currency SMS estimate of the same merchant', () => {
    // The SMS converted 9.99 in a foreign currency at an indicative rate; the bank booked 1201.
    const estimate = ledgerLine({ amount_minor: -1150, description: 'STREAMCO.COM 8005550100' });
    const [decision] = plan([observation({ description: 'StreamCo' })], [estimate]);
    expect(decision).toMatchObject({ action: 'hold' });
  });

  it('holds a feed row without a description over a same-day estimate within statement tolerance', () => {
    const [decision] = plan([observation({ description: undefined })], [ledgerLine({ amount_minor: -1150 })]);
    expect(decision).toMatchObject({ action: 'hold' });
  });
});

describe('a later SMS or manual entry against an existing feed movement', () => {
  it('does not post a foreign-currency SMS again when the feed only knew its booking day', async () => {
    const posted = feedRow({ amount_minor: -30_712, description: 'StreamCo', purchase_date: '2026-12-05' });
    const match = await matchFeedEvidence(
      readingFeed([posted]),
      {
        accountId: crypto.randomUUID(),
        date: DAY,
        amount: { minor: -9999, currency: 'USD' },
        description: 'STREAMCO.COM 8005550100',
      },
      'sms',
    );
    expect(match.kind).not.toBe('none');
  });

  it.each([
    ['sms', null],
    ['manual', 'Sample kiosk'],
  ] as const)(
    'lets an opposite-sign %s refund through after a feed purchase of the same amount',
    async (source, description) => {
      const match = await matchFeedEvidence(
        readingFeed([feedRow()]),
        {
          accountId: crypto.randomUUID(),
          date: '2026-12-05',
          amount: { minor: 1201, currency: 'LKR' },
          description,
        },
        source,
      );
      expect(match.kind).toBe('none');
    },
  );

  it('lets a manual entry through when only the merchant matches a feed movement days earlier', async () => {
    const match = await matchFeedEvidence(
      readingFeed([feedRow({ amount_minor: -4300, description: 'Sample market' })]),
      {
        accountId: crypto.randomUUID(),
        date: '2026-12-08',
        amount: { minor: -2500, currency: 'LKR' },
        description: 'Sample market',
      },
      'manual',
    );
    expect(match.kind).toBe('none');
  });
});

describe('the connector event identity is opaque', () => {
  it('posts distinct purchases and a return that share one source reference on one effective date', () => {
    const shared = { purchaseDate: undefined, bookingDate: undefined, effectiveDate: DAY };
    const rows = [
      observation({ ...shared, description: 'Sample kiosk' }),
      observation({ ...shared, amount: { minor: -2450, currency: 'LKR' }, description: 'Sample pharmacy' }),
      observation({ ...shared, amount: { minor: 800, currency: 'LKR' }, description: 'Sample kiosk return' }),
    ];
    expect(plan(rows).map((row) => [row.action, row.reason, row.bookingDate])).toStrictEqual([
      ['create', null, null],
      ['create', null, null],
      ['create', null, null],
    ]);
  });

  it('keeps two event IDs with identical facts as two movements, and observes the known one', () => {
    const first = observation();
    const posted = ledgerLine({ description: 'Sample kiosk', feed_event_key: `event:${first.eventId}` });
    const known = {
      event_key: `event:${first.eventId}`,
      facts: feedFacts(first),
      transaction_id: posted.transaction_id,
    };
    const again = { ...first, occurrenceId: crypto.randomUUID() };
    const twin = { ...first, occurrenceId: crypto.randomUUID(), eventId: crypto.randomUUID() };
    expect(plan([again], [posted], [known]).map((row) => [row.action, row.transactionId])).toStrictEqual([
      ['observe', posted.transaction_id],
    ]);
    expect(plan([twin], [posted], [known]).map((row) => [row.action, row.reason])).toStrictEqual([
      ['create', null],
    ]);
  });

  it('holds a known event ID whose facts changed instead of rewriting or reposting it', () => {
    const first = observation();
    const posted = ledgerLine({ description: 'Sample kiosk', feed_event_key: `event:${first.eventId}` });
    const known = {
      event_key: `event:${first.eventId}`,
      facts: feedFacts(first),
      transaction_id: posted.transaction_id,
    };
    const changed = [
      { ...first, occurrenceId: crypto.randomUUID(), amount: { minor: -1210, currency: 'LKR' } },
      { ...first, occurrenceId: crypto.randomUUID(), bookingDate: '2026-12-06' },
    ];
    for (const row of changed) {
      expect(plan([row], [posted], [known])).toMatchObject([
        { action: 'hold', reason: 'known_event_conflict' },
      ]);
    }
  });

  it('accepts no server-side group and posting-role identity', () => {
    const batch = {
      batchId: crypto.randomUUID(),
      sourceId: crypto.randomUUID(),
      accountId: crypto.randomUUID(),
      captureId: crypto.randomUUID(),
      coverage: { from: '2026-12-01', to: '2026-12-08' },
      rows: [
        {
          occurrenceId: crypto.randomUUID(),
          posting: { groupId: crypto.randomUUID(), role: 'principal' },
          state: 'booked',
          amount: { minor: -1201, currency: 'LKR' },
          effectiveDate: DAY,
        },
      ],
    };
    expect(bankFeedBatch.safeParse(batch).success).toBe(false);
  });
});
