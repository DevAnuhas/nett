/**
 * J23: an undone rule stays on the Rules screen, muted, in its own Undone section ("Undone 3 Dec"),
 * and the result row says, in the server's numbers, how many payments went back to Questions, with
 * "Go to Questions" (parity with the iPhone app, owner 4 Dec: "Rules, Undone section, web too").
 */
import { scenarioPath } from '../../scripts/lib/scenarios/load.ts';
import { addScenarioBanks, expectToast, gotoApp, importStatement, questionOnTop } from '../support/app.ts';
import { expect, test } from '../support/fixtures.ts';
import { signIn } from '../support/session.ts';

/** '3 Dec' this year, '3 Dec 2027' otherwise. */
const SHORT_DATE = String.raw`\d{1,2} [A-Z][a-z]{2}(?: \d{4})?`;

test('J23 an undone rule moves to Undone; the row counts what went back and goes to Questions', async ({
  page,
  makeUser,
}) => {
  const user = await makeUser('j23');
  await signIn(page, user);
  await addScenarioBanks(page);
  expect(await importStatement(page, scenarioPath('two-bank-nov-2026', 'combank.csv'))).toBe(
    'Reconciled to the cent',
  );

  // Teach a rule: the K PERERA transfer is rent. Then December's arrives and the rule files it.
  const card = await questionOnTop(page, 'K PERERA');
  await card.getByRole('button', { name: 'Something else' }).click();
  await page.getByRole('option', { name: 'Rent' }).click();
  await expectToast(page, 'Saved as a rule');
  expect(await importStatement(page, scenarioPath('two-bank-dec-2026', 'combank.csv'))).toBe(
    'Reconciled to the cent',
  );

  await gotoApp(page, '/rules');
  const active = page.getByRole('region', { name: 'Active' });
  const rule = active.getByRole('listitem').filter({ hasText: 'K PERERA' });
  await rule.getByRole('button', { name: 'Undo rule' }).click();
  const dialog = page.getByRole('alertdialog', { name: 'Undo this rule?' });
  await dialog.getByRole('button', { name: 'Undo rule' }).click();
  await expect(dialog).toBeHidden();

  const result = page.getByRole('status').filter({ hasText: 'Rule removed' });
  await expect(result).toHaveText(/Rule removed\. 1 transaction is back in Questions\./u);
  // The undone rule's button has left the list, so the result row takes focus.
  await expect(result).toBeFocused();

  const undone = page.getByRole('region', { name: 'Undone' });
  const row = undone.getByRole('listitem').filter({ hasText: 'K PERERA' });
  await expect(row).toContainText(new RegExp(`Undone ${SHORT_DATE}`, 'u'));
  await expect(row.getByRole('button')).toHaveCount(0);
  await expect(undone).toContainText('These no longer file anything.');
  await expect(active.getByRole('listitem').filter({ hasText: 'K PERERA' })).toHaveCount(0);

  await result.getByRole('link', { name: 'Go to Questions' }).click();
  await page.waitForURL(/\/questions$/u);
  await expect(await questionOnTop(page, 'K PERERA')).toBeVisible();
});
