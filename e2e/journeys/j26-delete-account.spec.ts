/**
 * J26: Delete account (D-107). After typing the phrase, the account and everything in it are gone:
 * the browser lands, signed out, on the "deleted" page, and the phone's and the agent's tokens stop
 * working. Another tab of the same browser, still showing Settings, ends on sign-in at its next
 * Server Action call, never on the error page; another browser, with a session of its own,
 * ends on sign-in at its next page load, with no loop. Auth itself no longer knows the person. Where
 * Auth writes its audit log to the database (a local stack does; production keeps its auth events
 * only in Supabase's Auth logs), that log keeps nothing that names them either; where it doesn't,
 * the run says so in an annotation instead of passing that check silently.
 */
import { SHORTCUT_TEST_ALERT } from '../../packages/core/src/parsers/shortcut.ts';
import { authAuditNaming, authUserState } from '../support/admin.ts';
import { createAgentToken, createDeviceToken, gotoApp } from '../support/app.ts';
import { e2eEnv } from '../support/env.ts';
import { expect, test } from '../support/fixtures.ts';
import { nowInColombo, postSms } from '../support/ingest.ts';
import { mcpCall } from '../support/mcp.ts';
import { signIn } from '../support/session.ts';

test('J26 delete account removes everything, and every other tab and browser ends signed out cleanly', async ({
  page,
  browser,
  makeUser,
}) => {
  const user = await makeUser('j26');
  await signIn(page, user);
  const agent = await createAgentToken(page, 'j26 agent', 'Read only');
  const phone = await createDeviceToken(page, 'j26 phone');

  // Another tab of this browser (it shares the cookies), left on Settings.
  const otherTab = await page.context().newPage();
  await gotoApp(otherTab, '/settings');
  // Another browser, with a session of its own.
  const elsewhere = await browser.newContext({ baseURL: e2eEnv.baseUrl });
  const elsewherePage = await elsewhere.newPage();
  await signIn(elsewherePage, user);

  // Not vacuous: Auth knows the person. Their sign-ins are in Auth's audit log only where Auth writes
  // it to the database; without any, the purge has nothing to remove, and the run says so.
  const before = { auth: await authUserState(user), audit: await authAuditNaming(user) };
  expect(before.auth).toBe('present');
  const auditInDatabase = before.audit > 0;
  if (!auditInDatabase) {
    test.info().annotations.push({
      type: 'auth audit log',
      description: 'Auth records no audit log in the database here; the purge has nothing to remove',
    });
  }

  await gotoApp(page, '/settings');
  const section = page.getByRole('region', { name: 'Delete account' });
  await expect(section).toContainText('Every transaction');
  await section.getByRole('button', { name: 'Delete account' }).click();
  const dialog = page.getByRole('alertdialog', { name: 'Delete your Nett account?' });
  const confirm = dialog.getByRole('button', { name: 'Delete my account for good' });
  const phrase = dialog.getByRole('textbox', { name: /to confirm$/u });
  await phrase.fill('delete account');
  await expect(confirm).toBeDisabled();
  await phrase.fill('Delete my account ');
  await confirm.click();
  await page.waitForURL((url) => url.pathname === '/account-deleted');
  await expect(page.getByRole('heading', { name: 'Your account is deleted' })).toBeVisible();

  // Auth's own lookup says the account is gone; where Auth keeps an audit log in the database, it no
  // longer names the person.
  expect(await authUserState(user)).toBe('gone');
  if (auditInDatabase) expect(await authAuditNaming(user)).toBe(0);

  // The phone's and the agent's tokens went with the account.
  const sms = await postSms(phone, {
    text: SHORTCUT_TEST_ALERT,
    sender: 'COMBANK',
    received_at: nowInColombo(),
  });
  const mcp = await mcpCall(agent, 'tools/call', { name: 'get_balances', arguments: {} });
  expect([sms.status, mcp.status]).toStrictEqual([401, 401]);

  // The other tab's next Server Action call (Save profile) moves it to sign-in, not the error page.
  await otherTab
    .getByRole('region', { name: 'Profile' })
    .getByRole('button', { name: 'Save profile' })
    .click();
  await otherTab.waitForURL((url) => url.pathname === '/sign-in');
  await expect(otherTab.getByRole('heading', { name: 'Sign in' })).toBeVisible();
  await expect(otherTab.getByRole('heading', { name: 'This screen didn’t load' })).toHaveCount(0);

  // The other browser's next page load ends on sign-in too, and stays there (no loop).
  await elsewherePage.goto('/settings');
  await elsewherePage.waitForURL((url) => url.pathname === '/sign-in');
  await expect(elsewherePage.getByRole('heading', { name: 'Sign in' })).toBeVisible();
  await elsewherePage.reload();
  await expect(elsewherePage).toHaveURL(/\/sign-in/u);
  await elsewhere.close();
});
