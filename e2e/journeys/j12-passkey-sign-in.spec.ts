/**
 * J12: a passkey added in Settings is discoverable, so "Sign in with a passkey" works with no email
 * typed. Run against production, where the WebAuthn RP ID is the real domain (locally it is
 * localhost, which works the same against a local stack).
 */
import { gotoApp } from '../support/app.ts';
import { expect, test } from '../support/fixtures.ts';
import { signIn } from '../support/session.ts';

test('J12 add a passkey, sign out, and sign back in with it and no email', async ({
  page,
  makeUser,
}, testInfo) => {
  // Desktop Chromium only: the virtual authenticator is a Chrome DevTools Protocol feature, and
  // WebKit (the mobile project) has none. iPhone passkeys (Face ID, iCloud Keychain) need a phone.
  test.skip(testInfo.project.name !== 'desktop', 'needs the Chromium virtual authenticator (CDP)');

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

  await page.getByRole('region', { name: 'Sign out' }).getByRole('button', { name: 'Sign out' }).click();
  await page.waitForURL(/\/sign-in/u);
  await page.locator('html[data-hydrated="true"]').waitFor();

  // No email typed: the browser finds the passkey by itself (a discoverable credential).
  await expect(page.getByRole('textbox', { name: 'Email' })).toHaveValue('');
  await page.getByRole('button', { name: 'Sign in with a passkey' }).click();
  await page.waitForURL((url) => url.pathname === '/');
  await expect(page.getByRole('link', { name: 'Home' }).first()).toBeVisible();
  // Right after a passkey sign-in there is nothing to offer.
  await expect(page.getByRole('region', { name: 'Sign in faster next time: add a passkey' })).toHaveCount(0);
});
