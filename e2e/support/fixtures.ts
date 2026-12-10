/** Per-test users and browsers: each journey gets fresh ones and is rid of them afterwards (never shared state). */
import { test as base } from '@playwright/test';
import type { BrowserContext, Page } from '@playwright/test';
import { userTracker } from './admin.ts';
import type { E2eUser } from './admin.ts';

async function declineAiNotice(page: Page): Promise<void> {
  const notice = page.getByRole('dialog', { name: 'How Nett uses AI', exact: true });
  await page.addLocatorHandler(notice, async () => {
    // DIAGNOSTIC, temporary (J16 mobile race): the handler's run in the page's own log, where there is one.
    await page.evaluate("window.j16 && window.j16.mark('handler start')").catch(() => null);
    await notice.getByRole('button', { name: 'Not now', exact: true }).click();
    await page.evaluate("window.j16 && window.j16.mark('handler clicked')").catch(() => null);
  });
}

interface JourneyFixtures {
  makeUser: (label: string) => Promise<E2eUser>;
  /**
   * Another browser for this test: a fresh context (its own cookies and storage) on the project's
   * settings. Each one is closed when the test ends, passed or failed (D-116). The only way a
   * journey opens a context: one left open stays in the worker's browser for every later test.
   */
  otherBrowser: () => Promise<BrowserContext>;
}

export const test = base.extend<JourneyFixtures>({
  // These journeys exercise the non-AI flows. Decline through the real UI whenever the
  // consent notice appears, including on new tabs and independent sign-ins. The notice opens only
  // on arrival at a page where nothing is open (useOpenOnArrival), so it never closes a picker or
  // sheet mid-step: a journey that finds its picker closed under the notice has found that defect
  // again, and must fail rather than reopen it.
  context: async ({ context }, use) => {
    context.on('page', declineAiNotice);
    await use(context);
    context.off('page', declineAiNotice);
  },
  makeUser: async ({}, use) => {
    const users = userTracker();
    await use(users.make);
    await users.deleteAll();
  },
  otherBrowser: async ({ browser }, use) => {
    const opened: BrowserContext[] = [];
    await use(async () => {
      const context = await browser.newContext();
      context.on('page', declineAiNotice);
      opened.push(context);
      return context;
    });
    await Promise.all(opened.map(async (context) => context.close()));
  },
});

export { expect } from '@playwright/test';
