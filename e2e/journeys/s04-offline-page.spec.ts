/**
 * S04: offline, a page load gets the saved offline page from the service worker, at the page's own
 * address; back online, the next page load comes from the network again, not from the worker. The
 * worker decides "offline" from its own navigator.onLine (D-062), so this checks in a real browser
 * engine that the worker sees the device's state both ways, which apps/web/src/sw.test.ts stubs.
 */
import { expect, test } from '@playwright/test';
import { controlledByWorker } from '../support/worker.ts';

test('S04 a page load while offline shows the saved offline page', async ({ page, context }) => {
  await page.goto('/sign-in');
  await controlledByWorker(page);

  await context.setOffline(true);
  const offline = await page.goto('/timeline');
  await expect(page.getByRole('heading', { name: 'You are offline' })).toBeVisible();

  await context.setOffline(false);
  const online = await page.goto('/sign-in');
  await expect(page.getByRole('heading', { name: 'You are offline' })).toBeHidden();
  expect({
    offline: {
      fromServiceWorker: offline?.fromServiceWorker(),
      path: new URL(offline?.url() ?? '').pathname,
    },
    online: { status: online?.status(), fromServiceWorker: online?.fromServiceWorker() },
  }).toStrictEqual({
    offline: { fromServiceWorker: true, path: '/timeline' },
    online: { status: 200, fromServiceWorker: false },
  });
});
