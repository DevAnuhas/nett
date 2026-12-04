/**
 * J20: Settle up has the iPhone app's fields (D-073) and its Undo (D-070). The places are the
 * settled currency's, cash first; the button names the outcome; the day and note are kept; and Undo
 * voids a settlement, putting what the person owes back.
 */
import type { Page } from '@playwright/test';
import {
  addBankAccount,
  addPerson,
  expectToast,
  gotoApp,
  searchTimeline,
  toastSaying,
} from '../support/app.ts';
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

async function openSettleUp(page: Page): Promise<void> {
  await gotoApp(page, '/people');
  await page
    .getByRole('listitem')
    .filter({ hasText: 'Ama Perera' })
    .getByRole('button', { name: 'Settle up with Ama Perera' })
    .click();
}

test('J20 Settle up on a chosen day with a note, then Undo a settlement', async ({ page, makeUser }) => {
  const user = await makeUser('j20');
  await signIn(page, user);
  await addBankAccount(page, { bank: 'ComBank', name: 'ComBank Savings', accountNumber: '8000000001' });
  await addPerson(page, 'Ama Perera');

  // Ama owes Rs 2,000.00 for tickets.
  await gotoApp(page, '/');
  await page.getByRole('button', { name: 'Add a payment' }).first().click();
  const add = page.getByRole('dialog', { name: 'Add a payment' });
  await add.getByRole('textbox', { name: 'Amount and what for' }).fill('2000 j20 tickets');
  await add.getByRole('combobox', { name: 'Person' }).click();
  await page.getByRole('option', { name: 'Ama Perera', exact: true }).click();
  await add.getByRole('button', { name: 'Add Rs 2,000.00 spend' }).click();
  await expectToast(page, 'Added Rs 2,000.00, j20 tickets');

  // The button names the outcome; the places are the rupee ones, cash first.
  const sheet = page.getByRole('dialog', { name: 'Settle up with Ama Perera' });
  await openSettleUp(page);
  await expect(sheet.getByRole('button', { name: 'Record Rs 2,000.00 from Ama Perera' })).toBeVisible();
  await sheet.getByRole('textbox', { name: 'Amount' }).fill('500');
  await sheet.getByRole('combobox', { name: 'Paid into' }).click();
  await expect(page.getByRole('option')).toHaveText(['Cash', 'ComBank Savings']);
  await page.getByRole('option', { name: 'ComBank Savings', exact: true }).click();
  await sheet.getByRole('combobox', { name: 'Date' }).click();
  await page.getByRole('button', { name: new RegExp(` ${firstOfThisMonth()}$`, 'u') }).click();
  await sheet.getByRole('textbox', { name: 'Note (optional)' }).fill('j20 coffee money');
  await sheet.getByRole('button', { name: 'Record Rs 500.00 from Ama Perera' }).click();
  await expectToast(page, 'Ama Perera paid you Rs 500.00');

  const repaid = await searchTimeline(page, 'Ama Perera paid me back');
  await expect(repaid).toHaveCount(1);
  await repaid.first().click();
  await expect(page.getByRole('dialog').filter({ hasText: 'j20 coffee money' })).toBeVisible();
  await gotoApp(page, '/people');
  await expect(page.getByRole('listitem').filter({ hasText: 'Ama Perera' })).toContainText('1,500.00');

  // A second settlement, undone: it stays as void, and Ama owes what she did before.
  await openSettleUp(page);
  await sheet.getByRole('button', { name: 'Record Rs 1,500.00 from Ama Perera' }).click();
  await toastSaying(page, 'Ama Perera paid you Rs 1,500.00').getByRole('button', { name: 'Undo' }).click();
  await expectToast(page, 'Undone');
  await gotoApp(page, '/people');
  await expect(page.getByRole('listitem').filter({ hasText: 'Ama Perera' })).toContainText('1,500.00');
  await expect(await searchTimeline(page, 'Ama Perera paid me back')).toHaveCount(1);
  const undone = await searchTimeline(page, 'Ama Perera paid me back', 'void');
  await expect(undone).toHaveCount(1);
  await undone.first().click();
  await expect(page.getByRole('dialog').filter({ hasText: 'Void: Settlement undone' })).toBeVisible();
});
