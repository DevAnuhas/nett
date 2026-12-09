'use client';
import { useCallback, useEffect, useState } from 'react';
import { personIsBusy } from './interruption';

type Phase = { kind: 'waiting' } | { kind: 'open'; page: string | null } | { kind: 'done' };

const WAITING: Phase = { kind: 'waiting' };
const DONE: Phase = { kind: 'done' };

/**
 * For a notice that opens on its own (the AI notice): it opens when the person arrives on a page
 * (`arrival`, e.g. its path), and only if they are not in the middle of something (an open picker,
 * sheet or menu, or typing). If they are, it waits for their next page, never popping up over what
 * they are doing: a modal takes focus, which closes an open picker and loses their place. Once
 * opened it never opens again. Returns whether it is open, and what closes it.
 */
export function useOpenOnArrival(arrival: string | null): [open: boolean, close: () => void] {
  const [phase, setPhase] = useState<Phase>(WAITING);
  useEffect(() => {
    // One look per page, once it has painted: what the person has open is on the screen by then.
    const frame =
      phase.kind === 'waiting'
        ? requestAnimationFrame(() => {
            if (!personIsBusy(document)) setPhase({ kind: 'open', page: arrival });
          })
        : null;
    return () => {
      if (frame !== null) cancelAnimationFrame(frame);
    };
  }, [arrival, phase]);
  const close = useCallback(() => {
    setPhase(DONE);
  }, []);
  return [phase.kind === 'open', close];
}
