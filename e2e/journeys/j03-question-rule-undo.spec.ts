/** J3: an unclear transfer produces a question; answering it files it and the next similar one
 *  files itself via the new rule; undoing the rule works. */
import { scenarioPath } from '../../scripts/lib/scenarios/load.ts';
import { addScenarioBanks, importStatement, searchTimeline } from '../support/app.ts';
import { expect, test } from '../support/fixtures.ts';
import { signIn } from '../support/session.ts';

test('J3 answer becomes a rule, rule files December, undo sends it back', async ({ page, makeUser }) => {
  const user = await makeUser('j3');
  await signIn(page, user);
  await addScenarioBanks(page);
  expect(await importStatement(page, scenarioPath('two-bank-nov-2026', 'combank.csv'))).toBe(
    'Reconciled to the cent',
  );

  await page.goto('/questions');
  const card = page.getByRole('article').filter({ hasText: 'K PERERA' }).first();
  await expect(card).toBeVisible();
  const rent = card.getByRole('button', { name: 'Rent' });
  if (await rent.isVisible()) {
    await rent.click();
  } else {
    await card.getByRole('button', { name: 'Something else' }).click();
    await page.getByRole('option', { name: 'Rent' }).click();
  }
  await expect(page.getByText('Saved as a rule')).toBeVisible();

  expect(await importStatement(page, scenarioPath('two-bank-dec-2026', 'combank.csv'))).toBe(
    'Reconciled to the cent',
  );
  const filed = await searchTimeline(page, 'K PERERA');
  await expect(filed).toHaveCount(2);
  for (const item of await filed.all()) await expect(item).toContainText('Rent');
  await page.goto('/questions');
  await expect(page.getByRole('article').filter({ hasText: 'K PERERA' })).toHaveCount(0);

  await page.goto('/rules');
  const rule = page.getByRole('listitem').filter({ hasText: 'K PERERA' });
  await rule.getByRole('button', { name: 'Undo rule' }).click();
  const confirm = page.getByRole('button', { name: /^Undo$/u });
  if (await confirm.isVisible()) await confirm.click();
  await page.goto('/questions');
  await expect(page.getByRole('article').filter({ hasText: 'K PERERA' })).toHaveCount(1);
});
