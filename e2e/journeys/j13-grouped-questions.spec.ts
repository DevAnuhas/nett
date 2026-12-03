/** J13: a four-month history raises grouped questions; one answer per merchant files its whole
 *  group and saves a rule, only the singles stay open, and progress reads all taught (contracts-5
 *  §A, §C; scenario history-aug-nov-2026). */
import { loadExpected, scenarioPath } from '../../scripts/lib/scenarios/load.ts';
import { addScenarioBanks, expectToast, gotoApp, importStatement, searchTimeline } from '../support/app.ts';
import { expect, test } from '../support/fixtures.ts';
import { signIn } from '../support/session.ts';

test('J13 one answer per merchant files a four-month history', async ({ page, makeUser }) => {
  const expected = await loadExpected('history-aug-nov-2026');
  const plan = expected.questionGroups;
  if (plan === null) throw new Error('history-aug-nov-2026 lists no question groups');
  const { groups, singles } = plan;

  const user = await makeUser('j13');
  await signIn(page, user);
  await addScenarioBanks(page);
  expect(await importStatement(page, scenarioPath('history-aug-nov-2026', 'combank.csv'))).toBe(
    'Reconciled to the cent',
  );

  await gotoApp(page, '/questions');
  const progress = (taught: number) =>
    page.getByRole('heading', { name: `Teach nett: ${taught} of ${groups.length} merchants` });
  await expect(progress(0)).toBeVisible();
  for (const group of groups) {
    const card = page
      .getByRole('article')
      .filter({ hasText: group.label })
      .filter({ hasText: `${group.count} times` });
    await expect(card).toHaveCount(1);
    await card.getByRole('button').first().click(); // the best guess: one tap files the group
    await expectToast(page, new RegExp(`^Filed ${group.count}$`, 'u'));
  }
  // The last answer refreshes the page, which then has no groups and no progress from the server:
  // the heading must still say all taught once that refresh has landed (D-053).
  await page.waitForLoadState('networkidle');
  await expect(progress(groups.length)).toBeVisible();

  // Every grouped transaction is filed: none still asks a question.
  for (const group of groups) {
    const items = await searchTimeline(page, group.label);
    await expect(items).toHaveCount(group.count);
    await expect(items.filter({ hasText: 'Question open' })).toHaveCount(0);
  }

  // Only the singles are left, one at a time.
  await gotoApp(page, '/questions');
  for (const group of groups) {
    await expect(page.getByRole('article').filter({ hasText: `${group.count} times` })).toHaveCount(0);
  }
  const oneByOne = page.getByRole('region', { name: 'One at a time' });
  await expect(oneByOne).toContainText(`Question 1 of ${singles.length}`);
  await expect(oneByOne.getByRole('article')).toContainText(
    new RegExp(singles.map((s) => s.label).join('|'), 'u'),
  );
});
