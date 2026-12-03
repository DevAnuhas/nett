/** J14: one device per setup (D-054). Settings → Add device ("iPhone 14 Pro") → Set up the
 *  Shortcut → Add the nett Shortcut makes no second device: it gives that same device the
 *  shortcut's token (the one shown in Settings stops working), and Settings then shows it as the
 *  device the shortcut uses. */
import { SHORTCUT_TEST_ALERT } from '../../packages/core/src/parsers/shortcut.ts';
import { createDeviceToken, refuseClipboardWrites, settingsDevices } from '../support/app.ts';
import { expect, test } from '../support/fixtures.ts';
import { nowInColombo, postSms } from '../support/ingest.ts';
import { signIn } from '../support/session.ts';

test('J14 the whole setup makes exactly one device, the one the shortcut uses', async ({
  page,
  makeUser,
}) => {
  const user = await makeUser('j14');
  await signIn(page, user);
  const settingsToken = await createDeviceToken(page, 'iPhone 14 Pro');

  await page.getByRole('link', { name: 'Set up the Shortcut' }).click();
  await expect(page.getByText('Adds the nett shortcut for iPhone 14 Pro')).toBeVisible();
  await refuseClipboardWrites(page);
  await page.getByRole('button', { name: 'Add the nett Shortcut' }).click();
  const shortcutToken = await page.getByRole('textbox', { name: 'Your token' }).inputValue();
  expect(shortcutToken).toMatch(/^nett_dev_/u);
  expect(shortcutToken).not.toBe(settingsToken);

  // "Send a test" from the phone: the shortcut's token is accepted, the one Settings showed is not.
  const testAlert = { text: SHORTCUT_TEST_ALERT, sender: '', received_at: nowInColombo() };
  expect((await postSms(shortcutToken, testAlert)).status).toBe(202);
  expect((await postSms(settingsToken, testAlert)).status).toBe(401);

  const devices = await settingsDevices(page);
  await expect(devices).toHaveCount(1);
  await expect(devices).toContainText('iPhone 14 Pro');
  await expect(devices).toContainText('Used by your shortcut · last seen');
});
