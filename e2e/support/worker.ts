/**
 * The service worker in the journeys (D-062, D-063). Only the S0x worker checks use it; the
 * journeys themselves run with whatever worker the app registers.
 */
import type { Page } from '@playwright/test';

/**
 * Waits until the page is controlled by the app's service worker, with its offline page saved (a
 * worker activates only once its install, which saves that page, succeeded).
 *
 * A production build registers the worker itself as the page hydrates (/sw.js?v=<build>); the
 * registrar calls register() before the page is marked hydrated. A development build never
 * registers one, so there the helper registers the plain /sw.js instead, which works the same.
 */
export async function controlledByWorker(page: Page): Promise<void> {
  await page.locator('html[data-hydrated="true"]').waitFor();
  await page.evaluate(async () => {
    if ((await navigator.serviceWorker.getRegistration('/')) === undefined) {
      await navigator.serviceWorker.register('/sw.js', { scope: '/', updateViaCache: 'none' });
    }
    await navigator.serviceWorker.ready;
  });
  await page.waitForFunction(() => navigator.serviceWorker.controller !== null);
}

/** The script URL of the worker controlling the page. */
export async function controllerUrl(page: Page): Promise<string> {
  return page.evaluate(() => navigator.serviceWorker.controller?.scriptURL ?? '');
}

/** The names of this origin's caches. */
export async function cacheNames(page: Page): Promise<string[]> {
  return page.evaluate(async () => caches.keys());
}
