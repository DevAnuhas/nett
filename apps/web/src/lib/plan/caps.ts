/**
 * Removing a cap is reversible (the iPhone app's, parity rule 4 Dec): Undo sets the same cap
 * again, so it needs no confirmation first. Pure.
 */
import type { PlanView, SetPlanInput } from '@nett/server/contracts.ts';

type Cap = Pick<PlanView['caps'][number], 'categoryId' | 'name' | 'cap'>;

export function capRemoval(cap: Cap): SetPlanInput {
  return { section: 'cap', categoryId: cap.categoryId, capMinor: null };
}

/** What Undo sends: the cap as it was. */
export function capRestore(cap: Cap): SetPlanInput {
  return { section: 'cap', categoryId: cap.categoryId, capMinor: cap.cap.minor };
}

/** 'Removed the Groceries cap'. */
export function removedCapMessage(cap: Cap): string {
  return `Removed the ${cap.name} cap`;
}

export const CAP_UNDO_HINT = 'You can undo this for a few seconds after.';
export const CAP_SAVED = 'Cap saved';
export const UNDO_FAILED = "Couldn't undo";
