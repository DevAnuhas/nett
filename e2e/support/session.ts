import type { Page } from '@playwright/test';
import { expect } from '@playwright/test';
import { magicLinkTokenHash } from './admin.ts';
import type { E2eUser } from './admin.ts';

/** nett's own email-link page for a token hash (/auth/confirm): what a custom-SMTP email links to. */
export function confirmPath(tokenHash: string, next = '/'): string {
  return `/auth/confirm?token_hash=${encodeURIComponent(tokenHash)}&type=magiclink&next=${encodeURIComponent(next)}`;
}

/**
 * Signs in through the production path: the magic-link confirmation page with a token hash. The
 * page names the account; one tap on "Continue as …" verifies the token (D-046 as amended).
 */
export async function signIn(page: Page, user: E2eUser, next = '/'): Promise<void> {
  await page.goto(confirmPath(await magicLinkTokenHash(user), next));
  const go = page.getByRole('button', { name: /^Continue as /u });
  await expect(go).toBeVisible();
  await go.click();
  await page.waitForURL((url) => !url.pathname.startsWith('/auth') && !url.pathname.startsWith('/sign-in'));
}
