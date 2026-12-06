/**
 * "Teach nett: taught of total" against Postgres (D-049 as amended in design review 2): every
 * question records when it left 'open', and progress never goes backwards across imports, single
 * answers and Undo. Each test owns its user.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { answerGroup, answerQuestion, dismissQuestion, undoRule } from '../../../src/review.ts';
import type { ReviewProgress } from '../../../src/contracts.ts';
import { swapParsersForTests } from '../../../src/engine/parsers.ts';
import { asUser, deleteTestUsers } from '../helpers.ts';
import type { TestUser } from '../helpers.ts';
import { NOW } from './helpers.ts';
import { testBank } from './testbank.ts';
import type { FileRow } from './testbank.ts';
import { OPENING, category, groupUser, importRows, openAbout, queueOf } from './groups-kit.ts';

const buy = (date: string, merchant: string, amount = -10_000): FileRow => ({
  date,
  desc: `PURCHASE ${merchant}`,
  amount,
});

/** October: SAMPLE ALPHA and SAMPLE BRAVO twice each, SAMPLE SOLO once. */
const OCTOBER: FileRow[] = [
  buy('2026-10-03', 'SAMPLE ALPHA'),
  buy('2026-10-04', 'SAMPLE ALPHA'),
  buy('2026-10-05', 'SAMPLE BRAVO'),
  buy('2026-10-06', 'SAMPLE BRAVO'),
  buy('2026-10-07', 'SAMPLE SOLO'),
];
/** November: SAMPLE CHARLIE and SAMPLE DELTA twice each. */
const NOVEMBER_GROUPS: FileRow[] = [
  buy('2026-11-03', 'SAMPLE CHARLIE'),
  buy('2026-11-04', 'SAMPLE CHARLIE'),
  buy('2026-11-05', 'SAMPLE DELTA'),
  buy('2026-11-06', 'SAMPLE DELTA'),
];

async function progressOf(user: TestUser): Promise<ReviewProgress | null> {
  const queue = await queueOf(user);
  return queue.progress;
}

/** Each question's status and whether it records when it was resolved. */
async function stamps(user: TestUser): Promise<[string, boolean][]> {
  return asUser(user, async (ctx) => {
    const rows = await ctx.tx<{ status: string; stamped: boolean }[]>`
      select status::text as status, resolved_at is not null as stamped from nett.questions
      group by status, resolved_at is not null order by status`;
    return rows.map((r) => [r.status, r.stamped]);
  });
}

/** Answers a group with Groceries; the rule's id. */
async function answerAsGroceries(user: TestUser, groupKey: string): Promise<string> {
  const groceries = await category(user, 'Groceries');
  const result = await asUser(
    user,
    async (ctx) => answerGroup(ctx, { groupKey, answer: { custom: groceries } }),
    {
      now: NOW,
    },
  );
  return result.rule.id;
}

/** The first open question about payments with this description (fails when there is none). */
async function firstOpen(user: TestUser, description: string): Promise<string> {
  const [first] = await openAbout(user, description);
  if (first === undefined) throw new Error(`no open question about ${description}`);
  return first.id;
}

describe('review progress', () => {
  const users: TestUser[] = [];
  let restore: () => void;
  beforeAll(() => {
    restore = swapParsersForTests([testBank]);
  });
  afterAll(async () => {
    restore();
    await deleteTestUsers(...users);
  });

  async function setup(label: string): Promise<TestUser> {
    const { user } = await groupUser(label);
    users.push(user);
    return user;
  }

  it('records when every question left open: answered, auto-resolved or dismissed', async () => {
    const user = await setup('prog-stamp');
    await importRows(user, [...OCTOBER, buy('2026-10-08', 'SAMPLE ECHO'), buy('2026-10-09', 'SAMPLE ECHO')], {
      period: ['2026-10-01', '2026-10-31'],
    });
    const echo = await firstOpen(user, 'PURCHASE SAMPLE ECHO');
    const solo = await firstOpen(user, 'PURCHASE SAMPLE SOLO');
    const groceries = await category(user, 'Groceries');
    // One ECHO answered with a rule auto-resolves the other; SOLO is dismissed.
    await asUser(
      user,
      async (ctx) => answerQuestion(ctx, { questionId: echo, answer: { custom: groceries } }),
      {
        now: NOW,
      },
    );
    await asUser(user, async (ctx) => dismissQuestion(ctx, solo), { now: NOW });
    await expect(stamps(user)).resolves.toStrictEqual([
      ['answered', true],
      ['auto_resolved', true],
      ['dismissed', true],
      ['open', false],
    ]);
  });

  it('never goes backwards across two imports, a single answer and Undo', async () => {
    const user = await setup('prog-two-imports');
    await importRows(user, OCTOBER, { period: ['2026-10-01', '2026-10-31'] });
    const steps: (ReviewProgress | null)[] = [await progressOf(user)];
    await answerAsGroceries(user, 'm:debit:SAMPLE ALPHA');
    steps.push(await progressOf(user));
    await importRows(user, NOVEMBER_GROUPS, { opening: OPENING - 50_000 });
    steps.push(await progressOf(user));
    const charlie = await answerAsGroceries(user, 'm:debit:SAMPLE CHARLIE');
    steps.push(await progressOf(user));
    const solo = await firstOpen(user, 'PURCHASE SAMPLE SOLO');
    const groceries = await category(user, 'Groceries');
    await asUser(
      user,
      async (ctx) => answerQuestion(ctx, { questionId: solo, answer: { custom: groceries } }),
      { now: NOW },
    );
    steps.push(await progressOf(user));
    await asUser(user, async (ctx) => undoRule(ctx, charlie), { now: NOW });
    steps.push(await progressOf(user));
    expect(steps).toStrictEqual([
      { taught: 0, total: 2 }, // October: ALPHA, BRAVO
      { taught: 1, total: 2 }, // ALPHA answered
      { taught: 1, total: 4 }, // November adds CHARLIE, DELTA
      { taught: 2, total: 4 }, // CHARLIE answered
      { taught: 2, total: 4 }, // a single answered: no change
      { taught: 1, total: 4 }, // Undo of CHARLIE
    ]);
  });
});
