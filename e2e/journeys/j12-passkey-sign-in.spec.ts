/**
 * J12: a passkey added in Settings is discoverable, so "Sign in with a passkey" works with no email
 * typed, and the email field's passkey autofill signs in with it too. Run against production,
 * where the WebAuthn RP ID is the real domain (locally it is localhost, which works the same
 * against a local stack).
 *
 * The virtual authenticator approves every passkey request the moment it is made. The sign-in page
 * also starts a background autofill request (conditional mediation) on load, which a real browser
 * resolves only when the person picks the passkey from the email field's suggestions; here nobody
 * has to pick, so it signs in by itself, racing any click (review-8, review-10). Turning the
 * authenticator's presence off does not help: a pending autofill request completes as soon as
 * presence returns, and one started without presence never does. So each phase decides which path
 * runs: for the button, this browser reports no passkey autofill; for autofill, nobody clicks.
 */
import type { Page } from '@playwright/test';
import { gotoApp } from '../support/app.ts';
import { expect, test } from '../support/fixtures.ts';
import { signIn } from '../support/session.ts';

/** While set (localStorage, this origin), pages load in a browser that reports no passkey autofill. */
const NO_AUTOFILL = 'e2e:no-passkey-autofill';

async function passkeyAutofill(page: Page, on: boolean): Promise<void> {
  await page.evaluate(
    ([key, off]) => {
      if (off) localStorage.setItem(key, '1');
      else localStorage.removeItem(key);
    },
    [NO_AUTOFILL, !on] as const,
  );
}

async function signOut(page: Page): Promise<void> {
  await gotoApp(page, '/settings');
  await Promise.all([
    page.waitForURL(/\/sign-in/u),
    page.getByRole('region', { name: 'Sign out' }).getByRole('button', { name: 'Sign out' }).click(),
  ]);
}

test('J12 add a passkey, sign out, and sign back in with it and no email', async ({
  page,
  makeUser,
}, testInfo) => {
  // Desktop Chromium only: the virtual authenticator is a Chrome DevTools Protocol feature, and
  // WebKit (the mobile project) has none. iPhone passkeys (Face ID, iCloud Keychain) need a phone.
  test.skip(testInfo.project.name !== 'desktop', 'needs the Chromium virtual authenticator (CDP)');

  await page.addInitScript((key) => {
    try {
      if (localStorage.getItem(key) !== '1') return;
      Object.defineProperty(PublicKeyCredential, 'isConditionalMediationAvailable', {
        value: async () => false,
      });
    } catch {
      // A page with no storage or no WebAuthn (Supabase's /verify redirect): nothing to turn off.
    }
  }, NO_AUTOFILL);

  const cdp = await page.context().newCDPSession(page);
  await cdp.send('WebAuthn.enable');
  const { authenticatorId } = await cdp.send('WebAuthn.addVirtualAuthenticator', {
    options: {
      protocol: 'ctap2',
      transport: 'internal',
      hasResidentKey: true,
      hasUserVerification: true,
      isUserVerified: true,
      automaticPresenceSimulation: true,
    },
  });

  const user = await makeUser('j12');
  await signIn(page, user);
  // After an email sign-in, on a device that can hold a passkey, the shell offers one.
  await expect(page.getByRole('region', { name: 'Sign in faster next time: add a passkey' })).toBeVisible();

  await gotoApp(page, '/settings');
  const passkeys = page.getByRole('region', { name: 'Passkeys' });
  await passkeys.getByRole('button', { name: 'Add a passkey' }).click();
  await expect(passkeys.getByRole('button', { name: /^Remove/u })).toHaveCount(1);
  // The passkey Supabase asked for is discoverable (a resident credential on the authenticator).
  const { credentials } = await cdp.send('WebAuthn.getCredentials', { authenticatorId });
  expect(credentials.map((c) => c.isResidentCredential)).toStrictEqual([true]);

  // The button: no autofill request exists, so only the tap can sign in.
  await passkeyAutofill(page, false);
  await signOut(page);
  await page.locator('html[data-hydrated="true"]').waitFor();
  // No email typed: the browser finds the passkey by itself (a discoverable credential).
  await expect(page.getByRole('textbox', { name: 'Email' })).toHaveValue('');
  await page.getByRole('button', { name: 'Sign in with a passkey' }).click();
  await page.waitForURL((url) => url.pathname === '/');
  await expect(page.getByRole('link', { name: 'Home' }).first()).toBeVisible();
  // Right after a passkey sign-in there is nothing to offer.
  await expect(page.getByRole('region', { name: 'Sign in faster next time: add a passkey' })).toHaveCount(0);

  // Autofill: nobody clicks; the virtual authenticator stands in for picking the passkey from the
  // email field's suggestions, and the sign-in page continues to Home by itself.
  await passkeyAutofill(page, true);
  await signOut(page);
  await page.waitForURL((url) => url.pathname === '/');
  await expect(page.getByRole('link', { name: 'Home' }).first()).toBeVisible();
});
