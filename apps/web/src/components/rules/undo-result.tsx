'use client';
import { CircleCheck } from 'lucide-react';
import { createContext, use, useCallback, useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { ChevronLink } from '@/components/nett/chevron-link';
import { undoFeedback } from '@/lib/questions/answer-feedback';

/** Reports what an undo did, in the server's numbers: how many payments went back to Questions. */
const UndoReport = createContext<(revertedCount: number) => void>(() => {
  // Outside the Rules list there is nowhere to show it.
});

export function useUndoReport(): (revertedCount: number) => void {
  return use(UndoReport);
}

/**
 * The Rules list with the iPhone app's result row above it: after an undo, "Rule removed. 3
 * transactions are back in Questions." and, when any went back, "Go to Questions". The row is a
 * polite live region that is always there, so the result is announced, and it takes focus: the
 * undone rule's own button has left the list by then.
 */
export function UndoResultArea({ children }: { children: ReactNode }) {
  const [reverted, setReverted] = useState<{ count: number } | null>(null);
  const row = useRef<HTMLOutputElement>(null);
  const report = useCallback((count: number) => {
    setReverted({ count });
  }, []);
  useEffect(() => {
    if (reverted !== null) row.current?.focus();
  }, [reverted]);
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
