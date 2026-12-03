/**
 * history-aug-nov-2026 (contracts-5 §A): four months of ComBank history imported at once show the
 * groups and singles expected.json lists; five group answers leave only the two singles open, and
 * no question pushed (every purchase is history). Each test replays on its own user.
 */
import { afterAll, describe, expect, it } from 'vitest';
import { answerGroup, getReviewQueue, listRules } from '../../../src/review.ts';
import type { ReviewQueue } from '../../../src/contracts.ts';
import { asUser, deleteTestUsers } from '../helpers.ts';
import type { TestUser } from '../helpers.ts';
import { placeId } from './helpers.ts';
import type { ExpectedJson } from './scenario-kit.ts';
import { loadExpected, replay, scenarioLedger } from './scenario-kit.ts';

const SCENARIO = 'history-aug-nov-2026';

async function queueOf(user: TestUser): Promise<ReviewQueue> {
  return asUser(user, async (ctx) => getReviewQueue(ctx, { limit: 50 }));
}

/** The queue in expected.json's terms. */
function asExpected(queue: ReviewQueue): NonNullable<ExpectedJson['questionGroups']> {
  return {
    groups: queue.groups.map((g) => ({
      label: g.label,
      kind: g.kind,
      count: g.count,
      totalMinor: g.total.minor,
      firstDate: g.firstDate,
      lastDate: g.lastDate,
    })),
    singles: queue.singles
      .map((s) => ({
        label: s.transaction?.merchant ?? '',
        kind: s.kind,
        date: s.transaction?.purchaseDate ?? '',
        amountMinor: s.transaction?.amount.minor ?? 0,
      }))
      .toSorted((a, b) => a.date.localeCompare(b.date) || a.label.localeCompare(b.label)),
  };
}

/** The category the scenario answers a merchant's purchases with. */
function categoryFor(expected: ExpectedJson, label: string): string {
  const answer = expected.questions?.find((q) => q.subject.merchant === label)?.answer;
  if (answer?.type !== 'categorize') throw new Error(`no category answer for ${label}`);
  return answer.category;
}

async function pushesOf(user: TestUser): Promise<number> {
  return asUser(user, async (ctx) => {
    const [row] = await ctx.tx<{ n: number }[]>`select count(*)::int as n from nett.notifications`;
    return row?.n ?? 0;
  });
}

describe('history-aug-nov-2026', () => {
  const users: TestUser[] = [];
  afterAll(async () => {
    await deleteTestUsers(...users);
  });

  async function replayed(label: string) {
    const ledger = await scenarioLedger(label);
    users.push(ledger.user);
    await replay(ledger, SCENARIO);
    return ledger;
  }

  it('shows exactly the groups and singles expected.json lists, without a single push', async () => {
    const { user } = await replayed('hist-queue');
    const expected = await loadExpected(SCENARIO);
    const queue = await queueOf(user);
    expect({
      queue: asExpected(queue),
      progress: queue.progress,
      pushes: await pushesOf(user),
    }).toStrictEqual({
      queue: expected.questionGroups,
      progress: { taught: 0, total: 5 },
      pushes: 0,
    });
  });

  it('five group answers leave only the two singles open, with five rules', async () => {
    const { user } = await replayed('hist-answer');
    const expected = await loadExpected(SCENARIO);
    const { groups } = await queueOf(user);
    for (const group of groups) {
      // oxlint-disable-next-line no-await-in-loop -- one answer after the other, as a person taps them
      await asUser(user, async (ctx) =>
        answerGroup(ctx, {
          groupKey: group.key,
          answer: {
            custom: {
              type: 'categorize',
              categoryId: await placeId(ctx, categoryFor(expected, group.label)),
            },
          },
        }),
      );
    }
    const after = await queueOf(user);
    const rules = await asUser(user, async (ctx) => listRules(ctx));
    expect({
      answered: groups.length,
      queue: asExpected(after),
      progress: after.progress,
      rules: rules.map((r) => r.hitCount).toSorted((a, b) => a - b),
    }).toStrictEqual({
      answered: 5,
      queue: { groups: [], singles: expected.questionGroups?.singles },
      progress: null,
      rules: [4, 6, 7, 9, 12],
    });
  });
});
