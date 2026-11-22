/** J2: a card-purchase SMS posted by the Shortcut endpoint appears as estimated within a minute;
 *  the next statement import confirms it without a duplicate. */
import { formatPlain } from '../../packages/core/src/money.ts';
import { loadExpected, loadSms, scenarioPath } from '../../scripts/lib/scenarios/load.ts';
import { addScenarioBanks, createDeviceToken, importStatement, searchTimeline } from '../support/app.ts';
import { expect, test } from '../support/fixtures.ts';
import { forwardSms } from '../support/ingest.ts';
import { signIn } from '../support/session.ts';

test('J2 SMS estimate is confirmed by the statement, no duplicate', async ({ page, makeUser }) => {
  const expected = await loadExpected('two-bank-nov-2026');
  const sms = await loadSms('two-bank-nov-2026');
  const match = expected.smsMatches.find((m) => m.row.file === 'combank.csv');
  if (match === undefined) throw new Error('scenario has no ComBank SMS match');
  const message = sms[match.sms.index];
  if (message === undefined) throw new Error('missing SMS');

  const user = await makeUser('j2');
  await signIn(page, user);
  await addScenarioBanks(page);
  const deviceToken = await createDeviceToken(page, 'j2 iPhone');

  const started = Date.now();
  const res = await forwardSms(deviceToken, {
    text: message.text,
    sender: message.sender,
    received_at: message.received_at,
  });
  expect(res.status).toBe(202);
  const merchant = match.row.description.replace(/^PURCHASE\s+/u, '');
  // The merchant has other purchases this month; this journey follows the one the SMS reported.
  const amount = formatPlain(Math.abs(match.row.amountMinor), 'LKR');
  const thisPurchase = async () => (await searchTimeline(page, merchant)).filter({ hasText: amount });
  await expect(async () => {
    await expect(await thisPurchase()).toHaveCount(1);
  }).toPass({ timeout: 60_000 });
  expect(Date.now() - started).toBeLessThan(60_000);
  await expect((await thisPurchase()).first()).toContainText(/estimated|≈/iu);

  expect(await importStatement(page, scenarioPath('two-bank-nov-2026', 'combank.csv'))).toBe(
    'Reconciled to the cent',
  );
  const after = await thisPurchase();
  await expect(after).toHaveCount(1);
  await expect(after.first()).not.toContainText(/estimated|≈/iu);
});
