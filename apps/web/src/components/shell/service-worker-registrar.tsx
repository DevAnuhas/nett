'use client';
import { useEffect } from 'react';
import { isProduction, workerVersion } from '@/env';
import { workerScriptUrl } from '@/lib/service-worker/version';

/** The parts of a registration the registrar uses. */
export interface WorkerRegistrationLike {
  active: unknown;
  update: () => Promise<unknown>;
}

/** The part of navigator.serviceWorker the registrar uses (tests pass their own). */
export interface WorkerContainerLike {
  register: (url: string, options: RegistrationOptions) => Promise<WorkerRegistrationLike>;
}

/**
 * Registers this build's worker, /sw.js?v=<build> (D-063), and, on a device that already runs a
 * worker, asks for its update at once (D-062).
 *
 * A new build is a new worker URL, so registering it installs the new worker even though sw.js
 * itself is the same file: that worker saves the new build's offline page and deletes the old
 * caches. The update request covers a changed sw.js under an unchanged URL. The browser's own check
 * after a page load is not enough: Chromium holds it back while the page keeps making requests
 * (prefetches, soft navigations), so an app in use kept a replaced worker for 20 s and more, and that
 * worker answered every full page load meanwhile. Asked here, the new worker took over within a
 * second. Failures are harmless (the app works without a worker), so they are ignored.
 */
export async function registerWorker(container: WorkerContainerLike, scriptUrl: string): Promise<void> {
  try {
    const registration = await container.register(scriptUrl, { scope: '/', updateViaCache: 'none' });
    // A first registration is installing the worker already: asking again would fetch it twice.
    if (registration.active !== null) await registration.update();
  } catch {
    // No worker, or no update now (offline): the browser checks again on a later page load. Without
    // a worker there is no offline page and no push on this device; everything else still works.
  }
}

/** Registers the worker in production builds only: in development a caching worker would serve stale bundles. */
export function ServiceWorkerRegistrar() {
  useEffect(() => {
    if (!isProduction() || !('serviceWorker' in navigator)) return;
    // oxlint-disable-next-line no-void -- fire-and-forget; registerWorker catches every failure itself
    void registerWorker(navigator.serviceWorker, workerScriptUrl(workerVersion()));
  }, []);
  return null;
}
