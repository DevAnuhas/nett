/** J8: a second user sees none of the first user's data (UI, API, MCP). */
import { loadSms, scenarioPath } from '../../scripts/lib/scenarios/load.ts';
import {
  addScenarioBanks,
  createAgentToken,
  createDeviceToken,
  gotoApp,
  importStatement,
  searchTimeline,
} from '../support/app.ts';
import { firstList } from '../support/data.ts';
import { e2eEnv } from '../support/env.ts';
import { expect, test } from '../support/fixtures.ts';
import { forwardSms } from '../support/ingest.ts';
import { callTool } from '../support/mcp.ts';
import { signIn } from '../support/session.ts';

test('J8 a second user sees none of the first user’s data', async ({ browser, makeUser }) => {
  const alice = await makeUser('j8a');
  const bob = await makeUser('j8b');
  const a = await (await browser.newContext()).newPage();
  const b = await (await browser.newContext()).newPage();

  await signIn(a, alice);
  await addScenarioBanks(a);
  expect(await importStatement(a, scenarioPath('two-bank-nov-2026', 'combank.csv'))).toBe(
    'Reconciled to the cent',
  );
  const aliceAgent = await createAgentToken(a, 'alice agent', 'Read only');
  const aliceAccounts = firstList((await callTool(aliceAgent, 'get_balances')).data);
  const aliceTxns = firstList((await callTool(aliceAgent, 'list_transactions', { limit: 5 })).data);
  expect(aliceTxns.length).toBeGreaterThan(0);

  // UI
  await signIn(b, bob);
  await gotoApp(b, '/');
  await expect(b.getByText('ComBank Savings')).toHaveCount(0);
  await expect(await searchTimeline(b, 'SAMPLE')).toHaveCount(0);

  // MCP
  const bobAgent = await createAgentToken(b, 'bob agent', 'Read only');
  const bobAccounts = firstList((await callTool(bobAgent, 'get_balances')).data);
  expect(bobAccounts.map((x) => x.id)).not.toContain(aliceAccounts[0]?.id);
  const probe = await callTool(bobAgent, 'list_transactions', {
    accountId: aliceAccounts.find((x) => x.name === 'ComBank Savings')?.id,
  });
  expect(probe.isError || firstList(probe.data).length === 0).toBe(true);

  // Ingest: Bob's device writes only into Bob's ledger.
  const sms = (await loadSms('two-bank-nov-2026')).find(
    (m) => m.sender === 'COMBANK' && m.text.includes('Purchase at'),
  );
  if (sms === undefined) throw new Error('no ComBank purchase SMS');
  // count() does not wait: read Alice's list only once it has rendered (her import has SAMPLE rows).
  const aliceBefore = await searchTimeline(a, 'SAMPLE');
  await expect(aliceBefore.first()).toBeVisible();
  const before = await aliceBefore.count();
  const bobDevice = await createDeviceToken(b, 'bob iPhone');
  expect(
    (await forwardSms(bobDevice, { text: sms.text, sender: sms.sender, received_at: sms.received_at }))
      .status,
  ).toBe(202);
  await expect(await searchTimeline(a, 'SAMPLE')).toHaveCount(before);

  // REST: the `nett` schema is not exposed through the Data API at all.
  const key = process.env.E2E_SUPABASE_PUBLISHABLE_KEY;
  if (key !== undefined) {
    const res = await fetch(`${e2eEnv.supabaseUrl}/rest/v1/accounts?select=*`, {
      headers: { apikey: key, 'accept-profile': 'nett' },
    });
    expect([401, 404, 406]).toContain(res.status);
  }
});
