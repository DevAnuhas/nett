/**
 * What Undo writes once it has checked nothing was touched (docs/ai.md §5.7): created cash entries
 * voided (they stay in history), the links Confirm made removed, the changed payments' classification
 * restored, people Confirm created archived when nothing else uses them, and the questions asked
 * again (a fresh one, as undoRule does). Runs inside Undo's transaction, with every entry locked.
 */
import type { ConfirmResult } from '../contracts-ai.ts';
import type { Ctx } from '../db.ts';
import { askAbout } from '../engine/fresh-questions.ts';
import { loadPlaces, loadProfile } from '../engine/places.ts';
import { loadQuestionRow } from '../engine/question-rows.ts';
import { loadSnapshots, restoreClassification } from '../engine/reclassify.ts';
import { voidTxn } from '../engine/voiding.ts';
import { AI_UNDO_REASON } from './entry-states.ts';
import type { BeforeState } from './proposals.ts';
import { EXPLAINABLE_KINDS } from './explain-subject.ts';
import type { ExplainableKind } from './explain-subject.ts';

/** People Confirm created that nothing else uses now: no live line, fact, rule or shared bill. */
async function unusedPeople(ctx: Ctx, ids: readonly string[]): Promise<string[]> {
  if (ids.length === 0) return [];
  const rows = await ctx.tx<{ id: string }[]>`
    select a.id from nett.accounts a
    where a.id = any(${[...ids]}::uuid[]) and a.archived_at is null
      and not exists (select 1 from nett.ledger_lines l join nett.transactions t on t.id = l.transaction_id
                      where l.account_id = a.id and t.state <> 'void')
      and not exists (select 1 from nett.memory_fact_people p where p.person_id = a.id)
      and not exists (select 1 from nett.rules r where r.action::text like '%' || a.id::text || '%')
      and not exists (select 1 from nett.shared_bill_templates s where s.shares::text like '%' || a.id::text || '%')
    order by a.id`;
  return rows.map((r) => r.id);
}

function isExplainable(kind: string | undefined): kind is ExplainableKind {
  return EXPLAINABLE_KINDS.some((k) => k === kind);
}

export interface Undone {
  voided: string[];
  restored: string[];
  archivedPeople: string[];
}

/** Takes back what Confirm wrote. */
export async function applyUndo(
  ctx: Ctx,
  confirmed: { result: ConfirmResult; before: BeforeState; questionId: string; paymentId: string },
): Promise<Undone> {
  const { result, before } = confirmed;
  const restored = result.changed.map((c) => c.transactionId);
  const voided = result.created.filter((c) => c.kind === 'cash').map((c) => c.id);
  const [places, profile] = await Promise.all([loadPlaces(ctx), loadProfile(ctx)]);
  const created = await loadSnapshots(ctx, places, voided);
  for (const txn of created.values()) {
    // oxlint-disable-next-line no-await-in-loop -- each entry voids on its own
    await voidTxn(ctx, txn, AI_UNDO_REASON);
  }
  for (const link of before.links) {
    // oxlint-disable-next-line no-await-in-loop -- a few links, each on its own
    await ctx.tx`
      delete from nett.transaction_links
      where from_transaction_id = ${link.from} and to_transaction_id = ${link.to} and kind = 'settles'`;
  }
  const changed = await loadSnapshots(ctx, places, restored);
  for (const txn of changed.values()) {
    const was = before.payments[txn.id];
    if (was === undefined) throw new Error('a changed payment without its state before Confirm');
    // oxlint-disable-next-line no-await-in-loop -- each payment rewrites its own lines
    await restoreClassification(ctx, txn, was);
    // oxlint-disable-next-line no-await-in-loop -- see above
    await ctx.tx`
      update nett.transactions set classified_via = ${was.classifiedVia}::nett.classified_via where id = ${txn.id}`;
  }
  const archivedPeople = await unusedPeople(ctx, Object.values(before.newPeople));
  if (archivedPeople.length > 0) {
    await ctx.tx`update nett.accounts set archived_at = ${ctx.now} where id = any(${archivedPeople}::uuid[])`;
  }
  const fresh = await loadSnapshots(ctx, places, restored);
  const question = await loadQuestionRow(ctx, confirmed.questionId);
  const asks: { id: string; kind: ExplainableKind }[] = [
    ...(isExplainable(question?.kind) ? [{ id: confirmed.paymentId, kind: question.kind }] : []),
    ...Object.entries(before.payments).flatMap(([id, was]) =>
      id === confirmed.paymentId ? [] : was.openQuestionKinds.map((kind) => ({ id, kind })),
    ),
  ];
  for (const ask of asks) {
    const txn = fresh.get(ask.id);
    if (txn === undefined) continue;
    // oxlint-disable-next-line no-await-in-loop -- one fresh question at a time
    await askAbout(ctx, { places, profile, txns: [txn], kind: ask.kind });
  }
  return { voided, restored, archivedPeople };
}
