/**
 * J21: an agent token can stop working on a chosen day (parity with the iPhone app, owner 4 Dec).
 * Settings' "Expires" offers Never (the default), After 30 days, After 90 days and After a year; the
 * token list says the day, and a token with a day still works until then.
 */
import { createAgentToken, gotoApp } from '../support/app.ts';
import { expect, test } from '../support/fixtures.ts';
import { callTool, initialize } from '../support/mcp.ts';
import { signIn } from '../support/session.ts';

/** '3 Jan' this year, '3 Jan 2027' otherwise. */
const SHORT_DATE = String.raw`\d{1,2} [A-Z][a-z]{2}(?: \d{4})?`;

test('J21 an agent token expires on the chosen day; Never stays the default', async ({ page, makeUser }) => {
  const user = await makeUser('j21');
  await signIn(page, user);

  const monthly = await createAgentToken(page, 'j21 for a month', 'Read only', 'After 30 days');
  expect((await initialize(monthly)).status).toBe(200);
  expect((await callTool(monthly, 'get_balances')).isError).toBe(false);

  // No choice made: the web's default stays Never.
  await createAgentToken(page, 'j21 for good', 'Read only');

  await gotoApp(page, '/settings');
  const tokens = page.getByRole('list', { name: 'Agent tokens' });
  await expect(tokens.getByRole('listitem').filter({ hasText: 'j21 for a month' })).toContainText(
    new RegExp(String.raw`Token nett_pat_\S+… Expires ${SHORT_DATE}\.`, 'u'),
  );
  const forGood = tokens.getByRole('listitem').filter({ hasText: 'j21 for good' });
  await expect(forGood).toBeVisible();
  await expect(forGood).not.toContainText('Expire');
});
