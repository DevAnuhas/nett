/**
 * S04: offline, a page load gets the saved offline page from the service worker, at the page's own
 * address, styled by the app's CSS and hydrated, because install saved the build assets the page
 * names with it (D-112). Back online, its Try again button reloads from the network, and so does the
 * next page load: not from the worker. The worker decides "offline" from its own navigator.onLine
 * (D-062), so this checks in a real browser engine that the worker sees the device's state both
 * ways, which apps/web/src/sw.test.ts stubs.
 */
import { expect, test } from '@playwright/test';

test('S04 a page load while offline shows the saved offline page, styled and working', async ({
  page,
  context,
}) => {
  await page.goto('/sign-in');
  // Production builds register the worker once the page hydrates; registering here as well makes the
  // check the same against a development build, which never registers it.
  await page.evaluate(async () => {
    await navigator.serviceWorker.register('/sw.js', { scope: '/', updateViaCache: 'none' });
    await navigator.serviceWorker.ready;
  });
  await page.waitForFunction(() => navigator.serviceWorker.controller !== null);

  await context.setOffline(true);
  const offline = await page.goto('/timeline');
  const heading = page.getByRole('heading', { name: 'You are offline' });
  await expect(heading).toBeVisible();
  // The app's stylesheet came from the worker's cache: Tailwind's font-semibold, where a browser's
  // own h1 is bold (700).
  await expect(heading).toHaveCSS('font-weight', '600');
  // Its client chunks did too. The root layout's hydration marker alone does not prove the page's
  // own chunk loaded: Try again below does (it stays dead without it).
  await page.locator('html[data-hydrated="true"]').waitFor();

  await context.setOffline(false);
  // Signed out, the reload of /timeline from the network lands on sign-in.
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(page).toHaveURL((url) => url.pathname === '/sign-in');
  await expect(heading).toBeHidden();

  const online = await page.goto('/sign-in');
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
