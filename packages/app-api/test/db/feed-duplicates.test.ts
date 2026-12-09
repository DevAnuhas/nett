/**
 * Receipts and settle-ups the bank feed may already have, through the app API as the iPhone sends
 * them (D-134): refused as `bank_feed_duplicate` without `confirmNotDuplicate`, recorded with it,
 * and the flag changes nothing when nothing in the feed is like the payment. Feed postings come
 * from the real MCP apply (the bank feed DB tests' kit). Each test makes its own owner. Synthetic
 * data only.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { accounts } from '@nett/server';
import { asUser, deleteTestUsers } from '../../../server/test/db/helpers.ts';
import type { TestUser } from '../../../server/test/db/helpers.ts';
import { booked, feedKit, NOW } from '../../../mcp/test/db/feed-kit.ts';
import type { FeedWorld } from '../../../mcp/test/db/feed-kit.ts';
import { appApi, field } from './kit.ts';
import type { Api, Reply } from './kit.ts';

const LKR = (minor: number) => ({ minor, currency: 'LKR' });

function base64(bytes: Uint8Array): string {
  let binary = '';
  for (const b of bytes) binary += String.fromCodePoint(b);
  return btoa(binary);
}

/** A synthetic JPEG; `n` makes another photo (another receipt). */
function photo(n: number): string {
  return base64(new Uint8Array([255, 216, 255, 224, 0, 16, 74, 70, 73, 70, 0, n]));
}

/** What the app learns from a write: its status, and the refusal when there is one. */
function outcome(reply: Reply) {
  return {
    status: reply.status,
    refusal: field(reply, 'error', 'refusal') ?? null,
    transactionIds: field(reply, 'error', 'transactionIds') ?? null,
  };
}

async function personIn(world: FeedWorld, name: string): Promise<string> {
  const person = await asUser(
    world.user,
    async (ctx) => accounts.createAccount(ctx, { kind: 'person', name }),
    {
      now: NOW,
    },
  );
  return person.id;
}

/** The feed's postings on the account (the ones the refusal names). */
async function feedPostings(world: FeedWorld): Promise<string[]> {
  const rows = await asUser(
    world.user,
    async (ctx) => ctx.tx<{ transaction_id: string }[]>`
      select e.transaction_id from nett.bank_feed_events e where e.transaction_id is not null order by 1`,
  );
  return rows.map((row) => row.transaction_id);
}

describe('receipts and settle-ups the bank feed may already have', () => {
  const users: TestUser[] = [];
  const { workspace, feed } = feedKit(users);
  let api: Api;
  beforeAll(async () => {
    api = await appApi();
  });
  afterAll(async () => {
    await deleteTestUsers(...users);
  });

  describe('post /v1/people/settle', () => {
    it('refuses a repayment the feed may already have, and records it once the person confirms', async () => {
      const world = await workspace();
      // The feed booked 10.00 in on 3 Dec; the person records that a friend paid them 10.00 that day.
      await feed(world, {
        ...world.batch,
        rows: [booked({ amount: LKR(1000), description: 'Sample transfer' })],
      });
      const body = {
        personId: await personIn(world, 'Sample friend'),
        amount: LKR(1000),
        direction: 'they_paid_me',
        accountId: world.bankId,
        date: '2026-12-03',
      };
      const refused = await api.call(world.user, 'POST', '/v1/people/settle', { body });
      const confirmed = await api.call(world.user, 'POST', '/v1/people/settle', {
        body: { ...body, confirmNotDuplicate: true },
      });
      expect([outcome(refused), outcome(confirmed)]).toStrictEqual([
        { status: 409, refusal: 'bank_feed_duplicate', transactionIds: await feedPostings(world) },
        { status: 200, refusal: null, transactionIds: null },
      ]);
      expect(confirmed.body).toMatchObject({ kind: 'settlement', amount: LKR(1000) });
    });

    it('records a repayment nothing in the feed is like, with or without the flag', async () => {
      const world = await workspace();
      const personId = await personIn(world, 'Sample neighbour');
      const body = { personId, amount: LKR(2500), direction: 'they_paid_me', accountId: world.bankId };
      const plain = await api.call(world.user, 'POST', '/v1/people/settle', {
        body: { ...body, date: '2026-12-02' },
      });
      const flagged = await api.call(world.user, 'POST', '/v1/people/settle', {
        body: { ...body, date: '2026-12-03', confirmNotDuplicate: true },
      });
      expect([outcome(plain), outcome(flagged)]).toStrictEqual([
        { status: 200, refusal: null, transactionIds: null },
        { status: 200, refusal: null, transactionIds: null },
      ]);
      expect([plain.body, flagged.body]).toMatchObject([
        { kind: 'settlement', state: 'estimated' },
        { kind: 'settlement', state: 'estimated' },
      ]);
    });
  });

  describe('post /v1/receipts', () => {
    it('refuses a receipt the feed may already have, and records it once the person confirms', async () => {
      const world = await workspace();
      // The feed booked the cafe at 10.80 with a tip; the receipt says 10.00, so it joins nothing.
      await feed(world, {
        ...world.batch,
        rows: [booked({ amount: LKR(-1080), description: 'Sample cafe' })],
      });
      const body = {
        mimeType: 'image/jpeg',
        contentBase64: photo(1),
        accountId: world.bankId,
        extracted: { merchant: 'Sample cafe', date: '2026-12-03', total: LKR(1000) },
      };
      const refused = await api.call(world.user, 'POST', '/v1/receipts', { body });
      const confirmed = await api.call(world.user, 'POST', '/v1/receipts', {
        body: { ...body, confirmNotDuplicate: true },
      });
      expect([outcome(refused), outcome(confirmed)]).toStrictEqual([
        { status: 409, refusal: 'bank_feed_duplicate', transactionIds: await feedPostings(world) },
        { status: 200, refusal: null, transactionIds: null },
      ]);
      expect(confirmed.body).toMatchObject({ created: true, joined: false });
    });

    it('records a receipt nothing in the feed is like, with or without the flag', async () => {
      const world = await workspace();
      const body = { mimeType: 'image/jpeg', accountId: world.bankId };
      const plain = await api.call(world.user, 'POST', '/v1/receipts', {
        body: { ...body, contentBase64: photo(2), extracted: { date: '2026-12-02', total: LKR(4200) } },
      });
      const flagged = await api.call(world.user, 'POST', '/v1/receipts', {
        body: {
          ...body,
          contentBase64: photo(3),
          extracted: { date: '2026-12-03', total: LKR(4300) },
          confirmNotDuplicate: true,
        },
      });
      expect([outcome(plain), outcome(flagged)]).toStrictEqual([
        { status: 200, refusal: null, transactionIds: null },
        { status: 200, refusal: null, transactionIds: null },
      ]);
      expect([plain.body, flagged.body]).toMatchObject([
        { created: true, joined: false },
        { created: true, joined: false },
      ]);
    });
  });
});
