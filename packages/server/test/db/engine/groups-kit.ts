/**
 * Shared setup for the question-group DB tests (contracts-5 §A): a test bank with a card, a
 * November statement where two merchants repeat, and readers for the queue and questions.
 * Synthetic data only; every caller creates and deletes its own users.
 */
import { importStatement } from '../../../src/imports.ts';
import { getReviewQueue, listRules } from '../../../src/review.ts';
import type { ImportResult, QuestionGroup, ReviewQueue } from '../../../src/contracts.ts';
import { NettError } from '../../../src/errors.ts';
import { asUser, createTestUser } from '../helpers.ts';
import type { TestUser } from '../helpers.ts';
import { createBank, NOW, placeId, questionsOf } from './helpers.ts';
import { statementFile } from './testbank.ts';
import type { FileRow } from './testbank.ts';

export const ACCOUNT = '8000000001';
export const OPENING = 10_000_000;
export const MART = 'm:debit:SAMPLE MART';
export const CAFE = 'm:debit:SAMPLE CAFE';

export const NOVEMBER: FileRow[] = [
  { date: '2026-11-03', desc: 'PURCHASE SAMPLE CAFE', amount: -85_000 },
  { date: '2026-11-05', desc: 'PURCHASE SAMPLE MART', amount: -300_000 },
  { date: '2026-11-10', desc: 'PURCHASE SAMPLE CAFE', amount: -92_000 },
  { date: '2026-11-12', desc: 'PURCHASE SAMPLE BOOKS', amount: -10_000 },
  { date: '2026-11-20', desc: 'PURCHASE SAMPLE CAFE', amount: -40_000 },
  { date: '2026-11-25', desc: 'PURCHASE SAMPLE MART', amount: -250_000 },
];

export async function importRows(
  user: TestUser,
  rows: readonly FileRow[],
  opts: { account?: string; opening?: number; period?: [string, string]; currency?: string } = {},
): Promise<ImportResult> {
  const period = opts.period ?? ['2026-11-01', '2026-11-30'];
  const bytes = statementFile({
    account: opts.account ?? ACCOUNT,
    opening: opts.opening ?? OPENING,
    period,
    rows,
    currency: opts.currency,
  });
  return asUser(
    user,
    async (ctx) =>
      importStatement(ctx, { fileName: `${period[0]}.txt`, bytes, mimeType: 'text/plain', via: 'test' }),
    { now: NOW },
  );
}

export async function queueOf(user: TestUser, limit?: number): Promise<ReviewQueue> {
  return asUser(user, async (ctx) => getReviewQueue(ctx, limit === undefined ? {} : { limit }), { now: NOW });
}

/** The open questions' group keys by their transaction's description. */
export async function keysOf(user: TestUser): Promise<[string, string | null][]> {
  return asUser(user, async (ctx) => {
    const rows = await ctx.tx<{ description: string; group_key: string | null }[]>`
      select t.description, q.group_key from nett.questions q join nett.transactions t on t.id = q.transaction_id
      where q.status = 'open' order by t.purchase_date, t.id`;
    return rows.map((r) => [r.description, r.group_key]);
  });
}

export async function category(
  user: TestUser,
  name: string,
): Promise<{ type: 'categorize'; categoryId: string }> {
  return { type: 'categorize', categoryId: await asUser(user, async (ctx) => placeId(ctx, name)) };
}

export async function groupsOf(user: TestUser): Promise<QuestionGroup[]> {
  const queue = await queueOf(user);
  return queue.groups;
}

/** The open questions about payments with this description, oldest payment first. */
export async function openAbout(user: TestUser, description: string): Promise<{ id: string; txn: string }[]> {
  return asUser(user, async (ctx) => [
    ...(await ctx.tx<{ id: string; txn: string }[]>`
      select q.id, q.transaction_id as txn from nett.questions q join nett.transactions t on t.id = q.transaction_id
      where q.status = 'open' and t.description = ${description} order by t.purchase_date, t.id`),
  ]);
}

/** The group's option that files into this category. */
export function optionFor(group: QuestionGroup | undefined, categoryId: string): string {
  const option = group?.options.find(
    (o) => o.action.type === 'categorize' && o.action.categoryId === categoryId,
  );
  if (option === undefined) throw new Error('no option for that category');
  return option.id;
}

export async function countOf(user: TestUser, status: string): Promise<number> {
  const rows = await questionsOf(user, status);
  return rows.length;
}

export async function rulesOf(user: TestUser): Promise<[string, number][]> {
  const rules = await asUser(user, async (ctx) => listRules(ctx));
  return rules.map((r) => [r.summary, r.hitCount]);
}

/** The error code a call fails with ('ok' when it does not fail). */
export async function outcome(call: Promise<unknown>): Promise<string> {
  try {
    await call;
    return 'ok';
  } catch (error) {
    return error instanceof NettError ? error.code : String(error);
  }
}

/** A user with the test bank (account and card 1234); the caller deletes it. */
export async function groupUser(label: string): Promise<{ user: TestUser; bank: string }> {
  const user = await createTestUser(label);
  const bank = await createBank(user, {
    name: 'Test savings',
    aliases: [
      { kind: 'account_number', value: ACCOUNT },
      { kind: 'card_last4', value: '1234' },
    ],
  });
  return { user, bank };
}
