'use client';
/**
 * For tests: another action on the page (Start over's confirm, any ActionButton), an async transition
 * that reads "Busy" while it runs and "Done" after. React keeps every async transition pending until
 * all of them have finished, so a component's background work must never be one: it would keep this
 * busy too.
 */
import { useCallback, useState, useTransition } from 'react';

export function OtherAction() {
  const [done, setDone] = useState(false);
  const [pending, startTransition] = useTransition();
  const run = useCallback(() => {
    startTransition(async () => {
      await Promise.resolve();
      setDone(true);
    });
  }, []);
  let label = done ? 'Done' : 'Run';
  if (pending) label = 'Busy';
  return (
    <button type="button" onClick={run}>
      {label}
    </button>
  );
}
