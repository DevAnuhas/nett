'use client';
import { CircleCheck } from 'lucide-react';
import { createContext, use, useCallback, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { ChevronLink } from '@/components/nett/chevron-link';
import { undoFeedback } from '@/lib/questions/answer-feedback';

/**
 * Reports what an undo did, in the server's numbers (how many payments went back to Questions), and
 * returns the result row, for the confirmation to focus once it closes.
 */
type ReportUndo = (revertedCount: number) => HTMLElement | null;

// Outside the Rules list there is nowhere to show it.
const UndoReport = createContext<ReportUndo>(() => null);

export function useUndoReport(): ReportUndo {
  return use(UndoReport);
}

/**
 * The Rules list with the iPhone app's result row above it: after an undo, "Rule removed. 3
 * transactions are back in Questions." and, when any went back, "Go to Questions". The row is a
 * polite live region that is always there, so the result is announced. It takes focus once the
 * ConfirmSheet has closed (the report returns it for that), because the undone rule's own button
 * leaves the list. Focusing it any earlier loses: the open sheet's focus trap takes focus back, and
 * its close would return focus to that button while the list refresh is still on its way.
 */
export function UndoResultArea({ children }: { children: ReactNode }) {
  const [reverted, setReverted] = useState<{ count: number } | null>(null);
  const row = useRef<HTMLOutputElement>(null);
  const report = useCallback((count: number) => {
    setReverted({ count });
    return row.current;
  }, []);
  return (
    <UndoReport value={report}>
      <output
        ref={row}
        aria-live="polite"
        tabIndex={-1}
        className={
          reverted === null
            ? 'sr-only'
            : 'flex flex-wrap items-center justify-between gap-x-4 gap-y-1 rounded-lg border bg-card px-4 py-2 outline-none focus-visible:ring-2 focus-visible:ring-ring'
        }
      >
        {reverted === null ? null : (
          <>
            <span className="flex items-center gap-2 py-2">
              <CircleCheck aria-hidden="true" className="size-4 shrink-0 text-positive" />
              {undoFeedback(reverted.count)}
            </span>
            {reverted.count === 0 ? null : <ChevronLink href="/questions">Go to Questions</ChevronLink>}
          </>
        )}
      </output>
      {children}
    </UndoReport>
  );
}
