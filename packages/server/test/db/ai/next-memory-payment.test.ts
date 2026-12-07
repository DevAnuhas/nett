import { afterAll, describe, expect, it } from 'vitest';
import { one } from '../../../src/db.ts';
import type { Ctx } from '../../../src/db.ts';
import { entries, review } from '../../../src/index.ts';
import { asUser, createTestUser, deleteTestUsers, testSql } from '../helpers.ts';
import type { TestUser } from '../helpers.ts';
import { evenSplit, insertFact, seedSubject } from './ai-kit.ts';

const NOW = new Date('2026-12-01T04:30:00Z');

async function postPayment(ctx: Ctx): Promise<string> {
  const next = await entries.addTransaction(ctx, {
    description: 'Sample Cafe',
    merchant: 'Sample Cafe',
    direction: 'out',
    amount: { minor: 1800, currency: 'LKR' },
  });
  return one(
    await ctx.tx<{ id: string }[]>`
    select id from nett.questions where transaction_id = ${next.id} and status = 'open'`,
  ).id;
}

describe('memory for the next payment', () => {
  const users: TestUser[] = [];

  afterAll(async () => {
    await deleteTestUsers(...users);
  });

  it('puts the matched split on the next ordinary payment while AI is off', async () => {
    const user = await createTestUser('next-memory-payment');
    users.push(user);
    const { factId, personId } = await asUser(
      user,
      async (ctx) => {
        await ctx.tx`update nett.profiles set ai_enabled = false where owner_id = ${ctx.userId}`;
        const subject = await seedSubject(ctx);
        const saved = await insertFact(ctx, { split: evenSplit(subject), people: [subject.ama] });
        return { factId: saved, personId: subject.ama };
      },
      { now: NOW },
    );
    const questionId = await asUser(user, postPayment, { now: NOW });
    const card = await asUser(user, async (ctx) => review.getQuestion(ctx, questionId), {
      now: NOW,
      readOnly: true,
    });
    expect(card.proposal).toMatchObject({
      factId,
      preview: [
        {
          kind: 'payment',
          total: { minor: 1800, currency: 'LKR' },
          shares: [{ person: { personId }, amount: { minor: 900, currency: 'LKR' } }],
          myShare: { amount: { minor: 900, currency: 'LKR' } },
        },
        { kind: 'person_balance', person: { personId }, change: { minor: 900, currency: 'LKR' } },
      ],
    });
  });

  it('posts safely while the matching fact is locked for editing', async () => {
    const user = await createTestUser('next-memory-locked');
    users.push(user);
    const factId = await asUser(user, async (ctx) => {
      const subject = await seedSubject(ctx);
      return insertFact(ctx, { split: evenSplit(subject), people: [subject.ama] });
    });
    const whileLocked = await testSql().begin(async (tx) => {
      await tx`select id from nett.memory_facts where id = ${factId} for update`;
      return asUser(
        user,
        async (ctx) => {
          await ctx.tx`set local lock_timeout = '750ms'`;
          const questionId = await postPayment(ctx);
          return review.getQuestion(ctx, questionId);
        },
        { now: NOW },
      );
    });
    expect(whileLocked.proposal).toBeNull();

    const afterUnlock = await asUser(user, async (ctx) => review.getQuestion(ctx, await postPayment(ctx)), {
      now: NOW,
    });
    expect(afterUnlock.proposal?.factId).toBe(factId);
  });
});
