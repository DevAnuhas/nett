/**
 * J16: Start over. It says what each line it deletes holds, takes the first day Nett counts from
 * afterwards, and after typing "start over" the ledger is empty and setup begins again from that day,
 * while the phone and the agent keep working and the activity log shows the reset. A fourth reset in
 * an hour is refused with the wait, as the app refuses it.
 */
import { SHORTCUT_TEST_ALERT } from '../../packages/core/src/parsers/shortcut.ts';
import { scenarioPath } from '../../scripts/lib/scenarios/load.ts';
import {
  addScenarioBanks,
  createAgentToken,
  createDeviceToken,
  expectToast,
  gotoApp,
  importStatement,
  searchTimeline,
} from '../support/app.ts';
import { expect, test } from '../support/fixtures.ts';
import { nowInColombo, postSms } from '../support/ingest.ts';
import { field } from '../support/data.ts';
import { callTool } from '../support/mcp.ts';
import { signIn } from '../support/session.ts';
import { startOver } from '../support/track-from.ts';

/** The first day Nett counts after the reset: not the first of this month, so the pick shows. */
const DAY = '2026-11-01';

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
  const deletes = section.getByRole('list', { name: 'Deletes' });
  // What each line holds today: the statement's transactions, counted as things.
  await expect(deletes.getByRole('listitem').filter({ hasText: 'Every transaction' })).toContainText(
    /^Every transaction[\d,]+ transactions?$/u,
  );
  await expect(section.getByRole('list', { name: 'Keeps' })).toContainText(
    'Phones that forward SMS, with their tokens',
  );
  const consequence = await startOver(page, DAY);
  expect(consequence).toMatch(/Then Nett counts from 1 Nov(?: 2026)? and you set it up again\.$/u);
  await page.waitForURL((url) => url.pathname === '/onboarding');
  // Setup begins again from the day picked.
  await expect(page.getByText(/^Nett starts counting from 1 Nov(?: 2026)?$/iu).first()).toBeVisible();

  // The ledger is empty.
  await expect(await searchTimeline(page, 'K PERERA')).toHaveCount(0);
  // The agent token still reads Nett, and the phone's token is still accepted.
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

test('J16 refuses a fourth start over in an hour, saying when to try again', async ({ page, makeUser }) => {
  const user = await makeUser('j16-limit');
  await signIn(page, user);
  for (let reset = 0; reset < 3; reset += 1) {
    // oxlint-disable-next-line no-await-in-loop -- one reset after another, as a person would
    await startOver(page);
    // oxlint-disable-next-line no-await-in-loop -- each lands in setup before the next
    await page.waitForURL((url) => url.pathname === '/onboarding');
  }
  await startOver(page);
  await expectToast(page, /^You started over 3 times in the last hour\. Try again in \d+ minutes?\.$/u);
  // Refused: still in Settings, and the activity log says so.
  expect(new URL(page.url()).pathname).toBe('/settings');
  await gotoApp(page, '/settings');
  const log = page.getByRole('region', { name: 'Activity log' });
  await expect(log.locator('[data-action="web.start_over"]').filter({ hasText: 'Refused' })).toHaveCount(1);
});
