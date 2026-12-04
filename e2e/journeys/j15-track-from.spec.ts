/**
 * J15: nett counts from a chosen day. A statement spanning it records only the rows from that day,
 * opens with the file's own running balance at the end of the day before, reconciles to the cent,
 * and nothing before the start is asked about (scenario two-bank-nov-2026, start 15 Nov).
 */
import { readFile } from 'node:fs/promises';
import { getParser } from '../../packages/core/src/parsers/index.ts';
import { formatMoney } from '../../packages/core/src/money.ts';
import { scenarioPath } from '../../scripts/lib/scenarios/load.ts';
import { addScenarioBanks, importStatement, searchTimeline } from '../support/app.ts';
import { expect, test } from '../support/fixtures.ts';
import { signIn } from '../support/session.ts';
import { chooseTrackFrom } from '../support/track-from.ts';

const START = '2026-11-15';

/** The CSV's running balance at the end of the day before the start, as the ComBank plug-in reads it. */
async function balanceBeforeStart(): Promise<string> {
  const file = scenarioPath('two-bank-nov-2026', 'combank.csv');
  const parsed = getParser('combank')?.parseStatement('combank.csv', new Uint8Array(await readFile(file)));
  if (parsed?.ok !== true) throw new Error('the scenario CSV does not parse');
  const earlier = parsed.statement.rows.filter((r) => r.txnDate < START);
  const minor = earlier.at(-1)?.balance ?? parsed.statement.opening;
  return formatMoney({ minor, currency: 'LKR' });
}

test('J15 a statement is recorded from the start date, opening with the balance the day before', async ({
  page,
  makeUser,
}) => {
  const user = await makeUser('j15');
  await signIn(page, user);
  await addScenarioBanks(page);
  await chooseTrackFrom(page, START);
  expect(await importStatement(page, scenarioPath('two-bank-nov-2026', 'combank.csv'))).toBe(
    'Reconciled to the cent',
  );
  const opening = page.locator('dl').filter({ hasText: 'Opening balance' });
  await expect(opening).toContainText(await balanceBeforeStart());

  // SAMPLE PHARMACY (3 Nov) is before the start: not recorded, so nothing is asked about it.
  await expect(await searchTimeline(page, 'SAMPLE PHARMACY')).toHaveCount(0);
  // K PERERA (23 Nov) is after it: recorded, and asked about.
  const after = await searchTimeline(page, 'K PERERA');
  await expect(after).toHaveCount(1);
  await expect(after).toContainText('Question open');
});
