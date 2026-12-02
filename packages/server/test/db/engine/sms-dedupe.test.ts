/**
 * SMS retries (security/money review): a Shortcut retry shifts received_at, so the fingerprint
 * differs. The same sender's exact text within ±15 minutes is the same message; a repeated
 * purchase prints a different time, so it is a new one.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { ingestSms, smsTextLockKey } from '../../../src/ingest.ts';
import { swapParsersForTests } from '../../../src/engine/parsers.ts';
import { asUser, createTestUser, deleteTestUsers, testSql } from '../helpers.ts';
import type { TestUser } from '../helpers.ts';
import { createBank, transactionsOf } from './helpers.ts';
import { sms, testBank } from './testbank.ts';

const CAFE = sms({
  type: 'purchase',
  card: '1234',
  amount: '850.00',
  ccy: 'LKR',
  merchant: 'SAMPLE CAFE',
  at: '2026-11-17T14:34:00+05:30',
});
const CAFE_AGAIN = CAFE.replace('14:34:00', '14:35:00');
const FIRST = '2026-11-17T14:36:00+05:30';

/** `minutes:seconds` after the first receipt, as an ISO instant. */
function after(minutes: number, seconds = 0): string {
  return new Date(new Date(FIRST).getTime() + (minutes * 60 + seconds) * 1000).toISOString();
}

async function send(user: TestUser, text: string, receivedAt: string, sender = 'TESTBANK') {
  const result = await asUser(user, async (ctx) =>
    ingestSms(ctx, { text, sender, receivedAt, via: 'shortcut' }),
  );
  return result.status;
}

async function stored(user: TestUser): Promise<{ originals: number; transactions: number }> {
  const [row] = await asUser(
    user,
    async (ctx) => ctx.tx<{ n: number }[]>`select count(*)::int as n from nett.originals where kind = 'sms'`,
  );
  const txns = await transactionsOf(user);
  return { originals: row?.n ?? -1, transactions: txns.length };
}

interface Barrier {
  aWritten: boolean;
  bDone: boolean;
}

async function parkedOnTextLock(user: TestUser, text: string): Promise<boolean> {
  const rows = await testSql()<{ n: number }[]>`
    select count(*)::integer as n from pg_locks
    where locktype = 'advisory' and not granted
      and ((classid::bigint << 32) | objid::bigint) = hashtextextended(${smsTextLockKey(user.userId, 'TESTBANK', text)}, 0)`;
  return (rows[0]?.n ?? 0) > 0;
}

async function until(check: () => Promise<boolean> | boolean, what: string): Promise<void> {
  await vi.waitFor(
    async () => {
      if (!(await check())) throw new Error(`waiting for ${what}`);
    },
    { timeout: 10_000, interval: 10 },
  );
}

/** The original SMS: stored, then held uncommitted until the retry has finished or parked. */
async function originalHeldOpen(user: TestUser, barrier: Barrier) {
  return asUser(user, async (ctx) => {
    const result = await ingestSms(ctx, {
      text: CAFE,
      sender: 'TESTBANK',
      receivedAt: FIRST,
      via: 'shortcut',
    });
    barrier.aWritten = true;
    await until(
      async () => barrier.bDone || (await parkedOnTextLock(user, CAFE)),
      'the retry to finish or park',
    );
    return result.status;
  });
}

async function retryThenFlag(user: TestUser, barrier: Barrier) {
  try {
    return await send(user, CAFE, after(2));
  } finally {
    barrier.bDone = true;
  }
}

describe('sms retries', () => {
  const users: TestUser[] = [];
  let restore: () => void;
  beforeAll(() => {
    restore = swapParsersForTests([testBank]);
  });
  afterAll(async () => {
    restore();
    await deleteTestUsers(...users);
  });

  async function cardholder(label: string): Promise<TestUser> {
    const user = await createTestUser(label);
    users.push(user);
    await createBank(user, { name: 'Test card', aliases: [{ kind: 'card_last4', value: '1234' }] });
    return user;
  }

  it('treats the same text from the same sender a few minutes later as the same SMS', async () => {
    const user = await cardholder('sms-retry');
    const statuses = [await send(user, CAFE, FIRST), await send(user, CAFE, after(7), ' testbank ')];
    expect({ statuses, stored: await stored(user) }).toStrictEqual({
      statuses: ['accepted', 'duplicate'],
      stored: { originals: 1, transactions: 1 },
    });
  });

  it('draws the line at 15 minutes either side of the first receipt', async () => {
    const user = await cardholder('sms-window');
    const statuses = [
      await send(user, CAFE, FIRST),
      await send(user, CAFE, after(15)),
      await send(user, CAFE, after(-15)),
      await send(user, CAFE, after(15, 1)),
    ];
    expect(statuses).toStrictEqual(['accepted', 'duplicate', 'duplicate', 'accepted']);
  });

  it('keeps a genuinely repeated purchase: the bank prints a different time', async () => {
    const user = await cardholder('sms-repeat');
    const statuses = [await send(user, CAFE, FIRST), await send(user, CAFE_AGAIN, after(1))];
    expect({ statuses, stored: await stored(user) }).toStrictEqual({
      statuses: ['accepted', 'accepted'],
      stored: { originals: 2, transactions: 2 },
    });
  });

  it('makes a retry racing the original wait for it, then calls it a duplicate', async () => {
    const user = await cardholder('sms-race');
    const barrier: Barrier = { aWritten: false, bDone: false };
    const original = originalHeldOpen(user, barrier);
    await until(() => barrier.aWritten, 'the original to be stored');
    const retry = retryThenFlag(user, barrier);
    const statuses = await Promise.all([original, retry]);
    expect({ statuses, stored: await stored(user) }).toStrictEqual({
      statuses: ['accepted', 'duplicate'],
      stored: { originals: 1, transactions: 1 },
    });
  });
});
