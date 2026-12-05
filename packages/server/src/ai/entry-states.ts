/**
 * Each entry's state right after Confirm (docs/ai.md §5.7), and Undo's check against it:
 *
 * - a created cash entry keeps its D-070 entry version (undo-check.ts), so Undo refuses exactly as
 *   undoEntry would: void, confirmed by a statement, matched to a bank message, linked, counted
 *   since, or changed in any other way;
 * - a changed payment keeps its classification state (subject.ts): voided since is `already_void`,
 *   a new link is `linked`, any other change to its classification, links or questions is
 *   `changed`. A statement clearing its bank line is none of these.
 */
import type { UndoRefusal } from '../contracts-undo.ts';
import type { Ctx } from '../db.ts';
import { loadEntryState } from '../engine/entry-undo.ts';
import { entryVersionOf, undoDecision } from '../engine/undo-check.ts';
import type { ConfirmedFingerprint } from './proposals.ts';
import { classificationStates, stateText } from './subject.ts';

/** The void reason of a cash entry Undo takes back: it stays in history with it. */
export const AI_UNDO_REASON = 'Undone: worked out from your words';

/** The flow a created cash entry's version is taken under (it is a settlement). */
const CASH_FLOW = 'settle';

/** Every created and changed entry's state, read now (after Confirm's writes and hooks). */
export async function confirmedFingerprint(
  ctx: Ctx,
  entries: { changed: readonly string[]; created: readonly string[] },
): Promise<ConfirmedFingerprint> {
  const states = await classificationStates(ctx, entries.changed);
  const created: ConfirmedFingerprint['created'] = {};
  for (const id of entries.created) {
    // oxlint-disable-next-line no-await-in-loop -- a few entries, read one by one
    const state = await loadEntryState(ctx, id);
    if (state === null) throw new Error('a cash entry Confirm created is missing');
    // oxlint-disable-next-line no-await-in-loop -- see above
    created[id] = await entryVersionOf(state, CASH_FLOW);
  }
  return { changed: Object.fromEntries(states), created };
}

/**
 * Why Undo must refuse, or null when every entry is as Confirm left it. A created cash entry Undo
 * already voided counts as untouched (a retried Undo never gets this far: the proposal is undone).
 */
export async function undoRefusal(ctx: Ctx, stored: ConfirmedFingerprint): Promise<UndoRefusal | null> {
  for (const [id, version] of Object.entries(stored.created)) {
    // oxlint-disable-next-line no-await-in-loop -- one entry at a time; the first refusal wins
    const state = await loadEntryState(ctx, id);
    if (state === null) return 'changed';
    // oxlint-disable-next-line no-await-in-loop -- see above
    const current = await entryVersionOf(state, CASH_FLOW);
    const decision = undoDecision(state, { current, given: version }, AI_UNDO_REASON);
    if (decision.kind === 'refuse') return decision.refusal;
  }
  const now = await classificationStates(ctx, Object.keys(stored.changed));
  for (const [id, before] of Object.entries(stored.changed)) {
    const state = now.get(id);
    if (state === undefined) return 'changed';
    if (state.void) return 'already_void';
    if (state.links.some((link) => !before.links.includes(link))) return 'linked';
    if (stateText(state) !== stateText(before)) return 'changed';
  }
  return null;
}
