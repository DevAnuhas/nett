/**
 * Question persistence: the one place questions are written (ARCHITECTURE.md §6.1). A leaf module:
 * it imports nothing from review, planning or the engine's use-cases, so every module that asks
 * the user something (engine, planning, scheduler) can depend on it without an import cycle.
 * review.ts re-exports raiseQuestion and resolveQuestionsByKey under their pinned names.
 */
import { withTransactionId } from '@nett/core/questions/index.ts';
import type { QuestionDraft } from '@nett/core/types.ts';
import type { Ctx } from './db.ts';
import { maybeOne } from './db.ts';
import { NettError } from './errors.ts';
import { enqueueNotification } from './notify.ts';
import { isUuid, jsonValue } from './engine/rows.ts';
import { questionUrl } from '@nett/core/links.ts';

// C0 controls and DEL. A bank SMS can carry them into a merchant name; the outbox rejects them,
// and a push must never fail the SMS it is about.
// oxlint-disable-next-line no-control-regex -- matching control characters is the point
const CONTROL = /[\u0000-\u001F\u007F]/gu;

/** The push body for a question: its prompt, control characters turned into spaces. */
export function pushBody(prompt: string): string {
  return prompt.replaceAll(CONTROL, ' ');
}

export interface PersistOptions {
  transactionId?: string | null;
  /** Extra context merged over the draft's (e.g. ids only known after writing). */
  context?: Record<string, unknown>;
  /** False: never an instant push, even when urgent (a statement import's history). Default true. */
  push?: boolean;
}

/**
 * Inserts the question unless an open one with the same dedupe key exists (returns that id), or
 * the question is about a payment before the first day Nett counts (null: not asked).
 * Urgent questions enqueue a push notification whose body never carries SMS text or account numbers
 * (unless `push` is false).
 */
/**
 * Whether the transaction is dated before the first day Nett counts (profiles.track_from): Nett
 * never asks about those (docs/DECISIONS.md).
 */
async function beforeStart(ctx: Ctx, transactionId: string): Promise<boolean> {
  const [row] = await ctx.tx<{ before: boolean }[]>`
    select exists (
      select 1 from nett.transactions t join nett.profiles p on p.owner_id = t.owner_id
      where t.id = ${transactionId} and p.track_from is not null and t.purchase_date < p.track_from
    ) as before`;
  return row?.before === true;
}

export async function persistQuestion(
  ctx: Ctx,
  draft: QuestionDraft,
  opts: PersistOptions = {},
): Promise<string | null> {
  const transactionId =
    opts.transactionId ?? (draft.subject?.kind === 'existing' ? draft.subject.transactionId : null);
  if (transactionId !== null && (await beforeStart(ctx, transactionId))) return null;
  const dedupeKey =
    transactionId === null ? draft.dedupeKey : withTransactionId(draft.dedupeKey, transactionId);
  const context = { ...draft.context, ...opts.context };
  const inserted = maybeOne(
    await ctx.tx<{ id: string }[]>`
      insert into nett.questions (kind, prompt, detail, options, best_option_id, transaction_id, context,
                                  amount_minor, currency, urgent, dedupe_key)
      values (${draft.kind}, ${draft.prompt}, ${draft.detail ?? null}, ${ctx.tx.json(jsonValue(draft.options))},
              ${draft.bestOptionId}, ${transactionId}, ${ctx.tx.json(jsonValue(context))},
              ${draft.amount?.minor ?? null}, ${draft.amount?.currency ?? null}, ${draft.urgent}, ${dedupeKey})
      on conflict (owner_id, dedupe_key) where status = 'open' and dedupe_key is not null do nothing
      returning id`,
  );
  if (!inserted) {
    const existing = maybeOne(
      await ctx.tx<{ id: string }[]>`
        select id from nett.questions where dedupe_key = ${dedupeKey} and status = 'open' limit 1`,
    );
    if (!existing) throw new Error('question dedupe conflict without an open question');
    return existing.id;
  }
  if (draft.urgent && opts.push !== false) {
    await enqueueNotification(ctx, {
      kind: 'question',
      title: 'Quick question',
      body: pushBody(draft.prompt),
      url: questionUrl(inserted.id),
      dedupeKey: `question:${inserted.id}`,
    });
    await ctx.tx`update nett.questions set notified_at = ${ctx.now} where id = ${inserted.id}`;
  }
  return inserted.id;
}

/** The questions that were asked (persistQuestion is null for one about a payment before the start). */
export function asked(ids: readonly (string | null)[]): string[] {
  return ids.filter((id): id is string => id !== null);
}

/** Closes open questions (auto_resolved when the engine settled them, superseded when moot). */
export async function closeQuestions(
  ctx: Ctx,
  where: { ids?: readonly string[]; transactionIds?: readonly string[]; kinds?: readonly string[] },
  status: 'auto_resolved' | 'superseded',
): Promise<string[]> {
  const ids = where.ids ?? [];
  const txns = where.transactionIds ?? [];
  if (ids.length === 0 && txns.length === 0) return [];
  const kinds = where.kinds ?? null;
  const rows = await ctx.tx<{ id: string }[]>`
    update nett.questions set status = ${status}
    where status = 'open'
      and (id = any(${[...ids]}::uuid[]) or transaction_id = any(${[...txns]}::uuid[]))
      and (${kinds === null} or kind = any(${kinds ?? []}::text[]))
    returning id`;
  return rows.map((r) => r.id);
}

/**
 * Persists a question (dedupe by draft.dedupeKey among open questions; returns the existing id
 * on conflict; null when it is about a payment before the first day Nett counts) and enqueues an
 * instant notification when draft.urgent. A transaction id from the
 * caller is read through RLS first: not_found, never a foreign-key error.
 */
export async function raiseQuestion(
  ctx: Ctx,
  draft: QuestionDraft,
  opts?: { transactionId?: string | null; push?: boolean },
): Promise<string | null> {
  const transactionId = opts?.transactionId ?? null;
  const subject = transactionId ?? (draft.subject?.kind === 'existing' ? draft.subject.transactionId : null);
  if (subject !== null) {
    const found = isUuid(subject)
      ? await ctx.tx<{ id: string }[]>`select id from nett.transactions where id = ${subject}`
      : [];
    if (found.length === 0) throw new NettError('not_found', 'transaction not found');
  }
  return persistQuestion(ctx, draft, { transactionId, push: opts?.push });
}

/** Closes open questions with this dedupe key (e.g. planning's savings question once settled elsewhere). */
export async function resolveQuestionsByKey(
  ctx: Ctx,
  dedupeKey: string,
  status: 'auto_resolved' | 'dismissed',
): Promise<number> {
  const rows = await ctx.tx<{ id: string }[]>`
    update nett.questions set status = ${status}, answered_at = ${ctx.now}
    where dedupe_key = ${dedupeKey} and status = 'open' returning id`;
  return rows.length;
}
