/** The review use-cases' implementation (review.ts keeps the pinned signatures thin). */
import type { Money, QuestionDraft } from '@nett/core/types.ts';
import type { Ctx } from '../db.ts';
import { maybeOne } from '../db.ts';
import type { QuestionCard } from '../contracts.ts';
import { NettError } from '../errors.ts';
import { cashBalance } from './cash.ts';
import { currencyOf, loadPlaces, loadProfile } from './places.ts';
import type { PlaceRow, Places, Profile } from './places.ts';
import { loadQuestionRow, QUESTION_COLUMNS, questionCards } from './question-rows.ts';
import { persistQuestion } from './questions.ts';
import { isUuid } from './rows.ts';
import { flagNeverPosted, holdingReminders } from './sweep.ts';

async function setup(ctx: Ctx): Promise<{ places: Places; profile: Profile }> {
  const [places, profile] = await Promise.all([loadPlaces(ctx), loadProfile(ctx)]);
  return { places, profile };
}

async function queue(ctx: Ctx, limit: number): Promise<QuestionCard[]> {
  const places = await loadPlaces(ctx);
  const rows = await ctx.tx.unsafe<Parameters<typeof questionCards>[2][number][]>(
    `select ${QUESTION_COLUMNS} from nett.questions where status = 'open'
     order by urgent desc, created_at, id limit $1`,
    [limit],
  );
  return questionCards(ctx, places, rows);
}

async function card(ctx: Ctx, id: string): Promise<QuestionCard> {
  const row = await loadQuestionRow(ctx, id);
  if (!row) throw new NettError('not_found', 'question not found');
  const [only] = await questionCards(ctx, await loadPlaces(ctx), [row]);
  if (!only) throw new NettError('not_found', 'question not found');
  return only;
}

async function dismiss(ctx: Ctx, id: string): Promise<void> {
  const row = await loadQuestionRow(ctx, id, { lock: true });
  if (!row) throw new NettError('not_found', 'question not found');
  if (row.status === 'dismissed') return;
  if (row.status !== 'open') {
    throw new NettError('conflict', `this question is already ${row.status.replace('_', ' ')}`);
  }
  await ctx.tx`update nett.questions set status = 'dismissed', answered_at = ${ctx.now}, answered_via = ${ctx.actor.type} where id = ${id}`;
}

async function questionByKey(ctx: Ctx, key: string): Promise<{ id: string; status: string } | null> {
  return maybeOne(
    await ctx.tx<{ id: string; status: string }[]>`
      select id, status from nett.questions where dedupe_key = ${key} order by created_at desc limit 1`,
  );
}

async function cashExpected(ctx: Ctx, cash: PlaceRow): Promise<Money> {
  const currency = currencyOf(cash);
  return { minor: await cashBalance(ctx, cash.id, currency), currency };
}

/** Persists a question; a transaction id from the caller is read through RLS first (not_found, never an FK error). */
async function raise(ctx: Ctx, draft: QuestionDraft, transactionId: string | null = null): Promise<string> {
  const subject = transactionId ?? (draft.subject?.kind === 'existing' ? draft.subject.transactionId : null);
  if (subject !== null) {
    const found = isUuid(subject)
      ? await ctx.tx<{ id: string }[]>`select id from nett.transactions where id = ${subject}`
      : [];
    if (found.length === 0) throw new NettError('not_found', 'transaction not found');
  }
  return persistQuestion(ctx, draft, { transactionId });
}

async function sweep(ctx: Ctx): Promise<{ flagged: number }> {
  const profile = await loadProfile(ctx);
  const flagged = await flagNeverPosted(ctx, profile);
  await holdingReminders(ctx, profile);
  return { flagged };
}

/** Closes open questions with this dedupe key (planning's savings question, etc.). */
async function resolveByKey(
  ctx: Ctx,
  dedupeKey: string,
  status: 'auto_resolved' | 'dismissed',
): Promise<number> {
  const rows = await ctx.tx<{ id: string }[]>`
    update nett.questions set status = ${status}, answered_at = ${ctx.now}
    where dedupe_key = ${dedupeKey} and status = 'open' returning id`;
  return rows.length;
}

export const review = {
  setup,
  queue,
  card,
  dismiss,
  questionByKey,
  cashExpected,
  raise,
  sweep,
  resolveByKey,
};
