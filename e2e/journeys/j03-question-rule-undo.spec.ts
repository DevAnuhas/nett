/** J3: an unclear transfer produces a question; answering it files it and the next similar one
 *  files itself via the new rule; undoing the rule works. */
import { scenarioPath } from '../../scripts/lib/scenarios/load.ts';
import {
  addScenarioBanks,
  expectToast,
  gotoApp,
  importStatement,
  questionOnTop,
  searchTimeline,
} from '../support/app.ts';
import { expect, test } from '../support/fixtures.ts';
import { signIn } from '../support/session.ts';

test('J3 answer becomes a rule, rule files December, undo sends it back', async ({ page, makeUser }) => {
  const user = await makeUser('j3');
  await signIn(page, user);
  await addScenarioBanks(page);
  expect(await importStatement(page, scenarioPath('two-bank-nov-2026', 'combank.csv'))).toBe(
    'Reconciled to the cent',
  );

  const card = await questionOnTop(page, 'K PERERA');
  const rent = card.getByRole('button', { name: 'Rent' });
  if (await rent.isVisible()) {
    await rent.click();
  } else {
    await card.getByRole('button', { name: 'Something else' }).click();
    await page.getByRole('option', { name: 'Rent' }).click();
  }
  await expectToast(page, 'Saved as a rule');

  expect(await importStatement(page, scenarioPath('two-bank-dec-2026', 'combank.csv'))).toBe(
    'Reconciled to the cent',
  );
  const filed = await searchTimeline(page, 'K PERERA');
  await expect(filed).toHaveCount(2);
  for (const item of await filed.all()) {
    await expect(item).toContainText('Rent');
    await expect(item).not.toContainText('Question open');
  }

  await gotoApp(page, '/rules');
  await page.waitForLoadState('networkidle');
  const rule = page.getByRole('listitem').filter({ hasText: 'K PERERA' });
  await rule.getByRole('button', { name: 'Undo rule' }).click();
  const dialog = page.getByRole('alertdialog');
  await dialog.getByRole('button', { name: 'Undo rule' }).click();
  await expect(dialog).toBeHidden();
  // The toast says how many filed transactions went back to review: the December transfer.
  await expect(page.getByText(/1 transaction/u).first()).toBeVisible();
  const afterUndo = await searchTimeline(page, 'K PERERA');
  await expect(afterUndo.filter({ hasText: 'Question open' })).toHaveCount(1);
  await expect(afterUndo.filter({ hasText: 'Rent' })).toHaveCount(1);
});
