/**
 * The candidate lock reads the lines after it waits (review-24). An import that waited on the
 * user's edit of an entry it matches must see the edit: the user filed it, so the import's rule must
 * not file it again over the user's choice. Read in the locking statement, the lines and the
 * "still unclassified" flag came from before the wait.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { addTransaction, editTransaction } from '../../../src/entries.ts';
import { swapParsersForTests } from '../../../src/engine/parsers.ts';
import { importStatement } from '../../../src/imports.ts';
import { addRule } from '../../../src/review.ts';
import { asUser, createTestUser, deleteTestUsers, testSql } from '../helpers.ts';
import type { TestUser } from '../helpers.ts';
import { createBank, linesOf, NOW, placeId } from './helpers.ts';
import { statementFile, testBank } from './testbank.ts';

const LUNCH = 85_000;

async function until(check: () => Promise<boolean> | boolean, what: string): Promise<void> {
  await vi.waitFor(
    async () => {
      if (!(await check())) throw new Error(`waiting for ${what}`);
    },
    { timeout: 10_000, interval: 10 },
  );
}

async function parkedOnXid(xid: string): Promise<number> {
  if (xid === '') return 0;
  const rows = await testSql()<{ n: number }[]>`
    select count(*)::integer as n from pg_locks
    where locktype = 'transactionid' and not granted and transactionid::text = ${xid}`;
  return rows[0]?.n ?? 0;
}

type Ctx = Parameters<Parameters<typeof asUser>[1]>[0];

async function currentXid(ctx: Ctx): Promise<string> {
  const [row] = await ctx.tx<{ xid: string }[]>`select pg_current_xact_id()::text as xid`;
  return row?.xid ?? '';
}

/** Whether `other` finished, or is parked on the transaction `xid`'s row locks. */
async function finishedOrParked(other: { done: boolean }, xid: string): Promise<boolean> {
  return other.done || (await parkedOnXid(xid)) > 0;
}

/** Runs `fn`, flagging `done` however it ends. */
async function flagged<T>(flag: { done: boolean }, fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } finally {
    flag.done = true;
  }
}

describe('the candidate lock reads after the wait (review-24)', () => {
  const users: TestUser[] = [];
  let restore: () => void;
  beforeAll(() => {
    restore = swapParsersForTests([testBank]);
  });
  afterAll(async () => {
    restore();
    await deleteTestUsers(...users);
  });

  it('never files over a category the user chose while the import waited for them', async () => {
    const user = await createTestUser('fresh-read-import');
    users.push(user);
    const bank = await createBank(user, {
      name: 'Test card',
      aliases: [{ kind: 'account_number', value: '8000000001' }],
    });
    const { lunch, groceries, eatingOut } = await asUser(
      user,
      async (ctx) => {
        const food = await placeId(ctx, 'Groceries');
        // A rule that would file the statement's café row under Groceries.
        await addRule(ctx, {
          matchField: 'merchant',
          matchOp: 'equals',
          pattern: 'SAMPLE CAFE',
          action: { type: 'categorize', categoryId: food },
          applyToExisting: false,
        });
        const added = await addTransaction(ctx, {
          amount: { minor: LUNCH, currency: 'LKR' },
          direction: 'out',
          description: 'lunch',
          accountId: bank,
          date: '2026-11-17',
        });
        return { lunch: added.id, groceries: food, eatingOut: await placeId(ctx, 'Eating out') };
      },
      { now: NOW },
    );
    const editSide = { ready: false };
    const importSide = { done: false };
    // The user files the lunch under Eating out, and holds the edit open until the import parks on it.
    const edit = asUser(
      user,
      async (ctx) => {
        await editTransaction(ctx, {
          transactionId: lunch,
          classify: { type: 'categorize', categoryId: eatingOut },
        });
        const xid = await currentXid(ctx);
        editSide.ready = true;
        await until(async () => finishedOrParked(importSide, xid), 'the import to park');
      },
      { now: NOW },
    );
    await until(() => editSide.ready, 'the edit to file the lunch');
    const imported = flagged(importSide, async () =>
      asUser(
        user,
        async (ctx) =>
          importStatement(ctx, {
            fileName: 'nov.txt',
            bytes: statementFile({
              account: '8000000001',
              opening: 10_000_000,
              period: ['2026-11-01', '2026-11-30'],
              rows: [{ date: '2026-11-18', desc: 'PURCHASE SAMPLE CAFE', amount: -LUNCH }],
            }),
            mimeType: 'text/plain',
            via: 'test',
          }),
        { now: NOW },
      ),
    );
    const [, result] = await Promise.all([edit, imported]);
    expect(result).toMatchObject({ status: 'reconciled' });
    const lines = await linesOf(user, lunch);
    expect(lines).toContainEqual(['Eating out', LUNCH]);
    expect(lines.map(([name]) => name)).not.toContain('Groceries');
    expect(groceries).not.toBe(eatingOut);
  });
});
