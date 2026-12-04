/**
 * Review-26 of the D-070 lock order (d1a1b99): answering "How much cash do you have?" against
 * Count cash.
 *
 * The answer locks the question (lockQuestionForAnswer; the question has no transaction), then
 * records the count, which takes the wallet's cash-count lock. Count cash takes the cash-count lock
 * first, then marks the open cash_count questions answered. Two devices doing both at once
 * deadlock, and Postgres aborts one. D-070 says "SMS ingest, imports and answers never take a
 * cash-count lock" and that one cycle is left; this answer does, and this is another. Pre-existing
 * (the answer locked the question first before review-24 too), but the table is wrong about it.
 *
 * The count is parked after its cash-count lock (on the gap's line to the wallet, a foreign key,
 * while the wallet row is held), the answer parks on the cash-count lock and is left past its
 * deadlock check, then the count goes on and closes the cycle: Postgres aborts the count.
 */
import { afterAll, describe, expect, it } from 'vitest';
import { recordCashCount } from '../../../src/entries.ts';
import { answerQuestion, raiseCashCheck } from '../../../src/review.ts';
import { asUser, createTestUser, deleteTestUsers } from '../helpers.ts';
import type { TestUser } from '../helpers.ts';
import { NOW, roleId } from './helpers.ts';
import {
  deadlockVictim,
  failure,
  held,
  parkedOrDone,
  pastDeadlockCheck,
  run,
  side,
  until,
} from './race-kit.ts';

/** A user with the weekly cash question open, and their cash wallet. */
async function cashQuestion(user: TestUser): Promise<{ question: string; cash: string }> {
  return asUser(
    user,
    async (ctx) => {
      const id = await raiseCashCheck(ctx);
      if (id === null) throw new Error('no cash question was raised');
      return { question: id, cash: await roleId(ctx, 'cash_wallet') };
    },
    { now: NOW },
  );
}

describe('the cash-count lock against answering the cash question (review-26)', () => {
  const users: TestUser[] = [];
  afterAll(async () => {
    await deleteTestUsers(...users);
  });

  it('never deadlocks Count cash with an answer to "How much cash do you have?"', async () => {
    const user = await createTestUser('lock-order-cash');
    users.push(user);
    const { question, cash } = await cashQuestion(user);
    const wallet = held(async (tx) => tx`select id from nett.accounts where id = ${cash} for update`);
    await until(wallet.ready, 'the wallet row to be held');
    const countSide = side();
    const counted = run(user, countSide, async (ctx) => recordCashCount(ctx, { countedMinor: 50_000 }));
    await expect(parkedOrDone(countSide, 'Count cash to park after its cash-count lock')).resolves.toBe(true);
    const answerSide = side();
    const answered = run(user, answerSide, async (ctx) =>
      answerQuestion(ctx, { questionId: question, answer: { optionId: 'a', cashCountedMinor: 50_000 } }),
    );
    await expect(parkedOrDone(answerSide, 'the answer to park on the cash-count lock')).resolves.toBe(true);
    await pastDeadlockCheck();
    wallet.release();
    const [c, a] = await Promise.allSettled([counted, answered, wallet.done]);
    // Today the count goes on to mark the question answered, parks on the answer, and Postgres
    // aborts it with "deadlock detected" (40P01). Either may win; neither may be a deadlock victim.
    expect({
      count: c.status,
      countDeadlocked: deadlockVictim(c),
      answerDeadlocked: deadlockVictim(a),
      error: failure(c),
    }).toStrictEqual({
      count: 'fulfilled',
      countDeadlocked: false,
      answerDeadlocked: false,
      error: null,
    });
  });
});
