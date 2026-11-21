import type { Page } from '@playwright/test';
import { magicLinkTokenHash } from './admin.ts';
import type { E2eUser } from './admin.ts';

/** Signs in through the production path: the magic-link confirmation route with a token hash. */
export async function signIn(page: Page, user: E2eUser, next = '/'): Promise<void> {
  const tokenHash = await magicLinkTokenHash(user);
  await page.goto(
    `/auth/confirm?token_hash=${encodeURIComponent(tokenHash)}&type=magiclink&next=${encodeURIComponent(next)}`,
  );
  await page.waitForURL((url) => !url.pathname.startsWith('/auth') && !url.pathname.startsWith('/sign-in'));
}
