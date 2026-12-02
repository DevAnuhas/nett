'use client';
import { useCallback, useSyncExternalStore } from 'react';

/** Live match of a CSS media query. False on the server and before hydration. */
export function useMediaQuery(query: string): boolean {
  const subscribe = useCallback(
    (onChange: () => void) => {
      const list = globalThis.matchMedia(query);
      list.addEventListener('change', onChange);
      return () => {
        list.removeEventListener('change', onChange);
      };
    },
    [query],
  );
  const getSnapshot = useCallback(() => globalThis.matchMedia(query).matches, [query]);
  return useSyncExternalStore(subscribe, getSnapshot, serverSnapshot);
}

function serverSnapshot(): boolean {
  return false;
}

/** The breakpoint where sheets become side panels (tokens.css --breakpoint-md). */
export const DESKTOP_SHEET_QUERY = '(min-width: 48rem)';
