/**
 * S03: online, the service worker answers no request: pages and build assets load straight from the
 * network and the browser's HTTP cache. A response relayed through the worker dies when the browser
 * stops the worker mid-relay: a page that never finishes loading (D-062), or a build chunk that
 * never arrives, so the page never hydrates (D-112). The worker's other jobs (the offline snapshot,
 * push) are covered by apps/web/src/sw.test.ts and S04.
 */
import { expect, test } from '@playwright/test';

test('S03 a page load and its build assets are not answered by the service worker', async ({ page }) => {
  await page.goto('/sign-in');
  // Production builds register the worker once the page hydrates; registering here as well makes the
  // check the same against a development build, which never registers it.
  await page.evaluate(async () => {
    await navigator.serviceWorker.register('/sw.js', { scope: '/', updateViaCache: 'none' });
    await navigator.serviceWorker.ready;
  });
  await page.waitForFunction(() => navigator.serviceWorker.controller !== null);

  const assets: { path: string; fromServiceWorker: boolean }[] = [];
  page.on('response', (response) => {
    const { pathname } = new URL(response.url());
    if (pathname.startsWith('/_next/static/')) {
      assets.push({ path: pathname, fromServiceWorker: response.fromServiceWorker() });
    }
  });
  const res = await page.goto('/sign-in');
  expect({ status: res?.status(), fromServiceWorker: res?.fromServiceWorker() }).toStrictEqual({
    status: 200,
    fromServiceWorker: false,
  });
  // A load with no build asset seen would prove nothing.
  expect(assets.length).toBeGreaterThan(0);
  expect(assets.filter((asset) => asset.fromServiceWorker)).toStrictEqual([]);
});
