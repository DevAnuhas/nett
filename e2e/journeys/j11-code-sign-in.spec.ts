/**
 * J11: email sign-in matches what the live email actually carries (D-046).
 *
 * Codes are off until custom SMTP and the code templates are configured and verified: the built-in
 * mailer on the free tier cannot have its templates changed, so the email carries only a link, and
 * the screen must never ask for a code. The first test checks the screen against the environment's
 * mode (E2E_EMAIL_CODES, "on" only where codes are live). The code-flow tests run only where codes
 * are on; that is an environment gate, not a skip to get green, and code delivery is not verified
 * until they run.
 *
 * No email is sent: the built-in mailer only delivers to the project's members and every send
 * spends the owner's hourly allowance, so a code comes from the Admin API (the same email_otp the
 * email would show) and "I have a code" takes it, as for a code asked for on another device.
 */
import type { Page } from '@playwright/test';
import { emailCode } from '../support/admin.ts';
import type { E2eUser } from '../support/admin.ts';
import { gotoApp } from '../support/app.ts';
import { e2eEnv } from '../support/env.ts';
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

test('J11 sign-in offers exactly what the live email carries', async ({ page }) => {
  await gotoApp(page, '/sign-in');
  await expect(page.getByRole('button', { name: 'Sign in with a passkey' })).toBeVisible();
  // Nothing was pressed: the background passkey autofill must never show a failure on arrival. It
  // fails only after its round trip to Supabase, so look once the network has settled.
  await page.waitForLoadState('networkidle');
  await expect(page.getByRole('alert').filter({ hasText: /passkey/iu })).toHaveCount(0);
  if (e2eEnv.emailCodes) {
    await expect(page.getByRole('button', { name: 'Email me a code' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'I have a code' })).toBeVisible();
    return;
  }
  // Codes off: a link is sent, and nothing anywhere asks for a code.
  await expect(page.getByRole('button', { name: 'Email me a sign-in link' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'I have a code' })).toHaveCount(0);
  await expect(page.getByRole('textbox', { name: 'Code' })).toHaveCount(0);
  await expect(page.getByRole('main')).not.toContainText(/code/iu);
});

test.describe('with email codes on', () => {
  // Environment gate (D-046): these need the code in the email, live only once SMTP is verified.
  test.skip(!e2eEnv.emailCodes, 'email codes are off here: the live email carries only a link (D-046)');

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
});
