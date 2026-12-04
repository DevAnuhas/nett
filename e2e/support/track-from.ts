/** Choosing the first day Nett counts through Settings' DatePicker (no native date input). */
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

/** A day button's name in the month grid: "Sunday 15 November 2026" (any weekday). */
function dayButton(date: string): RegExp {
  const month = MONTHS[Number(date.slice(5, 7)) - 1] ?? '';
  return new RegExp(`^[A-Z][a-z]+ ${Number(date.slice(8))} ${month} ${date.slice(0, 4)}$`, 'u');
}

/** Sets the start date (YYYY-MM-DD, today or earlier) in Settings and waits for the save. */
export async function chooseTrackFrom(page: Page, date: string): Promise<void> {
  await gotoApp(page, '/settings');
  await page.getByRole('combobox', { name: 'Start counting from' }).click();
  const grid = page.getByRole('grid', {
    name: `${MONTHS[Number(date.slice(5, 7)) - 1] ?? ''} ${date.slice(0, 4)}`,
  });
  for (let step = 0; step < 36; step += 1) {
    // oxlint-disable-next-line no-await-in-loop -- one month at a time until the target shows
    if ((await grid.count()) > 0) break;
    // oxlint-disable-next-line no-await-in-loop -- see above
    await page.getByRole('button', { name: 'Previous month' }).click();
  }
  await grid.getByRole('button', { name: dayButton(date) }).click();
  await expect(grid).toBeHidden();
  await page.getByRole('button', { name: /^Count from /u }).click();
  // The chosen day, not the form's own line (which names the old date): only a finished save shows it.
  await expectToast(page, new RegExp(`^Nett starts counting from ${dayWords(date)}$`, 'u'));
}
