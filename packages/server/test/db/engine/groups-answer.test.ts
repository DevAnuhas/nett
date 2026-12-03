/**
 * Answering a group by option (contracts-5 §A, design review 2): option ids are positions in one
 * question's list, so an option is resolved against the question the client saw (its
 * representativeQuestionId), never against whichever member is newest when the answer lands.
 * Each test owns its user.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { QuestionOption } from '@nett/core/types.ts';
import { ingestSms } from '../../../src/ingest.ts';
import { answerGroup, answerQuestion } from '../../../src/review.ts';
import type { QuestionGroup } from '../../../src/contracts.ts';
import { swapParsersForTests } from '../../../src/engine/parsers.ts';
import { asUser, deleteTestUsers } from '../helpers.ts';
import type { TestUser } from '../helpers.ts';
import { linesOf, NOW } from './helpers.ts';
import { sms, testBank } from './testbank.ts';
import { CAFE, MART, NOVEMBER, groupsOf, groupUser, importRows, openAbout, outcome } from './groups-kit.ts';

/** A newer SAMPLE MART payment by card: it becomes the group's newest member. */
async function newerMart(user: TestUser): Promise<void> {
  await asUser(
    user,
    async (ctx) =>
      ingestSms(ctx, {
        text: sms({
          type: 'purchase',
          card: '1234',
          amount: '1200.00',
          ccy: 'LKR',
          merchant: 'SAMPLE MART',
          at: '2026-11-28T10:00:00+05:30',
        }),
        sender: 'TESTBANK',
        receivedAt: '2026-11-28T10:00:10+05:30',
        via: 'test',
      }),
    { now: NOW },
  );
}

/** The first option of a group that files into a category. */
function categoryOption(group: QuestionGroup | undefined): QuestionOption {
  const option = group?.options.find((o) => o.action.type === 'categorize' && o.rulable);
  if (option === undefined) throw new Error('the group offers no category');
  return option;
}

/** Gives every option of a question the same category action: its ranking moved under the client. */
async function shiftOptions(user: TestUser, questionId: string, categoryName: string): Promise<void> {
  await asUser(user, async (ctx) => {
    const [place] = await ctx.tx<{ id: string }[]>`
      select id from nett.accounts where kind = 'expense' and name = ${categoryName}`;
    const action = { type: 'categorize', categoryId: place?.id ?? '' };
    await ctx.tx`
      update nett.questions set options = (
        select jsonb_agg(case when o->>'id' = 'other' then o else jsonb_set(o, '{action}', ${ctx.tx.json(action)}) end)
        from jsonb_array_elements(options) o)
      where id = ${questionId}`;
  });
}

/** The open group with this key (fails when there is none). */
async function groupNamed(user: TestUser, key: string): Promise<QuestionGroup> {
  const groups = await groupsOf(user);
  const group = groups.find((g) => g.key === key);
  if (group === undefined) throw new Error(`no open group ${key}`);
  return group;
}

/** A category other than this one. */
function anotherCategory(label: string): string {
  return label === 'Transport' ? 'Health' : 'Transport';
}

async function transactionOf(user: TestUser, questionId: string): Promise<string> {
  return asUser(user, async (ctx) => {
    const [row] = await ctx.tx<{ transaction_id: string }[]>`
      select transaction_id from nett.questions where id = ${questionId}`;
    if (row === undefined) throw new Error('no such question');
    return row.transaction_id;
  });
}

/** The answer each question stores. */
async function storedAnswers(user: TestUser, questionIds: readonly string[]): Promise<unknown[]> {
  return asUser(user, async (ctx) => {
    const rows = await ctx.tx<{ id: string; answer: unknown }[]>`
      select id, answer from nett.questions where id = any(${[...questionIds]}::uuid[])`;
    return questionIds.map((id) => rows.find((r) => r.id === id)?.answer);
  });
}

/** Where each payment was filed (the second line's place). */
async function filedTo(user: TestUser, txnIds: readonly string[]): Promise<(string | undefined)[]> {
  const lines = await Promise.all(txnIds.map(async (id) => linesOf(user, id)));
  return lines.map(([, filed]) => filed?.[0]);
}

describe('answering a group by option', () => {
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
    await importRows(user, NOVEMBER);
    return user;
  }

  it('files the group with the option of the question the client saw, after a newer member arrived', async () => {
    const user = await setup('grp-opt-race');
    const [mart] = await groupsOf(user);
    const option = categoryOption(mart);
    await newerMart(user);
    const newest = await groupNamed(user, MART);
    // The newest member now ranks another category at every position.
    await shiftOptions(user, newest.representativeQuestionId, anotherCategory(option.label));
    const members = await openAbout(user, 'PURCHASE SAMPLE MART');
    const smsMember = await transactionOf(user, newest.representativeQuestionId);
    const result = await asUser(
      user,
      async (ctx) =>
        answerGroup(ctx, {
          groupKey: MART,
          questionId: mart?.representativeQuestionId,
          answer: { optionId: option.id },
        }),
      { now: NOW },
    );
    const txns = [...members.map((m) => m.txn), smsMember];
    expect({
      newestChanged: newest.representativeQuestionId !== mart?.representativeQuestionId,
      filed: await filedTo(user, txns),
      rule: result.rule.summary,
    }).toStrictEqual({
      newestChanged: true,
      filed: txns.map(() => option.label),
      rule: `Merchant is "SAMPLE MART" -> ${option.label}`,
    });
  });

  it('stores on every member the action it was filed with, never the option id', async () => {
    const user = await setup('grp-opt-stored');
    const [mart] = await groupsOf(user);
    const option = categoryOption(mart);
    await newerMart(user);
    const grown = await groupNamed(user, MART);
    // The newest member's option at that position now means something else.
    await shiftOptions(user, grown.representativeQuestionId, anotherCategory(option.label));
    const result = await asUser(
      user,
      async (ctx) =>
        answerGroup(ctx, {
          groupKey: MART,
          questionId: mart?.representativeQuestionId,
          answer: { optionId: option.id },
        }),
      { now: NOW },
    );
    const members = result.resolvedQuestionIds;
    await expect(storedAnswers(user, members)).resolves.toStrictEqual(
      members.map(() => ({ custom: option.action, saveAsRule: true })),
    );
  });

  it('refuses an option without its question, or once that question has left the group', async () => {
    const user = await setup('grp-opt-refuse');
    const [mart, cafe] = await groupsOf(user);
    const option = categoryOption(mart);
    await newerMart(user);
    const [older] = await openAbout(user, 'PURCHASE SAMPLE MART');
    const olderId = String(older?.id);
    // One member answered on its own (no rule): it is no longer in the group.
    await asUser(
      user,
      async (ctx) =>
        answerQuestion(ctx, { questionId: olderId, answer: { optionId: option.id, saveAsRule: false } }),
      { now: NOW },
    );
    const attempt = async (questionId?: string) =>
      outcome(
        asUser(
          user,
          async (ctx) => answerGroup(ctx, { groupKey: MART, questionId, answer: { optionId: option.id } }),
          {
            now: NOW,
          },
        ),
      );
    expect([
      await attempt(),
      await attempt(cafe?.representativeQuestionId),
      await attempt(olderId),
      await attempt('not-a-question'),
    ]).toStrictEqual(['invalid_input', 'invalid_input', 'invalid_input', 'invalid_input']);
    const after = await groupsOf(user);
    expect([cafe?.key, after.find((g) => g.key === MART)?.count]).toStrictEqual([CAFE, 2]);
  });
});
