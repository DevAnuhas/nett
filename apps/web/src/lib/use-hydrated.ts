'use client';
import { useSyncExternalStore } from 'react';

function unsubscribe(): void {
  // Nothing to undo: once true, the value never changes.
}

function subscribe(): () => void {
  return unsubscribe;
}

const onClient = (): boolean => true;
const onServer = (): boolean => false;

/**
 * False in the server render and the hydration pass, true once React owns the page. A control
 * whose click or input would be silently lost before then renders disabled (and aria-busy) until
 * this is true. Components that mount later (client navigation) get true at once: no flicker.
 */
export function useHydrated(): boolean {
  return useSyncExternalStore(subscribe, onClient, onServer);
}
