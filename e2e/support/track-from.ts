/** Choosing the first day Nett counts through Settings' DatePickers (no native date input), and Start over. */
import type { Locator, Page } from '@playwright/test';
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

/** Profile's Track from picker, and Start over's first day after the reset (named apart). */
const TRACK_FROM_PICKER = 'Start counting from';
const START_OVER_PICKER = 'After starting over, count from';

/** Picks a day (YYYY-MM-DD) in the DatePicker called `picker` inside `scope`, paging back to its month. */
async function pickStartDay(page: Page, scope: Locator, picker: string, date: string): Promise<void> {
  await scope.getByRole('combobox', { name: picker }).click();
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
}

/** "1 Nov" for a day, as the screens say it (the year only outside this year), as a whole-text pattern. */
export function dayText(date: string): RegExp {
  return new RegExp(`^${dayWords(date)}$`, 'u');
}

/** Sets the start date (YYYY-MM-DD, today or earlier) in Settings › Profile and waits for the save. */
export async function chooseTrackFrom(page: Page, date: string): Promise<void> {
  await gotoApp(page, '/settings');
  const profile = page.getByRole('region', { name: 'Profile' });
  await pickStartDay(page, profile, TRACK_FROM_PICKER, date);
  await profile.getByRole('button', { name: /^Count from /u }).click();
  // The chosen day, not the form's own line (which names the old date): only a finished save shows it.
  await expectToast(page, new RegExp(`^Nett starts counting from ${dayWords(date)}$`, 'u'));
}

/**
 * Start over from Settings: optionally a first day for Nett to count from afterwards, then the
 * typed phrase and the confirm. Returns the sheet's consequence, as it read before the confirm.
 */
export async function startOver(page: Page, day?: string): Promise<string> {
  await gotoApp(page, '/settings');
  const section = page.getByRole('region', { name: 'Start over' });
  if (day !== undefined) {
    await pickStartDay(page, section, START_OVER_PICKER, day);
    await expect(section.getByRole('combobox', { name: START_OVER_PICKER })).toHaveText(dayText(day));
  }
  await section.getByRole('button', { name: 'Start over' }).click();
  const dialog = page.getByRole('alertdialog', { name: 'Start over?' });
  const confirm = dialog.getByRole('button', { name: 'Delete everything and start over' });
  await expect(confirm).toBeDisabled();
  const consequence = (await dialog.getByText(/^Everything listed under Deletes goes/u).textContent()) ?? '';
  await dialog.getByRole('textbox', { name: /to confirm$/u }).fill('start over');
  await confirm.click();
  return consequence;
}
