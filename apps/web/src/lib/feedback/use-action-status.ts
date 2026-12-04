'use client';
import { useCallback, useEffect, useRef, useState, useTransition } from 'react';

/** idle → pending while the action runs → done for a moment after it worked → idle. */
export type ActionStatus = 'idle' | 'pending' | 'done';

/** How long a button shows its done state (a tick and "Saved") before it reads as itself again. */
export const DONE_MS = 2000;

/**
 * Runs a button's action and reports its state for ActionButton. The action resolves true when it
 * worked (done follows) and false when it was refused (back to idle; the caller says why, usually
 * in a toast). A second run while done starts over.
 */
export function useActionStatus(): { status: ActionStatus; run: (action: () => Promise<boolean>) => void } {
  const [pending, startTransition] = useTransition();
  const [done, setDone] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(
    () => () => {
      if (timer.current !== null) clearTimeout(timer.current);
    },
    [],
  );

  const run = useCallback((action: () => Promise<boolean>) => {
    if (timer.current !== null) clearTimeout(timer.current);
    setDone(false);
    startTransition(async () => {
      const worked = await action();
      if (!worked) return;
      setDone(true);
      timer.current = setTimeout(() => {
        timer.current = null;
        setDone(false);
      }, DONE_MS);
    });
  }, []);

  if (pending) return { status: 'pending', run };
  return { status: done ? 'done' : 'idle', run };
}
