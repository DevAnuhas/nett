/**
 * J19: Add has the iPhone app's fields (D-072). A spend split in half with a person, under a
 * category and a project, on a day chosen in the calendar; money in that must say where it went;
 * and money in from the person, which squares them.
 */
import type { Page } from '@playwright/test';
import { addBankAccount, addPerson, expectToast, gotoApp, searchTimeline } from '../support/app.ts';
import { expect, test } from '../support/fixtures.ts';
import { signIn } from '../support/session.ts';

const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

/** "1 December 2026": the first of this month in Colombo, a new owner's zone (never in the future). */
function firstOfThisMonth(): string {
  const [year, month] = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Colombo',
    year: 'numeric',
    month: '2-digit',
  })
    .format(new Date())
    .split('-');
  return `1 ${MONTHS[Number(month) - 1] ?? ''} ${year ?? ''}`;
}

async function choose(page: Page, field: string, option: string): Promise<void> {
  await page.getByRole('dialog', { name: 'Add a payment' }).getByRole('combobox', { name: field }).click();
  await page.getByRole('option', { name: option, exact: true }).click();
}

async function openAdd(page: Page): Promise<void> {
  await gotoApp(page, '/');
  await page.getByRole('button', { name: 'Add a payment' }).first().click();
}

test('J19 Add: a split spend with a project and a day, money in, and a person paying back', async ({
  page,
  makeUser,
}) => {
  const user = await makeUser('j19');
  await signIn(page, user);
  await addBankAccount(page, { bank: 'ComBank', name: 'ComBank Savings', accountNumber: '8000000001' });
  await addPerson(page, 'Ama Perera');
  await gotoApp(page, '/plan');
  await page.getByRole('button', { name: 'Add project' }).click();
  await page.getByRole('textbox', { name: 'Project name' }).fill('J19 garden');
  await page.getByRole('button', { name: 'Add J19 garden' }).click();
  await expectToast(page, 'Added J19 garden');

  // A spend: each pays half, so your share needs a category before it can be added.
  await openAdd(page);
  const sheet = page.getByRole('dialog', { name: 'Add a payment' });
  const amount = sheet.getByRole('textbox', { name: 'Amount and what for' });
  await amount.fill('850.01 j19 market');
  // As a person does: the text is in the field, and the sheet reads the amount back under it before
  // anything else is picked. If the text goes missing, this is where the journey says so.
  await expect(amount).toHaveValue('850.01 j19 market');
  await expect(amount).toHaveAccessibleDescription('Rs 850.01, j19 market');
  await choose(page, 'Person', 'Ama Perera');
  await expect(sheet).toContainText('Ama Perera owes you all of it.');
  await sheet.getByRole('switch', { name: 'Split it equally with Ama Perera' }).click();
  await expect(sheet).toContainText('You and Ama Perera each pay half.');
  await expect(sheet).toContainText('Pick a category for your share.');
  await choose(page, 'Your share', 'Groceries');
  await choose(page, 'Project', 'J19 garden');
  await sheet.getByRole('combobox', { name: 'Date' }).click();
  await page.getByRole('button', { name: new RegExp(` ${firstOfThisMonth()}$`, 'u') }).click();
  await sheet.getByRole('button', { name: 'Add Rs 850.01 spend' }).click();
  await expectToast(page, 'Added Rs 850.01, j19 market');

  // Exactly half each; the odd cent stays with your share.
  const market = await searchTimeline(page, 'j19 market');
  await expect(market).toHaveCount(1);
  await market.first().click();
  const detail = page.getByRole('dialog').filter({ hasText: '425.01' });
  await expect(detail).toBeVisible();
  await expect(detail).toContainText('425.00');
  await gotoApp(page, '/people');
  await expect(page.getByRole('listitem').filter({ hasText: 'Ama Perera' })).toContainText('425.00');

  // Money in has no default place: it says so until one is picked.
  await openAdd(page);
  await sheet.getByRole('radio', { name: 'Money in' }).click();
  await sheet.getByRole('textbox', { name: 'Amount and what for' }).fill('2000 j19 refund');
  await expect(sheet.getByRole('button', { name: 'Add Rs 2,000.00 money in' })).toBeDisabled();
  await expect(sheet).toContainText('Pick where the money went in.');
  await choose(page, 'Paid into', 'ComBank Savings');
  await expect(sheet.getByRole('combobox', { name: 'From' })).toContainText('Ask me later');
  await sheet.getByRole('button', { name: 'Add Rs 2,000.00 money in' }).click();
  await expectToast(page, 'Added Rs 2,000.00, j19 refund');
  await expect(await searchTimeline(page, 'j19 refund')).toHaveCount(1);

  // Money in from the person: they paid you back, and are square again.
  await openAdd(page);
  await sheet.getByRole('radio', { name: 'Money in' }).click();
  await sheet.getByRole('textbox', { name: 'Amount and what for' }).fill('425');
  await choose(page, 'Paid into', 'Cash');
  await choose(page, 'Person', 'Ama Perera');
  await expect(sheet).toContainText('Ama Perera paid you back.');
  await expect(sheet.getByRole('combobox', { name: 'From' })).toHaveCount(0);
  await sheet.getByRole('button', { name: 'Add Rs 425.00 money in' }).click();
  await expectToast(page, 'Added Rs 425.00');
  await gotoApp(page, '/people');
  await expect(page.getByRole('listitem').filter({ hasText: 'Ama Perera' })).toContainText(
    /All square|settled|Rs 0\.00/iu,
  );
});
