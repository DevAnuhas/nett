/** J2: a card-purchase SMS posted by the Shortcut endpoint appears as estimated within a minute;
 *  the next statement import confirms it without a duplicate. */
import { loadExpected, loadSms, scenarioPath } from '../../scripts/lib/scenarios/load.ts';
import { addScenarioBanks, createDeviceToken, importStatement, searchTimeline } from '../support/app.ts';
import { expect, test } from '../support/fixtures.ts';
import { postSms } from '../support/ingest.ts';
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
  const res = await postSms(deviceToken, {
    text: message.text,
    sender: message.sender,
    received_at: message.received_at,
  });
  expect(res.status).toBe(202);
  const merchant = match.row.description.replace(/^PURCHASE\s+/u, '');
  await expect(async () => {
    const items = await searchTimeline(page, merchant);
    await expect(items).toHaveCount(1);
  }).toPass({ timeout: 60_000 });
  expect(Date.now() - started).toBeLessThan(60_000);
  await expect((await searchTimeline(page, merchant)).first()).toContainText(/estimated|≈/iu);

  expect(await importStatement(page, scenarioPath('two-bank-nov-2026', 'combank.csv'))).toBe(
    'Reconciled to the cent',
  );
  const after = await searchTimeline(page, merchant);
  await expect(after).toHaveCount(1);
  await expect(after.first()).not.toContainText(/estimated|≈/iu);
});
