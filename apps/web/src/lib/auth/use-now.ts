'use client';
import { useEffect, useState } from 'react';

/** How often countdowns re-read the clock: twice a second, so no whole second is ever skipped. */
const TICK_MS = 500;

function readClock(): number {
  return Date.now();
}

/**
 * The current time (ms) while the component is mounted, for countdowns ("ask for another in 42
 * seconds"). Never more than half a second stale. Only rendered once the person has acted (a
 * limit or a sent code), so the server render never shows it.
 */
export function useNow(): number {
  const [now, setNow] = useState(readClock);
  useEffect(() => {
    const timer = setInterval(() => {
      setNow(readClock());
    }, TICK_MS);
    return () => {
      clearInterval(timer);
    };
  }, []);
  return now;
}
