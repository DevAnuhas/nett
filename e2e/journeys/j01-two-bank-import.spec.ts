/** J1: import a two-bank synthetic month into an empty ledger; both closings match to the cent,
 *  the inter-bank transfer is paired, every fee is on a fee line. */
import { loadExpected, scenarioPath } from '../../scripts/lib/scenarios/load.ts';
import { addScenarioBanks, createAgentToken, importStatement } from '../support/app.ts';
import { balanceMinor, field, firstList } from '../support/data.ts';
import { expect, test } from '../support/fixtures.ts';
import { callTool, initialize } from '../support/mcp.ts';
import { signIn } from '../support/session.ts';

test('J1 two-bank month reconciles to the cent', async ({ page, makeUser }) => {
  const expected = await loadExpected('two-bank-nov-2026');
  const user = await makeUser('j1');
  await signIn(page, user);
  await addScenarioBanks(page);

  for (const statement of expected.statements) {
    const heading = await importStatement(page, scenarioPath('two-bank-nov-2026', statement.file));
    expect(heading).toBe('Reconciled to the cent');
    await expect(page.getByText(/Verified to 30 Nov/u).first()).toBeVisible();
  }

  const token = await createAgentToken(page, 'j1 reader', 'Read only');
  expect((await initialize(token)).status).toBe(200);
  const accounts = firstList((await callTool(token, 'get_balances')).data);
  const byNumber = (name: string) => accounts.find((a) => a.name === name);
  const combank = expected.statements.find((s) => s.bank === 'combank');
  const sampath = expected.statements.find((s) => s.bank === 'sampath');
  expect(balanceMinor(byNumber('ComBank Savings') ?? {})).toBe(combank?.closingMinor);
  expect(balanceMinor(byNumber('Sampath Savings') ?? {})).toBe(sampath?.closingMinor);
  expect(field(field(byNumber('ComBank Savings'), 'verification'), 'verifiedAsOf')).toBe(combank?.periodEnd);

  // The own transfer is one transaction (paired), not two.
  const [transfer] = expected.ownTransfers;
  if (transfer === undefined) throw new Error('scenario has no own transfer');
  const found = firstList(
    (await callTool(token, 'list_transactions', { search: transfer.from.description })).data,
  ).filter((t) => field(t, 'kind') === 'transfer');
  expect(found).toHaveLength(1);

  // Every fee (separate rows + folded ATM fees) sits on Bank fees.
  const spending = (
    await callTool(token, 'get_spending', {
      from: expected.statements.map((st) => st.periodStart).toSorted()[0],
      to: expected.statements
        .map((st) => st.periodEnd)
        .toSorted()
        .at(-1),
      groupBy: 'category',
      includeProjects: true,
    })
  ).data;
  const fees = firstList(spending).find((g) => g.label === 'Bank fees');
  const feeTotal =
    Object.values(expected.fees.totals).reduce((a, t) => a + t.totalMinor, 0) +
    expected.fees.folded.reduce((a, f) => a + f.feeMinor, 0);
  expect(field(field(fees, 'total'), 'minor')).toBe(feeTotal);
});
