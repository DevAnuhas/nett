/**
 * J24: a passkey added in Settings can be renamed there (parity with the iPhone app's rename):
 * Rename opens the name, Save keeps the new one, and the list and the Remove button use it. An empty
 * name is refused in the sheet, in the app's words.
 */
import { gotoApp } from '../support/app.ts';
import { expect, test } from '../support/fixtures.ts';
import { signIn } from '../support/session.ts';

test('J24 rename a passkey in Settings', async ({ page, makeUser }, testInfo) => {
  // Desktop Chromium only, as J12: the virtual authenticator is a Chrome DevTools Protocol
  // feature, and WebKit (the mobile project) has none.
  test.skip(testInfo.project.name !== 'desktop', 'needs the Chromium virtual authenticator (CDP)');
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('WebAuthn.enable');
  await cdp.send('WebAuthn.addVirtualAuthenticator', {
    options: {
      protocol: 'ctap2',
      transport: 'internal',
      hasResidentKey: true,
      hasUserVerification: true,
      isUserVerified: true,
      automaticPresenceSimulation: true,
    },
  });

  const user = await makeUser('j24');
  await signIn(page, user);
  await gotoApp(page, '/settings');
  const passkeys = page.getByRole('region', { name: 'Passkeys' });
  await passkeys.getByRole('button', { name: 'Add a passkey' }).click();
  const rename = passkeys.getByRole('button', { name: /^Rename passkey /u });
  await expect(rename).toHaveCount(1);

  await rename.click();
  const sheet = page.getByRole('dialog', { name: 'Rename passkey' });
  const name = sheet.getByRole('textbox', { name: 'Name' });
  await name.fill('   ');
  await sheet.getByRole('button', { name: 'Save' }).click();
  await expect(sheet.getByText('Give the passkey a name of up to 120 characters.')).toBeVisible();

  await name.fill('Work laptop');
  await sheet.getByRole('button', { name: 'Save' }).click();
  await expect(sheet).toBeHidden();
  await expect(page.getByText('Passkey renamed').first()).toBeVisible();
  await expect(passkeys.getByRole('listitem')).toHaveCount(1);
  await expect(passkeys.getByRole('listitem')).toContainText('Work laptop');
  await expect(passkeys.getByRole('button', { name: 'Remove passkey Work laptop' })).toBeVisible();

  // Kept by Supabase, not just on the page.
  await gotoApp(page, '/settings');
  await expect(page.getByRole('region', { name: 'Passkeys' }).getByRole('listitem')).toContainText(
    'Work laptop',
  );
});
