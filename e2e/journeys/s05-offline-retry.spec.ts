/**
 * S05: the offline page works offline, and "Try again" retries the address the person asked for
 * (D-063). The worker saved the page with every script, stylesheet and font it loads, so offline it
 * renders styled and its button runs. A tap while still offline stays on the page and says so; once
 * back online it loads the original address, query and all.
 *
 * The address is a signed-in page, so back online the proxy sends this signed-out browser to
 * sign-in with that address as `next`: proof the retry asked the server for exactly that URL.
 */
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { controlledByWorker } from '../support/worker.ts';

const ASKED_FOR = '/timeline?month=2026-11&view=all';

/** Styles the app's stylesheet gives the page, and whether its own font loaded (not a fallback). */
async function renderedStyle(page: Page) {
  const link = await page.getByRole('link', { name: 'Try again' }).evaluate((el) => {
    const style = getComputedStyle(el);
    return { display: style.display, height: style.height };
  });
  const heading = await page
    .getByRole('heading', { name: 'You are offline' })
    .evaluate((el) => getComputedStyle(el).fontWeight);
  const fontLoaded = await page.evaluate(async () => {
    await document.fonts.ready;
    return [...document.fonts].some((face) => face.family.includes('Inter') && face.status === 'loaded');
  });
  return { link, heading, fontLoaded };
}

/** The page's own uncaught errors, collected from now on. */
function pageErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  return errors;
}

test('S05 Try again on the offline page: styled, working, and back to the address asked for', async ({
  page,
  context,
  baseURL,
}) => {
  const askedFor = new URL(ASKED_FOR, baseURL).href;
  await page.goto('/sign-in');
  await controlledByWorker(page);
  const errors = pageErrors(page);

  await context.setOffline(true);
  const offline = await page.goto(ASKED_FOR);
  await expect(page.getByRole('heading', { name: 'You are offline' })).toBeVisible();
  await page.locator('html[data-hydrated="true"]').waitFor();
  const tryAgain = page.getByRole('link', { name: 'Try again' });
  await expect(tryAgain).toBeEnabled();
  expect({
    fromServiceWorker: offline?.fromServiceWorker(),
    url: page.url(),
    href: await tryAgain.getAttribute('href'),
    style: await renderedStyle(page),
  }).toStrictEqual({
    fromServiceWorker: true,
    url: askedFor,
    href: '',
    // Styled, the link is a 44 px flex item (its inline-flex blockified in a flex row). Unstyled it
    // would be inline and as tall as its text, and the h1 bold (700).
    style: { link: { display: 'flex', height: '44px' }, heading: '600', fontLoaded: true },
  });

  await tryAgain.click();
  await expect(page.getByRole('status')).toHaveText('Still offline.');
  await tryAgain.click();
  await expect(page.getByRole('status')).toHaveText('Still offline.');
  await expect(page.getByRole('heading', { name: 'You are offline' })).toBeVisible();
  expect({ url: page.url(), errors }).toStrictEqual({ url: askedFor, errors: [] });

  await context.setOffline(false);
  const retried = page.waitForRequest(
    (request) => request.isNavigationRequest() && request.url() === askedFor,
  );
  await tryAgain.click();
  const request = await retried;
  await page.waitForURL((url) => url.pathname === '/sign-in');
  await expect(page.getByRole('heading', { name: 'You are offline' })).toBeHidden();
  const response = await request.response();
  expect({
    status: response?.status(),
    fromServiceWorker: response?.fromServiceWorker(),
    next: new URL(page.url()).searchParams.get('next'),
    errors,
  }).toStrictEqual({ status: 307, fromServiceWorker: false, next: ASKED_FOR, errors: [] });
});

test.describe('without JavaScript', () => {
  test.use({ javaScriptEnabled: false });

  test('S05 Try again works without JavaScript: the link reloads the address asked for', async ({
    page,
    context,
    baseURL,
  }) => {
    const askedFor = new URL(ASKED_FOR, baseURL).href;
    await page.goto('/sign-in');
    // The page's own scripts are off, so the test registers the worker the way the registrar would.
    await page.evaluate(async () => {
      await navigator.serviceWorker.register('/sw.js', { scope: '/', updateViaCache: 'none' });
      await navigator.serviceWorker.ready;
    });
    await page.waitForFunction(() => navigator.serviceWorker.controller !== null);

    await context.setOffline(true);
    await page.goto(ASKED_FOR);
    const tryAgain = page.getByRole('link', { name: 'Try again' });
    await expect(tryAgain).toBeVisible();
    const reloaded = page.waitForRequest((r) => r.isNavigationRequest() && r.url() === askedFor);
    await tryAgain.click();
    const offlineRetry = await (await reloaded).response();
    await expect(page.getByRole('heading', { name: 'You are offline' })).toBeVisible();

    await context.setOffline(false);
    const retried = page.waitForRequest((r) => r.isNavigationRequest() && r.url() === askedFor);
    await tryAgain.click();
    const onlineRetry = await (await retried).response();
    await page.waitForURL((url) => url.pathname === '/sign-in');
    expect({
      offline: offlineRetry?.fromServiceWorker(),
      online: { status: onlineRetry?.status(), fromServiceWorker: onlineRetry?.fromServiceWorker() },
      next: new URL(page.url()).searchParams.get('next'),
    }).toStrictEqual({
      offline: true,
      online: { status: 307, fromServiceWorker: false },
      next: ASKED_FOR,
    });
  });
});
