/**
 * J18: Undo voids what was just added (D-070). A spend comes back void with its reason; two cash
 * counts stack their Undos, the later one undoes, and the earlier one is refused because the cash
 * was counted again after it.
 */
import { expectToast, gotoApp, openAccount, searchTimeline, toastSaying } from '../support/app.ts';
import { expect, test } from '../support/fixtures.ts';
import { signIn } from '../support/session.ts';

const KEPT = 'Undo keeps the count in history';

test('J18 Undo voids a spend and a cash count; a count built on is refused', async ({ page, makeUser }) => {
  const user = await makeUser('j18');
  await signIn(page, user);

  // A spend, then Undo: it stays in history as void, with the reason.
  await gotoApp(page, '/');
  await page.getByRole('button', { name: 'Add a payment' }).first().click();
  await page.getByRole('textbox', { name: 'Amount and what for' }).fill('850 j18 lunch');
  await page.getByRole('dialog').getByRole('button', { name: /^Add/u }).click();
  await toastSaying(page, 'Added Rs 850.00, j18 lunch').getByRole('button', { name: 'Undo' }).click();
  await expectToast(page, 'Undone');
  const lunch = await searchTimeline(page, 'j18 lunch');
  await expect(lunch).toHaveCount(1);
  await expect(lunch.first()).toContainText('Void');
  await lunch.first().click();
  await expect(page.getByRole('dialog')).toContainText('Void: added by mistake');

  // Two counts: each closes with its own Undo, and both stay up together.
  await openAccount(page, 'Cash');
  for (const [counted, gap] of [
    ['500', 'Rs 500.00 found'],
    ['300', 'Rs 200.00 untracked'],
  ] as const) {
    await page.getByRole('button', { name: 'Count cash' }).first().click();
    await page.getByRole('textbox', { name: 'Cash you have' }).fill(counted);
    await page.getByRole('button', { name: 'Save count' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Done' }).click();
    await expect(toastSaying(page, `Counted Rs ${counted}.00 · ${gap} · ${KEPT}`)).toHaveCount(1);
  }

  // The later count undoes; the earlier one is refused, because the later count was built on it.
  await toastSaying(page, 'Counted Rs 300.00').getByRole('button', { name: 'Undo' }).click();
  await expectToast(page, 'Undone');
  await toastSaying(page, 'Counted Rs 500.00').getByRole('button', { name: 'Undo' }).click();
  await expectToast(page, "Couldn't undo that");
  await expectToast(page, 'The cash was counted again after it, so it stays.');

  const untracked = await searchTimeline(page, 'Cash, untracked');
  await expect(untracked).toHaveCount(1);
  await expect(untracked.first()).toContainText('Void');
  const found = await searchTimeline(page, 'Cash found');
  await expect(found).toHaveCount(1);
  await expect(found.first()).not.toContainText('Void');
});
