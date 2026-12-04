/**
 * J25: Plan's "This payday" (the iPhone app's, parity rule): once payday proposes savings, Plan
 * offers "Move Rs … to Sampath Savings" and "Skip this payday", each confirmed, and moving closes
 * the payday question too. Then a cap removed from Plan comes back with Undo.
 */
import { scenarioPath } from '../../scripts/lib/scenarios/load.ts';
import {
  addScenarioBanks,
  createAgentToken,
  expectToast,
  gotoApp,
  importStatement,
  toastSaying,
} from '../support/app.ts';
import { firstList } from '../support/data.ts';
import { expect, test } from '../support/fixtures.ts';
import { callTool } from '../support/mcp.ts';
import { signIn } from '../support/session.ts';

test('J25 decide this payday’s savings in Plan; a removed cap comes back with Undo', async ({
  page,
  makeUser,
}) => {
  const user = await makeUser('j25');
  await signIn(page, user);
  await addScenarioBanks(page);
  // The plan as J7 sets it: a salary, and 20 % from ComBank Savings to Sampath Savings each payday.
  const agent = await createAgentToken(page, 'j25 planner', 'Read and write');
  const accounts = firstList((await callTool(agent, 'get_balances')).data);
  const id = (name: string) => String(accounts.find((a) => a.name === name)?.id);
  const income = await callTool(agent, 'set_plan', {
    section: 'income',
    name: 'Salary',
    isSalary: true,
    payerPattern: 'ACME',
  });
  expect(income.isError).toBe(false);
  const savings = await callTool(agent, 'set_plan', {
    section: 'savings',
    mode: 'percent',
    value: 2000,
    fromAccountId: id('ComBank Savings'),
    toAccountId: id('Sampath Savings'),
  });
  expect(savings.isError).toBe(false);
  expect(await importStatement(page, scenarioPath('two-bank-nov-2026', 'combank.csv'))).toBe(
    'Reconciled to the cent',
  );

  await gotoApp(page, '/plan');
  const payday = page.getByRole('region', { name: 'This payday' });
  await expect(payday).toContainText(
    /Payday savings: move Rs [\d,]+\.\d{2} from ComBank Savings to Sampath Savings\./u,
  );
  await expect(payday.getByRole('button', { name: 'Skip this payday' })).toBeVisible();
  const move = payday.getByRole('button', { name: /^Move Rs [\d,]+\.\d{2} to Sampath Savings$/u });
  const label = (await move.textContent()) ?? '';
  await move.click();
  const dialog = page.getByRole('alertdialog', { name: `${label}?` });
  await expect(dialog).toContainText('Nett records an estimated transfer of');
  await dialog.getByRole('button', { name: label, exact: true }).click();
  await expectToast(page, 'Savings transfer recorded');
  await expect(payday).toHaveCount(0);

  // Decided here, so Questions no longer asks ("Payday: Rs … on 25 Nov. Move Rs … to Sampath Savings first?").
  await gotoApp(page, '/questions');
  await expect(page.getByRole('article').filter({ hasText: /Payday: Rs .* first\?/u })).toHaveCount(0);

  // A cap removed in Plan offers Undo, which sets the same cap again.
  await gotoApp(page, '/plan');
  const caps = page.getByRole('region', { name: 'Category caps' });
  await caps.getByRole('button', { name: 'Add cap' }).click();
  await page.getByRole('combobox', { name: 'Category' }).click();
  await page.getByRole('option', { name: 'Groceries', exact: true }).click();
  await page.getByRole('textbox', { name: 'Cap per cycle' }).fill('40000');
  await page.getByRole('button', { name: 'Save cap' }).click();
  await expectToast(page, 'Cap saved');
  const groceries = caps.getByRole('listitem').filter({ hasText: 'Groceries' });
  await expect(groceries).toContainText('Rs 40,000.00 cap');

  await caps.getByRole('button', { name: 'Edit the Groceries cap' }).click();
  await expect(page.getByText('You can undo this for a few seconds after.')).toBeVisible();
  await page.getByRole('button', { name: 'Remove cap' }).click();
  await expectToast(page, 'Removed the Groceries cap', { keep: true });
  await expect(groceries).toHaveCount(0);
  await toastSaying(page, 'Removed the Groceries cap').getByRole('button', { name: 'Undo' }).click();
  await expect(groceries).toContainText('Rs 40,000.00 cap');
});
