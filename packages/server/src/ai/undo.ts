/**
 * Undo of a confirmed proposal (docs/ai.md §5.7, D-070, D-122): the undoEntry model across every
 * entry Confirm created or changed, in one transaction.
 *
 * - `version` is the version that was confirmed (`ConfirmResult.undo.version`); another is
 *   `moved_on`. Whether an entry was touched is decided by the state stored at Confirm
 *   (entry-states.ts), never by anything the client holds.
 * - Locks every entry (transaction rows in id order), then the cash place's count lock (the order
 *   undoEntry takes, so a cash count or another Undo waits its turn), then the proposal: every
 *   writer's order, payments before what hangs off them.
 * - Refused (`conflict`, `detail.refusal` an UndoRefusal) when any entry was touched.
 * - Otherwise takes everything back (undo-apply.ts).
 * - Idempotent: a second Undo answers `undone: false` and changes nothing. A fact already remembered
 *   from the proposal stays; the person can delete it.
 */
import type { UndoProposalInput, UndoResult } from '../contracts-ai.ts';
import type { Ctx } from '../db.ts';
import { afterPosted } from '../engine/hooks.ts';
import { lockPlace } from '../engine/places.ts';
import { UNDO_REFUSALS } from '../engine/undo-check.ts';
import { NettError } from '../errors.ts';
import { undoRefusal } from './entry-states.ts';
import { lockPayments, lockQuestionsOf } from './locks.ts';
import { expired, isExpired, proposalNotFound, proposalRow, refused, requireVersion } from './proposals.ts';
import type { ProposalRow } from './proposals.ts';
import { applyUndo } from './undo-apply.ts';

function alreadyUndone(proposalId: string): UndoResult {
  return { proposalId, undone: false, voided: [], restored: [], archivedPeople: [] };
}

function confirmedParts(row: ProposalRow) {
  const { confirm_result: result, before_state: before, confirmed_fingerprint: stored } = row;
  if (result === null || before === null || stored === null) {
    throw new Error('a confirmed proposal without what Undo needs');
  }
  return { result, before, stored };
}

/** Undo: idempotent; refused once any entry was touched since Confirm. */
export async function undoProposal(ctx: Ctx, input: UndoProposalInput): Promise<UndoResult> {
  const peek = await proposalRow(ctx, input.proposalId);
  if (peek === null) throw proposalNotFound();
  if (isExpired(peek, ctx.now)) throw expired();
  if (peek.status === 'open') throw refused('not_confirmed');
  if (requireVersion(input.version) !== peek.version) throw refused('moved_on');
  if (peek.status === 'undone') return alreadyUndone(peek.id);
  const { result, before, stored } = confirmedParts(peek);
  const entries = [
    ...result.changed.map((c) => c.transactionId),
    ...result.created.filter((c) => c.kind === 'cash').map((c) => c.id),
  ];
  await lockPayments(ctx, entries);
  const cashPlaces = [
    ...new Set(peek.drafts.flatMap((d) => (d.kind === 'cash' ? [d.accountId] : []))),
  ].toSorted();
  for (const place of cashPlaces) {
    // oxlint-disable-next-line no-await-in-loop -- one lock at a time, in sorted order (undoEntry's order)
    await lockPlace(ctx, 'cash_count', place);
  }
  // Then the questions about them (Undo asks again and closes), then the proposal (locks.ts).
  await lockQuestionsOf(ctx, entries);
  // Another Undo may have won while this one waited for the locks.
  const row = await proposalRow(ctx, peek.id, { lock: true });
  if (row?.status !== 'confirmed') return alreadyUndone(peek.id);
  const refusal = await undoRefusal(ctx, stored);
  if (refusal !== null) throw new NettError('conflict', UNDO_REFUSALS[refusal], { refusal });
  const undone = await applyUndo(ctx, {
    result,
    before,
    questionId: row.question_id,
    paymentId: row.transaction_id,
  });
  await afterPosted(ctx, [...undone.restored, ...undone.voided]);
  await ctx.tx`
    update nett.ai_proposals set status = 'undone', undone_at = ${ctx.now}, updated_at = ${ctx.now}
    where id = ${row.id}`;
  return { proposalId: row.id, undone: true, ...undone };
}
