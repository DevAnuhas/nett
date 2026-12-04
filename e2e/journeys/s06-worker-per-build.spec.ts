/**
 * S06: each build brings its own worker (D-063). A deploy changes the worker's URL
 * (/sw.js?v=<build>), which makes the browser install the new worker even though sw.js is the same
 * file. The new worker saves the build's offline page and its files, takes over, and deletes every
 * other cache: earlier builds', and the first worker's ("nett-sw-1-static", registered at the plain
 * /sw.js) on a device upgrading from it.
 *
 * Two real builds are not needed to show it: the build only chooses the URL, so the test registers
 * the URLs a device would see across deploys, starting from the first worker's plain /sw.js.
 */
import { expect, test } from '@playwright/test';
import { cacheNames, controllerUrl, controlledByWorker } from '../support/worker.ts';

test('S06 a new build installs its own worker, saves its offline page and deletes the old caches', async ({
  page,
  context,
  baseURL,
}, testInfo) => {
  await page.goto('/sign-in');
  await controlledByWorker(page);
  // A device that ran the first worker: registered at the plain /sw.js, with its cache left behind.
  // register() settles when the install starts, so the cache is seeded once that worker has taken
  // over (and cleaned up after itself); only the next build's worker can delete it then.
  await page.evaluate(async () => {
    await navigator.serviceWorker.register('/sw.js', { scope: '/', updateViaCache: 'none' });
  });
  await page.waitForFunction(() => navigator.serviceWorker.controller?.scriptURL.endsWith('/sw.js') === true);
  await page.evaluate(async () => {
    const old = await caches.open('nett-sw-1-static');
    const oldPage = new Response('<h1>an old offline page</h1>', {
      headers: { 'content-type': 'text/html' },
    });
    await old.put('/offline', oldPage);
  });
  expect(await cacheNames(page)).toContain('nett-sw-1-static');

  // The next deploy: the page registers that build's worker URL.
  const build = `e2e-${testInfo.project.name}-${testInfo.workerIndex}-${Date.now()}`;
  const workerUrl = new URL(`/sw.js?v=${build}`, baseURL).href;
  await page.evaluate(async (url) => {
    await navigator.serviceWorker.register(url, { scope: '/', updateViaCache: 'none' });
  }, workerUrl);
  await page.waitForFunction((url) => navigator.serviceWorker.controller?.scriptURL === url, workerUrl);
  await expect.poll(async () => cacheNames(page)).toStrictEqual([`nett-${build}`]);

  const saved = await page.evaluate(async (name) => {
    const cache = await caches.open(name);
    return (await cache.keys()).map((request) => new URL(request.url).pathname);
  }, `nett-${build}`);
  expect({
    controller: await controllerUrl(page),
    offlinePage: saved.includes('/offline'),
    stylesheets: saved.some((path) => path.startsWith('/_next/static/') && path.endsWith('.css')),
    scripts: saved.some((path) => path.startsWith('/_next/static/') && path.endsWith('.js')),
    fonts: saved.some((path) => path.startsWith('/_next/static/media/') && path.endsWith('.woff2')),
    onlyBuildFiles: saved.every(
      (path) => path === '/offline' || path.startsWith('/_next/static/') || path.startsWith('/icons/'),
    ),
  }).toStrictEqual({
    controller: workerUrl,
    offlinePage: true,
    stylesheets: true,
    scripts: true,
    fonts: true,
    onlyBuildFiles: true,
  });

  // The new build's page, not the old one, answers offline.
  await context.setOffline(true);
  await page.goto('/questions?tab=open');
  await expect(page.getByRole('heading', { name: 'You are offline' })).toBeVisible();
  await expect(page.getByText('an old offline page')).toBeHidden();
  await page.locator('html[data-hydrated="true"]').waitFor();
  await context.setOffline(false);
});
