/**
 * J11: sign in with the 6-digit code from the sign-in email, as the installed app does (no hop
 * through Safari). No email is sent: the built-in mailer only delivers to the project's members and
 * every send spends the owner's hourly allowance, so the code comes from the Admin API (the same
 * email_otp the email would show) and "I have a code" takes it, as for a code asked for on another
 * device.
 */
import type { Page } from '@playwright/test';
import { emailCode } from '../support/admin.ts';
import type { E2eUser } from '../support/admin.ts';
import { gotoApp } from '../support/app.ts';
import { expect, test } from '../support/fixtures.ts';

async function openCodeStep(page: Page, user: E2eUser): Promise<void> {
  await gotoApp(page, '/sign-in');
  await page.getByRole('button', { name: 'I have a code' }).click();
  await page.getByRole('textbox', { name: 'Email' }).fill(user.email);
}

async function expectSignedIn(page: Page): Promise<void> {
  await page.waitForURL((url) => url.pathname === '/');
  await expect(page.getByRole('link', { name: 'Home' }).first()).toBeVisible();
}

/** Every digit changed: a code that cannot be the right one. */
function wrongCode(code: string): string {
  return code.replaceAll(/\d/gu, (d) => String((Number(d) + 1) % 10));
}

test('J11 a typed code submits itself at six digits and lands on Home', async ({ page, makeUser }) => {
  const user = await makeUser('j11-type');
  const code = await emailCode(user);
  await openCodeStep(page, user);
  // Typed key by key, no button press: the sixth digit submits.
  await page.getByRole('textbox', { name: 'Code' }).pressSequentially(code);
  await expectSignedIn(page);
});

test('J11 a wrong code says so in plain words; the right one pasted as "123 456" signs in', async ({
  page,
  makeUser,
}) => {
  const user = await makeUser('j11-paste');
  const code = await emailCode(user);
  await openCodeStep(page, user);
  const field = page.getByRole('textbox', { name: 'Code' });
  await field.fill(wrongCode(code));
  // (Next's route announcer is an alert too: pick the one with words.)
  await expect(page.getByRole('alert').filter({ hasText: 'That code did not work' })).toBeVisible();
  await expect(page).toHaveURL(/\/sign-in/u);
  // What a paste from the email looks like: the space is dropped, the code submits itself.
  await field.fill(`${code.slice(0, 3)} ${code.slice(3)}`);
  await expectSignedIn(page);
});
