/**
 * Two cash counts at the same moment (a double tap, or the weekly question answered on two
 * devices) must post the gap once. The barrier makes the interleaving deterministic: count A is
 * written but held uncommitted until count B has either finished (no serialization: B read the
 * same expected balance and posted the gap again) or parked on the wallet's lock (serialized).
 */
import { afterAll, describe, expect, it, vi } from 'vitest';
import { addTransaction, recordCashCount } from '../../../src/entries.ts';
import { placeLockKey } from '../../../src/engine/places.ts';
import { asUser, createTestUser, deleteTestUsers, testSql } from '../helpers.ts';
import type { TestUser } from '../helpers.ts';
import { balanceOf, roleId } from './helpers.ts';

// Rs 5,000.00 in the wallet, Rs 4,000.00 counted: a Rs 1,000.00 shortfall (Cash, untracked). A
// shortfall posts no income, so planning's payday lock never joins in.
const HELD = 500_000;
const COUNTED = 400_000;

/** Transactions waiting for this wallet's cash-count lock. */
async function parkedOnCashLock(cashId: string): Promise<number> {
  const rows = await testSql()<{ n: number }[]>`
    select count(*)::integer as n from pg_locks
    where locktype = 'advisory' and not granted
      and ((classid::bigint << 32) | objid::bigint) = hashtextextended(${placeLockKey('cash_count', cashId)}, 0)`;
  return rows[0]?.n ?? 0;
}

async function until(check: () => Promise<boolean> | boolean, what: string): Promise<void> {
  await vi.waitFor(
    async () => {
      if (!(await check())) throw new Error(`waiting for ${what}`);
    },
    { timeout: 10_000, interval: 10 },
  );
}

async function count(user: TestUser) {
  return asUser(user, async (ctx) => recordCashCount(ctx, { countedMinor: COUNTED }));
}

interface Barrier {
  aWritten: boolean;
  bDone: boolean;
}

/** Count A: written, then held uncommitted until count B has finished or parked on the lock. */
async function countHeldOpen(user: TestUser, cashId: string, barrier: Barrier) {
  return asUser(user, async (ctx) => {
    const result = await recordCashCount(ctx, { countedMinor: COUNTED });
    barrier.aWritten = true;
    await until(async () => barrier.bDone || (await parkedOnCashLock(cashId)) > 0, 'B to finish or park');
    return result;
  });
}

/** Count B, flagging when it has settled (fulfilled or rejected). */
async function countThenFlag(user: TestUser, barrier: Barrier) {
  try {
    return await count(user);
  } finally {
    barrier.bDone = true;
  }
}

function posted(result: Awaited<ReturnType<typeof count>>): { gap: number; posted: boolean } {
  return { gap: result.gap.minor, posted: result.transactionId !== null };
}

describe('concurrent cash counts', () => {
  const users: TestUser[] = [];
  afterAll(async () => {
    await deleteTestUsers(...users);
  });

  it('post the gap once: the second count waits and then finds nothing missing', async () => {
    const user = await createTestUser('cash-race');
    users.push(user);
    const cashId = await asUser(user, async (ctx) => {
      const wallet = await roleId(ctx, 'cash_wallet');
      await addTransaction(ctx, {
        amount: { minor: HELD, currency: 'LKR' },
        direction: 'in',
        description: 'Cash gift',
        accountId: wallet,
        incomeAccountId: await roleId(ctx, 'other_income'),
      });
      return wallet;
    });
    const barrier: Barrier = { aWritten: false, bDone: false };
    const a = countHeldOpen(user, cashId, barrier);
    await until(() => barrier.aWritten, 'A to write its count');
    const b = countThenFlag(user, barrier);
    const [first, second] = await Promise.all([a, b]);
    const cash = await balanceOf(user, cashId);
    expect({ first: posted(first), second: posted(second), cash: cash.balance }).toStrictEqual({
      first: { gap: HELD - COUNTED, posted: true },
      second: { gap: 0, posted: false },
      cash: COUNTED,
    });
  });
});
