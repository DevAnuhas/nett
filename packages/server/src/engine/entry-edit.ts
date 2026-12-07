/** editTransaction and voidTransaction (ARCHITECTURE.md §5.3, §3.4). */
import type { Ctx } from '../db.ts';
import type { EditTransactionInput } from '../contracts.ts';
import { NettError } from '../errors.ts';
import { assertProject, cleanText } from './entry-kit.ts';
import { afterPosted } from './hooks.ts';
import { loadPlaces } from './places.ts';
import { classifiedByActor, loadSnapshot, reclassify } from './reclassify.ts';
import { ruleFromAnswer } from './rule-from-answer.ts';
import { jsonValue } from './rows.ts';
import { voidTxn } from './voiding.ts';

/** Classify / tag / describe a transaction; open classify questions on it count as answered. */
export async function editEntry(ctx: Ctx, input: EditTransactionInput): Promise<void> {
  const places = await loadPlaces(ctx);
  const txn = await loadSnapshot(ctx, places, input.transactionId);
  if (txn.state === 'void') throw new NettError('conflict', 'this transaction is void');
  const touched = [txn.id];
  if (input.classify?.type === 'tag') {
    await assertProject(ctx, input.classify.projectId);
    await ctx.tx`update nett.transactions set project_id = ${input.classify.projectId} where id = ${txn.id}`;
  } else if (input.classify) {
    await reclassify(ctx, places, txn, {
      action: input.classify,
      ruleId: null,
      confidence: 100,
      classifiedVia: classifiedByActor(ctx.actor.type, 'edit'),
    });
    const answered = await ctx.tx<{ id: string }[]>`
      update nett.questions set status = 'answered', answer = ${ctx.tx.json(jsonValue({ custom: input.classify }))},
        answered_at = ${ctx.now}, answered_via = ${ctx.actor.type}
      where transaction_id = ${txn.id} and status = 'open' and kind in ('categorize', 'transfer_or_spend', 'person_overpaid')
      returning id`;
    if (input.saveAsRule === true) {
      const made = await ruleFromAnswer(ctx, places, {
        questionId: answered[0]?.id ?? null,
        transactionId: txn.id,
        action: input.classify,
      });
      touched.push(...(made?.filed ?? []));
    }
  }
  if (input.projectId !== undefined) {
    await assertProject(ctx, input.projectId);
    await ctx.tx`update nett.transactions set project_id = ${input.projectId} where id = ${txn.id}`;
  }
  if (input.description !== undefined) {
    await ctx.tx`update nett.transactions set description = ${cleanText(input.description, 'description', 200)} where id = ${txn.id}`;
  }
  if (input.note !== undefined) {
    await ctx.tx`update nett.transactions set note = ${input.note === null ? null : input.note.trim().slice(0, 500)} where id = ${txn.id}`;
  }
  await afterPosted(ctx, touched);
}

export async function voidEntry(ctx: Ctx, transactionId: string, reason: string): Promise<void> {
  const places = await loadPlaces(ctx);
  const txn = await loadSnapshot(ctx, places, transactionId);
  await voidTxn(ctx, txn, reason);
  await afterPosted(ctx, [txn.id]);
}
