/** Choosing the first day nett counts through Settings' picker (no native date input). */
import type { Page } from '@playwright/test';
import { expect } from './fixtures.ts';
import { expectToast, gotoApp } from './app.ts';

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
] as const;
const SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'] as const;

/** "15 Nov" (the year shows only outside this year), as a pattern to put inside another. */
function dayWords(date: string): string {
  const month = SHORT[Number(date.slice(5, 7)) - 1] ?? '';
  return `${Number(date.slice(8))} ${month}(?: ${date.slice(0, 4)})?`;
}

function dayName(date: string): RegExp {
  return new RegExp(`^${dayWords(date)}$`, 'u');
}

/** Sets the start date (YYYY-MM-DD, today or earlier) in Settings and waits for the save. */
export async function chooseTrackFrom(page: Page, date: string): Promise<void> {
  await gotoApp(page, '/settings');
  await page.getByRole('button', { name: /^Start counting from, /u }).click();
  const sheet = page.getByRole('dialog', { name: 'Start counting from' });
  const target = `${MONTHS[Number(date.slice(5, 7)) - 1] ?? ''} ${date.slice(0, 4)}`;
  for (let step = 0; step < 36; step += 1) {
    // oxlint-disable-next-line no-await-in-loop -- one month at a time until the target shows
    if ((await sheet.getByText(target, { exact: true }).count()) > 0) break;
    // oxlint-disable-next-line no-await-in-loop -- see above
    await sheet.getByRole('button', { name: 'Previous month' }).click();
  }
  await sheet.getByRole('button', { name: dayName(date) }).click();
  await expect(sheet).toBeHidden();
  await page.getByRole('button', { name: /^Count from /u }).click();
  // The chosen day, not the form's own line (which names the old date): only a finished save shows it.
  await expectToast(page, new RegExp(`^nett starts counting from ${dayWords(date)}$`, 'u'));
}
