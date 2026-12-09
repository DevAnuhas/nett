/** The SMS and manual side of the bank feed duplicate check, without a database. Synthetic data only. */
import { describe, expect, it } from 'vitest';
import type { Ctx } from '../../src/db.ts';
import { guardBankLegs, matchFeedEvidence } from '../../src/engine/feed-duplicates.ts';
import { placeLockKey } from '../../src/engine/places.ts';

interface FeedRow {
  transaction_id: string;
  amount_minor: number;
  currency: string;
  description: string | null;
  merchant: string | null;
  purchase_date: string;
  cleared_on: string | null;
  sms_seen: boolean;
}

function posting(patch: Partial<FeedRow> = {}): FeedRow {
  return {
    transaction_id: crypto.randomUUID(),
    amount_minor: -30_712,
    currency: 'LKR',
    description: 'StreamCo',
    merchant: 'STREAMCO',
    purchase_date: '2026-12-05',
    cleared_on: null,
    sms_seen: false,
    ...patch,
  };
}

/** A context whose every query answers with these feed postings (the read, and a join's lock). */
function readingFeed(rows: FeedRow[]): Ctx {
  const tx = async () => rows;
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- fake the one SQL tag matchFeedEvidence calls
  return { tx, userId: crypto.randomUUID(), now: new Date('2026-12-09T06:00:00Z') } as unknown as Ctx;
}

const movement = (minor: number, currency: string, description: string | null = 'STREAMCO.COM') => ({
  accountId: crypto.randomUUID(),
  date: '2026-12-03',
  amount: { minor, currency },
  description,
});

describe('a foreign-currency SMS against the bank feed', () => {
  it('lets a foreign-currency refund through after a feed purchase: a refund is never the purchase', async () => {
    await expect(
      matchFeedEvidence(readingFeed([posting()]), movement(9999, 'USD'), 'sms'),
    ).resolves.toStrictEqual({
      kind: 'none',
    });
  });

  it('holds a foreign-currency purchase against any same-sign posting in the window, naming it', async () => {
    const feed = posting({ description: 'Sample pharmacy', merchant: 'SAMPLE PHARMACY' });
    await expect(
      matchFeedEvidence(readingFeed([feed]), movement(-9999, 'USD'), 'sms'),
    ).resolves.toStrictEqual({
      kind: 'hold',
      candidates: [feed.transaction_id],
    });
  });
});

describe('an SMS that is exactly one feed posting', () => {
  it('joins it, and holds once another SMS already claimed it', async () => {
    const feed = posting({
      amount_minor: -1201,
      description: 'Sample kiosk',
      merchant: 'SAMPLE KIOSK',
      purchase_date: '2026-12-03',
    });
    const sms = movement(-1201, 'LKR', 'SAMPLE KIOSK');
    await expect(matchFeedEvidence(readingFeed([feed]), sms, 'sms')).resolves.toStrictEqual({
      kind: 'join',
      transactionId: feed.transaction_id,
    });
    await expect(
      matchFeedEvidence(readingFeed([{ ...feed, sms_seen: true }]), sms, 'sms'),
    ).resolves.toMatchObject({
      kind: 'hold',
    });
  });
});

/** A tipped payment the feed booked without a description: the read hands it on as no description. */
function tipped(): FeedRow {
  return posting({ amount_minor: -5250, description: null, merchant: null, purchase_date: '2026-12-03' });
}

/** A context that records each query: an account lock with its key, or a read. */
function recording(queries: string[]): Ctx {
  const tx = async (strings: TemplateStringsArray, ...values: unknown[]) => {
    const lock = strings.join('?').includes('pg_advisory_xact_lock');
    queries.push(lock ? `lock ${String(values[0])}` : 'read');
    return [];
  };
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- fake the one SQL tag the guard calls
  return { tx, userId: crypto.randomUUID(), now: new Date('2026-12-09T06:00:00Z') } as unknown as Ctx;
}

describe('a feed posting that came without a description', () => {
  it('holds a later SMS without the tip instead of posting it again', async () => {
    const feed = tipped();
    await expect(
      matchFeedEvidence(readingFeed([feed]), movement(-5000, 'LKR', 'CAFE X'), 'sms'),
    ).resolves.toStrictEqual({ kind: 'hold', candidates: [feed.transaction_id] });
  });

  it('holds a later manual add of the same payment, which then refuses', async () => {
    const feed = tipped();
    await expect(
      matchFeedEvidence(readingFeed([feed]), movement(-5000, 'LKR', 'Cafe X'), 'manual'),
    ).resolves.toStrictEqual({ kind: 'hold', candidates: [feed.transaction_id] });
  });
});

describe('a posting on two bank accounts', () => {
  it('takes both posting locks, in id order, before it reads either feed', async () => {
    const queries: string[] = [];
    const ids = [crypto.randomUUID(), crypto.randomUUID()].toSorted();
    const first = ids[0]!;
    const second = ids[1]!;
    const legs = [
      { accountId: second, amount: { minor: 5000, currency: 'LKR' } },
      { accountId: first, amount: { minor: -5000, currency: 'LKR' } },
    ];
    await guardBankLegs(recording(queries), { date: '2026-12-03', description: 'Sample transfer', legs });
    expect(queries).toStrictEqual([
      `lock ${placeLockKey('import', first)}`,
      `lock ${placeLockKey('import', second)}`,
      'read',
      'read',
    ]);
  });
});
