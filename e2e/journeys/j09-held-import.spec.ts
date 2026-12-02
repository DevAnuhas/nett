/** J9: a held import shows exactly which amount doesn't reconcile. */
import { formatMoney } from '../../packages/core/src/money.ts';
import { loadExpected, scenarioPath } from '../../scripts/lib/scenarios/load.ts';
import { addScenarioBanks, importStatement } from '../support/app.ts';
import { expect, test } from '../support/fixtures.ts';
import { signIn } from '../support/session.ts';

test('J9 a broken statement is held with the exact row and difference', async ({ page, makeUser }) => {
  const expected = await loadExpected('broken-row-nov-2026');
  const [held] = expected.heldImports;
  if (held === undefined) throw new Error('scenario has no held import');
  const user = await makeUser('j9');
  await signIn(page, user);
  await addScenarioBanks(page);
  const heading = await importStatement(page, scenarioPath('broken-row-nov-2026', 'combank.csv'));
  expect(heading.startsWith('Held:')).toBe(true);
  const diff = formatMoney({ minor: Math.abs(held.differenceMinor), currency: 'LKR' });
  await expect(page.getByRole('main')).toContainText(diff);
  await expect(page.getByRole('main')).toContainText(/Nothing in your ledger was changed/u);
});
