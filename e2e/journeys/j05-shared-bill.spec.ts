/** J5: a shared recurring charge creates "owes me" entries for three people; one person's
 *  transfer clears theirs. */
import { scenarioPath } from '../../scripts/lib/scenarios/load.ts';
import { addPerson, addScenarioBanks, expectToast, gotoApp, importStatement } from '../support/app.ts';
import { expect, test } from '../support/fixtures.ts';
import { signIn } from '../support/session.ts';

test('J5 shared bill splits three ways; a repayment clears one person', async ({ page, makeUser }) => {
  const user = await makeUser('j5');
  await signIn(page, user);
  await addScenarioBanks(page);
  await addPerson(page, 'Ama Perera');
  await addPerson(page, 'Kamal Silva', 'KAMAL SILVA');
  await addPerson(page, 'Nimal Fernando');

  await gotoApp(page, '/plan');
  await page.getByRole('button', { name: 'Add shared bill' }).click();
  await page.getByRole('textbox', { name: 'Name', exact: true }).fill('Home internet');
  await page.getByRole('textbox', { name: 'Matches description containing' }).fill('SAMPLE TELCO');
  await page.getByRole('combobox', { name: 'My share category' }).click();
  await page.getByRole('option', { name: 'Phone & internet' }).click();
  for (const name of ['Ama Perera', 'Kamal Silva', 'Nimal Fernando']) {
    await page.getByRole('spinbutton', { name: `${name} share` }).fill('1');
  }
  await page.getByRole('button', { name: 'Add Home internet' }).click();
  await expectToast(page, 'Saved Home internet');

  expect(await importStatement(page, scenarioPath('two-bank-nov-2026', 'combank.csv'))).toBe(
    'Reconciled to the cent',
  );
  await gotoApp(page, '/people');
  await expect(page.getByRole('listitem').filter({ hasText: 'Ama Perera' })).toContainText('1,000.00');
  await expect(page.getByRole('listitem').filter({ hasText: 'Nimal Fernando' })).toContainText('1,000.00');
  // Kamal's repayment row names him, so his alias settles it during the same import (D-025).
  await expect(page.getByRole('listitem').filter({ hasText: 'Kamal Silva' })).toContainText(
    /All square|settled|Rs 0\.00/iu,
  );
});
