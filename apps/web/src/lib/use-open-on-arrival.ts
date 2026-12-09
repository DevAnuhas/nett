'use client';
import { useCallback, useEffect, useState } from 'react';
import { flushSync } from 'react-dom';
import { personIsBusy } from './interruption';

type Phase = 'waiting' | 'open' | 'done';

/**
 * For a notice that opens on its own (the AI notice): it opens when the person arrives on a page
 * (`arrival`, e.g. its path), and only if they are not in the middle of something (an open picker,
 * sheet or menu, or typing). If they are, it waits for their next page, never popping up over what
 * they are doing: a modal takes focus, which closes an open picker and loses their place. Once
 * opened it never opens again. Returns whether it is open, and what closes it.
 */
export function useOpenOnArrival(arrival: string | null): [open: boolean, close: () => void] {
  const [phase, setPhase] = useState<Phase>('waiting');
  // One look per page (`arrival` is what changes it), once the page has painted: what the person
  // has open is on the screen by then.
  useEffect(() => {
    const frame =
      phase === 'waiting'
        ? requestAnimationFrame(() => {
            if (personIsBusy(document)) return;
            // The look, the render, the sheet's portal and its focus in one task: no click can land
            // between them and open a picker that the notice would then cover.
            // oxlint-disable-next-line node/no-sync -- React's flushSync renders now; it is not blocking IO
            flushSync(() => {
              setPhase('open');
            });
          })
        : null;
    return () => {
      if (frame !== null) cancelAnimationFrame(frame);
    };
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- arrival is the trigger: a new page gets a new look
  }, [arrival, phase]);
  const close = useCallback(() => {
    setPhase('done');
  }, []);
  return [phase === 'open', close];
}
