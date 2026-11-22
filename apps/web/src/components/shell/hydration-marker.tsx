'use client';
import { useEffect } from 'react';

/**
 * Sets <html data-hydrated="true"> once React has hydrated the page: the one signal that taps
 * and inputs now work (the e2e harness waits for it after every navigation). Root layout only.
 */
export function HydrationMarker(): null {
  useEffect(() => {
    document.documentElement.dataset.hydrated = 'true';
  }, []);
  return null;
}
