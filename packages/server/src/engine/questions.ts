/** Persisting questions: dedupe among open questions, urgent ones enqueue an instant notification. */
import { withTransactionId } from '@nett/core/questions/index.ts';
import type { QuestionDraft } from '@nett/core/types.ts';
import type { Ctx } from '../db.ts';
import { maybeOne } from '../db.ts';
import { notify } from './hooks.ts';
import { jsonValue } from './rows.ts';

export interface PersistOptions {
  transactionId?: string | null;
  /** Extra context merged over the draft's (e.g. ids only known after writing). */
  context?: Record<string, unknown>;
}

/**
 * Inserts the question unless an open one with the same dedupe key exists (returns that id).
 * Urgent questions enqueue a push notification whose body never carries SMS text or account numbers.
 */
export async function persistQuestion(
  ctx: Ctx,
  draft: QuestionDraft,
  opts: PersistOptions = {},
): Promise<string> {
  const transactionId =
    opts.transactionId ?? (draft.subject?.kind === 'existing' ? draft.subject.transactionId : null);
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
  if (draft.urgent) {
    const queued = await notify(ctx, {
      kind: 'question',
      title: 'Quick question',
      body: draft.prompt,
      url: `/questions?q=${inserted.id}`,
      dedupeKey: `question:${inserted.id}`,
    });
    if (queued) await ctx.tx`update nett.questions set notified_at = ${ctx.now} where id = ${inserted.id}`;
  }
  return inserted.id;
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
