'use client';
import { useEffect } from 'react';
import { isProduction } from '@/env';

/**
 * Registers /sw.js in production builds only: in development a caching worker would serve stale
 * bundles. Registration failure is harmless (the app works without it), so it is ignored.
 */
async function registerWorker(): Promise<void> {
  try {
    await navigator.serviceWorker.register('/sw.js', { scope: '/', updateViaCache: 'none' });
  } catch {
    // No worker: no offline page and no push on this device. Everything else still works.
  }
}

export function ServiceWorkerRegistrar() {
  useEffect(() => {
    if (!isProduction() || !('serviceWorker' in navigator)) return;
    // oxlint-disable-next-line no-void -- fire-and-forget; registerWorker catches every failure itself
    void registerWorker();
  }, []);
  return null;
}
