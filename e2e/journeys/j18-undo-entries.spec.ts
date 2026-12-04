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
  const add = page.getByRole('dialog', { name: 'Add a payment' });
  await add.getByRole('textbox', { name: 'Amount and what for' }).fill('850 j18 lunch');
  await add.getByRole('button', { name: 'Add Rs 850.00 spend' }).click();
  await toastSaying(page, 'Added Rs 850.00, j18 lunch').getByRole('button', { name: 'Undo' }).click();
  await expectToast(page, 'Undone');
  await expect(await searchTimeline(page, 'j18 lunch')).toHaveCount(0);
  const lunch = await searchTimeline(page, 'j18 lunch', 'void');
  await expect(lunch).toHaveCount(1);
  await lunch.first().click();
  await expect(page.getByRole('dialog').filter({ hasText: 'Void: added by mistake' })).toBeVisible();

  // Two counts: each closes with its own Undo, and both stay up together.
  await openAccount(page, 'Cash');
  for (const [counted, gap] of [
    ['500', 'Rs 500.00 found'],
    ['300', 'Rs 200.00 untracked'],
  ] as const) {
    await page.getByRole('button', { name: 'Count cash' }).first().click();
    await page.getByRole('textbox', { name: 'Cash you have' }).fill(counted);
    await page.getByRole('button', { name: 'Save count' }).click();
    await page.getByRole('dialog', { name: 'Count cash' }).getByRole('button', { name: 'Done' }).click();
    await expect(toastSaying(page, `Counted Rs ${counted}.00 · ${gap} · ${KEPT}`)).toHaveCount(1);
  }

  // The later count undoes; the earlier one is refused, because the later count was built on it.
  await toastSaying(page, 'Counted Rs 300.00').getByRole('button', { name: 'Undo' }).click();
  // Kept, not cleared: the earlier count's toast (10 s) stays up only while the pointer is over the
  // stack, and clearing "Undone" first could take the pointer off it long enough for that toast to
  // close (the 5 Dec gate's mobile run). The next tap is inside the same stack, so nothing is covered.
  await expectToast(page, 'Undone', { keep: true });
  await toastSaying(page, 'Counted Rs 500.00').getByRole('button', { name: 'Undo' }).click();
  // One toast: the refusal, and why underneath it.
  await expectToast(page, "Couldn't undo that", { keep: true });
  await expectToast(page, 'The cash was counted again after it, so it stays.');

  await expect(await searchTimeline(page, 'Cash, untracked', 'void')).toHaveCount(1);
  await expect(await searchTimeline(page, 'Cash, untracked')).toHaveCount(0);
  await expect(await searchTimeline(page, 'Cash found')).toHaveCount(1);
});
