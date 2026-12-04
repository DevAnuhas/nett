/**
 * Undo of an entry just made (D-070): what the person reads after pressing Undo on Add, Count cash
 * or Settle up. Pure; the toast itself is use-undo-entry.ts.
 */
import type { UndoEntryResult } from '@nett/server/contracts.ts';
import type { ActionResult } from '@/lib/data/result';
import type { UiError } from '@/lib/ui-error';

/** What dev fixture mode hands out as an entry's version (the fixture Undo accepts anything). */
export const FIXTURE_VERSION = 'fixture';

/** The iPhone app's words for a failed Undo. */
export const UNDO_FAILED_TITLE = "Couldn't undo that";

export interface UndoFeedback {
  title: string;
  description: string;
  /** What the toast offers next: Undo again (a passing failure), the entry itself (a refusal), or nothing. */
  next: 'retry' | 'view' | 'none';
}

/** Undone, or why not. A refusal names its reason and opens the entry; a passing failure can be retried. */
export function undoFeedback(result: ActionResult<UndoEntryResult>): UndoFeedback {
  if (result.ok) return { title: 'Undone', description: 'It stays in your history as void.', next: 'none' };
  return failureFeedback(result.error);
}

function failureFeedback(error: UiError): UndoFeedback {
  if (error.code === 'conflict') {
    return { title: UNDO_FAILED_TITLE, description: error.message, next: 'view' };
  }
  return { title: UNDO_FAILED_TITLE, description: error.message, next: error.retryable ? 'retry' : 'none' };
}
