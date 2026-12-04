/**
 * S03: pages load straight from the network, never relayed by the service worker. A page streams in
 * for seconds while its data loads; relayed through the worker, it dies when the browser stops the
 * worker, and the page never finishes loading (D-062). The worker's other jobs (the offline page,
 * cached build assets, push) are covered by apps/web/src/sw.test.ts.
 */
import { expect, test } from '@playwright/test';
import { controlledByWorker } from '../support/worker.ts';

test('S03 a page load is not answered by the service worker', async ({ page }) => {
  await page.goto('/sign-in');
  await controlledByWorker(page);
  const res = await page.goto('/sign-in');
  expect({ status: res?.status(), fromServiceWorker: res?.fromServiceWorker() }).toStrictEqual({
    status: 200,
    fromServiceWorker: false,
  });
});
