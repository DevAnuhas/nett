/**
 * J22: Plan edits what it adds (parity with the iPhone app, owner 4 Dec: "Plan editing, web too"):
 * an income source, a project (and its status), a goal and a shared bill are each added, then
 * opened again with Edit <name> and changed. Buttons name the outcome: "Add <name>", "Save <name>"
 * for an income, "Save changes" for the rest.
 */
import type { Page } from '@playwright/test';
import { addPerson, expectToast, gotoApp } from '../support/app.ts';
import { expect, test } from '../support/fixtures.ts';
import { signIn } from '../support/session.ts';

async function choose(page: Page, combobox: string, option: string): Promise<void> {
  await page.getByRole('combobox', { name: combobox }).click();
  await page.getByRole('option', { name: option, exact: true }).click();
}

test('J22 add, then edit, an income, a project, a goal and a shared bill', async ({ page, makeUser }) => {
  const user = await makeUser('j22');
  await signIn(page, user);
  await addPerson(page, 'Ama Perera');
  await gotoApp(page, '/plan');

  // Income: added with its payday profile, then edited to vary.
  await page.getByRole('button', { name: 'Add income' }).click();
  await page.getByRole('textbox', { name: 'Name', exact: true }).fill('Salary');
  await page.getByRole('textbox', { name: 'Payer on the statement' }).fill('sample employer');
  await page.getByRole('textbox', { name: 'Expected amount' }).fill('250000');
  await choose(page, 'Expected day', 'The 25th');
  await page.getByRole('button', { name: 'Add Salary' }).click();
  await expectToast(page, 'Saved Salary');
  const payday = page.getByRole('region', { name: 'Payday and savings' });
  await expect(payday).toContainText('Rs 250,000.00, around the 25th, from SAMPLE EMPLOYER');

  await payday.getByRole('button', { name: 'Edit Salary' }).click();
  await page.getByRole('textbox', { name: 'Payer on the statement' }).fill('');
  await choose(page, 'Expected day', 'Varies');
  await page.getByRole('button', { name: 'Save Salary' }).click();
  await expectToast(page, 'Saved Salary');
  await expect(payday).not.toContainText('around the');
  await expect(payday).not.toContainText('SAMPLE EMPLOYER');

  // Project: added with a budget, then marked Done.
  const projects = page.getByRole('region', { name: 'Projects' });
  await projects.getByRole('button', { name: 'Add project' }).click();
  await page.getByRole('textbox', { name: 'Project name' }).fill('Roof');
  await page.getByRole('textbox', { name: 'Budget (optional)' }).fill('90000');
  await page.getByRole('button', { name: 'Add Roof' }).click();
  await expectToast(page, 'Added Roof');
  await projects.getByRole('button', { name: 'Edit Roof' }).click();
  await page.getByRole('radio', { name: 'Done' }).click();
  await page.getByRole('button', { name: 'Save changes' }).click();
  await expectToast(page, 'Saved Roof');
  await expect(projects.getByRole('listitem').filter({ hasText: 'Roof' })).toContainText('· Done');

  // Goal: a fixed amount, then renamed with a new target.
  const goals = page.getByRole('region', { name: 'Goals' });
  await goals.getByRole('button', { name: 'Add goal' }).click();
  await page.getByRole('textbox', { name: 'Goal name' }).fill('Car');
  await page.getByRole('textbox', { name: 'Target amount' }).fill('3000000');
  await page.getByRole('button', { name: 'Add Car' }).click();
  await expectToast(page, 'Added Car');
  await goals.getByRole('button', { name: 'Edit Car' }).click();
  await page.getByRole('textbox', { name: 'Goal name' }).fill('Family car');
  await page.getByRole('textbox', { name: 'Target amount' }).fill('3500000');
  await page.getByRole('button', { name: 'Save changes' }).click();
  await expectToast(page, 'Saved Family car');
  await expect(goals.getByRole('listitem').filter({ hasText: 'Family car' })).toContainText(
    'Rs 3,500,000.00',
  );

  // Shared bill: split evenly, then Ama takes two shares.
  const bills = page.getByRole('region', { name: 'Shared bills' });
  await bills.getByRole('button', { name: 'Add shared bill' }).click();
  await page.getByRole('textbox', { name: 'Name', exact: true }).fill('Home internet');
  await page.getByRole('textbox', { name: 'Matches description containing' }).fill('SAMPLE TELCO');
  await choose(page, 'My share category', 'Phone & internet');
  await page.getByRole('button', { name: 'Add Home internet' }).click();
  await expectToast(page, 'Saved Home internet');
  await expect(bills).toContainText('When the description contains SAMPLE TELCO: you, Ama Perera');

  await bills.getByRole('button', { name: 'Edit Home internet' }).click();
  await page.getByRole('spinbutton', { name: 'Ama Perera share' }).fill('2');
  await page.getByRole('button', { name: 'Save changes' }).click();
  await expectToast(page, 'Saved Home internet');
  await expect(bills).toContainText('When the description contains SAMPLE TELCO: you, Ama Perera x2');
});
