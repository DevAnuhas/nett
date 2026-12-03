import type { Page } from '@playwright/test';
import { expect } from '@playwright/test';
import { emailActionLink } from './admin.ts';
import type { E2eUser } from './admin.ts';
import { e2eEnv } from './env.ts';

/**
 * Signs in the way a real sign-in email does (D-046 as amended): the Admin API mints the email's
 * own link (Supabase's /verify, no email sent), the browser opens it, /verify hands the session to
 * /auth/continue, and one tap on "Continue as …" swaps it for a fresh one.
 */
export async function signIn(page: Page, user: E2eUser, next = '/'): Promise<void> {
  await page.goto(
    await emailActionLink(user, `${e2eEnv.baseUrl}/auth/continue?next=${encodeURIComponent(next)}`),
  );
  const go = page.getByRole('button', { name: `Continue as ${user.email}`, exact: true });
  await expect(go).toBeVisible();
  await go.click();
  await page.waitForURL((url) => !url.pathname.startsWith('/auth') && !url.pathname.startsWith('/sign-in'));
}
