/**
 * J27: a statement file just under the Server Action's 5 MiB body limit is refused by the picker
 * with clear words before anything is sent, never failing at the action with an unclear error
 * (docs/learned-formats.md §6, the file size). Synthetic bytes only.
 */
import { gotoApp } from '../support/app.ts';
import { expect, test } from '../support/fixtures.ts';
import { signIn } from '../support/session.ts';

/** One byte under the action's body limit (5 MiB): over the picker's 5 MB, with no room for the form. */
const JUST_UNDER_ACTION_LIMIT = 5 * 1024 * 1024 - 1;

test('J27 a file just under 5 MiB is refused with clear words, not a server error', async ({
  page,
  makeUser,
}) => {
  const user = await makeUser('j27');
  await signIn(page, user);
  await gotoApp(page, '/import');
  const input = page.getByLabel('Statement file');
  await expect(input).toBeEnabled({ timeout: 30_000 });
  const header = 'Date,Narration,Debit,Credit,Balance\n';
  const body = Buffer.alloc(JUST_UNDER_ACTION_LIMIT - header.length, 'x');
  await input.setInputFiles({
    name: 'sample-large.csv',
    mimeType: 'text/csv',
    buffer: Buffer.concat([Buffer.from(header), body]),
  });
  await expect(page.getByRole('main')).toContainText(
    'This file is larger than 5 MB. Export one month or one account at a time.',
  );
  await expect(page.getByRole('alertdialog', { name: 'Import this statement?' })).toHaveCount(0);
});
