'use client';
import { useSyncExternalStore } from 'react';

function unsubscribe(): void {
  // Nothing to undo: nothing was subscribed to.
}

/**
 * useSyncExternalStore's subscribe for a value with nothing to listen to: one that differs only
 * between the server (and hydration) and the client, or changes only through its own hook.
 */
export function subscribeNever(): () => void {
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
  // Once true, the value never changes.
  return useSyncExternalStore(subscribeNever, onClient, onServer);
}
