/** Per-test users and browsers: each journey gets fresh ones and is rid of them afterwards (never shared state). */
import { test as base } from '@playwright/test';
import type { BrowserContext } from '@playwright/test';
import { createUser, deleteUser } from './admin.ts';
import type { E2eUser } from './admin.ts';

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
  makeUser: async ({}, use) => {
    const created: E2eUser[] = [];
    await use(async (label) => {
      const user = await createUser(label);
      created.push(user);
      return user;
    });
    await Promise.all(created.map(async (u) => deleteUser(u)));
  },
  otherBrowser: async ({ browser }, use) => {
    const opened: BrowserContext[] = [];
    await use(async () => {
      const context = await browser.newContext();
      opened.push(context);
      return context;
    });
    await Promise.all(opened.map(async (context) => context.close()));
  },
});

export { expect } from '@playwright/test';
