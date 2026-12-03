/** J7: income lands; the savings transfer is proposed, confirmed, and Safe to spend resets. */
import { scenarioPath } from '../../scripts/lib/scenarios/load.ts';
import { addScenarioBanks, createAgentToken, expectToast, gotoApp, importStatement } from '../support/app.ts';
import { firstList } from '../support/data.ts';
import { expect, test } from '../support/fixtures.ts';
import { callTool } from '../support/mcp.ts';
import { signIn } from '../support/session.ts';

test('J7 payday proposes savings first, then Safe to spend resets', async ({ page, makeUser }) => {
  const user = await makeUser('j7');
  await signIn(page, user);
  await addScenarioBanks(page);
  const agent = await createAgentToken(page, 'j7 planner', 'Read and write');
  const accounts = firstList((await callTool(agent, 'get_balances')).data);
  const id = (name: string) => String(accounts.find((a) => a.name === name)?.id);
  expect(
    (
      await callTool(agent, 'set_plan', {
        section: 'income',
        name: 'Salary',
        isSalary: true,
        payerPattern: 'ACME',
      })
    ).isError,
  ).toBe(false);
  expect(
    (
      await callTool(agent, 'set_plan', {
        section: 'savings',
        mode: 'percent',
        value: 2000,
        fromAccountId: id('ComBank Savings'),
        toAccountId: id('Sampath Savings'),
      })
    ).isError,
  ).toBe(false);

  await gotoApp(page, '/');
  const hero = page.getByRole('heading', { name: 'Safe to spend today' });
  await expect(hero).toBeVisible();
  const before = await page.getByRole('main').textContent();

  expect(await importStatement(page, scenarioPath('two-bank-nov-2026', 'combank.csv'))).toBe(
    'Reconciled to the cent',
  );
  await gotoApp(page, '/questions');
  const card = page
    .getByRole('article')
    .filter({ hasText: /savings|payday/iu })
    .first();
  await expect(card).toBeVisible();
  await card.getByRole('button').first().click(); // best guess first: move the proposed savings
  await expectToast(page, /^(?:Saved as a rule|Answered: )/u);

  await gotoApp(page, '/');
  await expect(hero).toBeVisible();
  const after = await page.getByRole('main').textContent();
  expect(after).not.toBe(before);
  // The hero names the run to the next payday: "Rs 190,132 left · 22 days to 24 Dec" (D-039).
  await expect(page.getByRole('region', { name: 'Safe to spend today' })).toContainText(
    /\d+ days? to \d{1,2} [A-Z][a-z]{2}|ends today/u,
  );
});
