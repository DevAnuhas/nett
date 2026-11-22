/** J4: an ATM withdrawal fills the cash wallet; a weekly cash count posts the gap. */
import { formatMoney } from '../../packages/core/src/money.ts';
import { loadExpected, loadSms } from '../../scripts/lib/scenarios/load.ts';
import { addScenarioBanks, createDeviceToken, gotoApp, openAccount, searchTimeline } from '../support/app.ts';
import { expect, test } from '../support/fixtures.ts';
import { forwardSms } from '../support/ingest.ts';
import { signIn } from '../support/session.ts';

test('J4 ATM fills cash; a cash count posts the gap', async ({ page, makeUser }) => {
  const expected = await loadExpected('two-bank-nov-2026');
  const sms = await loadSms('two-bank-nov-2026');
  const atm = expected.atmWithdrawals.find((a) => a.sms !== null && a.row.file === 'combank.csv');
  const message = atm?.sms === null || atm?.sms === undefined ? undefined : sms[atm.sms.index];
  if (atm === undefined || message === undefined) throw new Error('scenario has no ComBank ATM SMS');

  const user = await makeUser('j4');
  await signIn(page, user);
  await addScenarioBanks(page);
  const token = await createDeviceToken(page, 'j4 iPhone');
  expect(
    (
      await forwardSms(token, {
        text: message.text,
        sender: message.sender,
        received_at: message.received_at,
      })
    ).status,
  ).toBe(202);

  const cash = formatMoney({ minor: atm.cashMinor, currency: 'LKR' });
  await gotoApp(page, '/');
  await expect(
    page
      .getByRole('link', { name: 'Cash' })
      .or(page.getByRole('button', { name: 'Cash' }))
      .first(),
  ).toContainText(cash);

  const counted = atm.cashMinor - 120_000; // Rs 1,200.00 spent without telling Nett
  await openAccount(page, 'Cash');
  await page.getByRole('button', { name: 'Count cash' }).first().click();
  await page
    .getByRole('textbox', { name: 'Cash you have' })
    .fill(formatMoney({ minor: counted, currency: 'LKR' }, { sign: 'never' }).replace('Rs ', ''));
  await page.getByRole('button', { name: 'Save count' }).click();
  // The sheet turns into the result (expected / counted / gap) once the count is saved.
  await expect(page.getByRole('dialog')).toContainText('1,200.00');
  const gap = await searchTimeline(page, 'Cash, untracked');
  await expect(gap).toHaveCount(1);
  await expect(gap.first()).toContainText('1,200.00');
});
