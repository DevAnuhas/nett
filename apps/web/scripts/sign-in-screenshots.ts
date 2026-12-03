/**
 * Email-code sign-in screenshots on fixtures (no Supabase, no session), at 390x844, light and dark:
 *
 *   cd apps/web && NETT_UI_FIXTURES=1 bunx next dev -p 3218
 *   bun apps/web/scripts/sign-in-screenshots.ts http://localhost:3218
 *
 * Writes docs/screenshots/sign-in-code/<screen>-390-<theme>.png. Fixture mode answers
 * limit@example.com with the hourly limit, wait@example.com with the per-address one, and signs in
 * with the synthetic code 000000 (lib/auth/send-code.ts, verify-code.ts). The passkey card needs a
 * device that can hold a passkey: a Chromium virtual authenticator stands in for Face ID.
 */
import { chromium } from '@playwright/test';
import type { Page } from '@playwright/test';

/** Relative to the repository root: run from there, like scripts/screenshots.ts. */
const OUT = 'docs/screenshots/sign-in-code';
const THEMES = ['light', 'dark'] as const;

async function open(page: Page, base: string): Promise<void> {
  await page.goto(`${base}/sign-in`);
  await page.locator('html[data-hydrated="true"]').waitFor({ timeout: 60_000 });
}

async function askFor(page: Page, email: string): Promise<void> {
  await page.getByRole('textbox', { name: 'Email' }).fill(email);
  await page.getByRole('button', { name: 'Email me a code' }).click();
}

const SCREENS: { name: string; prepare: (page: Page, base: string) => Promise<void> }[] = [
  { name: 'email-step', prepare: open },
  {
    name: 'code-step',
    prepare: async (page, base) => {
      await open(page, base);
      await askFor(page, 'you@example.com');
      await page.getByRole('textbox', { name: 'Code' }).waitFor();
    },
  },
  {
    name: 'code-wrong',
    prepare: async (page, base) => {
      await open(page, base);
      await askFor(page, 'you@example.com');
      await page.getByRole('textbox', { name: 'Code' }).fill('123 456');
      await page.getByRole('alert').filter({ hasText: 'not right' }).waitFor();
    },
  },
  {
    name: 'limit-hourly',
    prepare: async (page, base) => {
      await open(page, base);
      await askFor(page, 'limit@example.com');
      await page.getByRole('alert').filter({ hasText: 'an hour' }).waitFor();
    },
  },
  {
    name: 'limit-address',
    prepare: async (page, base) => {
      await open(page, base);
      await askFor(page, 'wait@example.com');
      await page.getByRole('alert').filter({ hasText: 'moment ago' }).waitFor();
    },
  },
  {
    name: 'passkey-prompt',
    prepare: async (page, base) => {
      const cdp = await page.context().newCDPSession(page);
      await cdp.send('WebAuthn.enable');
      await cdp.send('WebAuthn.addVirtualAuthenticator', {
        options: {
          protocol: 'ctap2',
          transport: 'internal',
          hasUserVerification: true,
          isUserVerified: true,
        },
      });
      await open(page, base);
      await page.getByRole('button', { name: 'I have a code' }).click();
      await page.getByRole('textbox', { name: 'Email' }).fill('you@example.com');
      await page.getByRole('textbox', { name: 'Code' }).fill('000000');
      await page
        .getByRole('region', { name: 'Sign in faster next time: add a passkey' })
        .waitFor({ timeout: 60_000 });
    },
  },
];

async function main(base: string, only: readonly string[]): Promise<void> {
  const browser = await chromium.launch();
  for (const screen of SCREENS.filter((s) => only.length === 0 || only.includes(s.name))) {
    for (const theme of THEMES) {
      // oxlint-disable-next-line no-await-in-loop -- one browser context at a time keeps captures stable
      const context = await browser.newContext({ viewport: { width: 390, height: 844 }, colorScheme: theme });
      // oxlint-disable-next-line no-await-in-loop -- see above
      const page = await context.newPage();
      // oxlint-disable-next-line no-await-in-loop -- see above
      await screen.prepare(page, base);
      // oxlint-disable-next-line no-await-in-loop -- see above
      await page.waitForTimeout(400);
      // oxlint-disable-next-line no-await-in-loop -- see above
      await page.screenshot({ path: `${OUT}/${screen.name}-390-${theme}.png` });
      // oxlint-disable-next-line no-await-in-loop -- see above
      await context.close();
    }
  }
  await browser.close();
}

if (import.meta.main) {
  const [base = 'http://localhost:3218', only = ''] = process.argv.slice(2);
  // oxlint-disable-next-line node/no-top-level-await -- a CLI entrypoint, never loaded with require()
  await main(base, only === '' ? [] : only.split(','));
}
