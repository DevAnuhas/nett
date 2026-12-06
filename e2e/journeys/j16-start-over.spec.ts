/**
 * J16: Start over. After typing "start over" the ledger is empty and setup begins again, while the
 * phone and the agent keep working and the activity log shows the reset.
 */
import { SHORTCUT_TEST_ALERT } from '../../packages/core/src/parsers/shortcut.ts';
import { scenarioPath } from '../../scripts/lib/scenarios/load.ts';
import {
  addScenarioBanks,
  createAgentToken,
  createDeviceToken,
  gotoApp,
  importStatement,
  searchTimeline,
} from '../support/app.ts';
import { expect, test } from '../support/fixtures.ts';
import { nowInColombo, postSms } from '../support/ingest.ts';
import { field } from '../support/data.ts';
import { callTool } from '../support/mcp.ts';
import { signIn } from '../support/session.ts';

test('J16 start over empties the ledger and keeps the phone, the agent and the log', async ({
  page,
  makeUser,
}) => {
  const user = await makeUser('j16');
  await signIn(page, user);
  await addScenarioBanks(page);
  expect(await importStatement(page, scenarioPath('two-bank-nov-2026', 'combank.csv'))).toBe(
    'Reconciled to the cent',
  );
  await expect(await searchTimeline(page, 'K PERERA')).toHaveCount(1);
  const agent = await createAgentToken(page, 'j16 agent', 'Read only');
  const phone = await createDeviceToken(page, 'j16 phone');

  await gotoApp(page, '/settings');
  const section = page.getByRole('region', { name: 'Start over' });
  await expect(section).toContainText('Every transaction');
  await expect(section).toContainText('Phones that forward SMS, with their tokens');
  await section.getByRole('button', { name: 'Start over' }).click();
  const dialog = page.getByRole('alertdialog', { name: 'Start over?' });
  const confirm = dialog.getByRole('button', { name: 'Delete everything and start over' });
  await expect(confirm).toBeDisabled();
  await dialog.getByRole('textbox', { name: /to confirm$/u }).fill('start over');
  await confirm.click();
  await page.waitForURL((url) => url.pathname === '/onboarding');

  // The ledger is empty.
  await expect(await searchTimeline(page, 'K PERERA')).toHaveCount(0);
  // The agent token still reads nett, and the phone's token is still accepted.
  const balances = await callTool(agent, 'get_balances');
  expect([
    balances.response.status,
    balances.isError,
    Array.isArray(field(balances.data, 'accounts')),
  ]).toStrictEqual([200, false, true]);
  const alert = await postSms(phone, {
    text: SHORTCUT_TEST_ALERT,
    sender: 'COMBANK',
    received_at: nowInColombo(),
  });
  expect(alert.status).toBe(202);
  // The activity log shows the reset.
  await gotoApp(page, '/settings');
  const log = page.getByRole('region', { name: 'Activity log' });
  await expect(log.locator('[data-action="workspace.reset"]').first()).toBeVisible();
});
