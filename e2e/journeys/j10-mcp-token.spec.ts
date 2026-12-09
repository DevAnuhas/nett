/** J10: an MCP client connects with a personal access token, reads balances, resolves a question,
 *  and the audit log shows it; revoking the token stops it. The review queue lists groups first
 *  (contracts-5 §A); this journey answers its first single question. */
import { TOOL_SCOPES } from '../../packages/mcp/src/schemas.ts';
import { scenarioPath } from '../../scripts/lib/scenarios/load.ts';
import {
  addScenarioBanks,
  createAgentToken,
  gotoApp,
  importStatement,
  revokeAgentToken,
} from '../support/app.ts';
import { field, firstList } from '../support/data.ts';
import { expect, test } from '../support/fixtures.ts';
import { callTool, initialize, mcpCall } from '../support/mcp.ts';
import { signIn } from '../support/session.ts';

test('J10 PAT reads, resolves, is audited, and stops on revoke', async ({ page, makeUser }) => {
  const user = await makeUser('j10');
  await signIn(page, user);
  await addScenarioBanks(page);
  expect(await importStatement(page, scenarioPath('two-bank-nov-2026', 'combank.csv'))).toBe(
    'Reconciled to the cent',
  );
  const token = await createAgentToken(page, 'j10 agent', 'Read and write');

  expect((await initialize(token)).status).toBe(200);
  const tools = field((await mcpCall(token, 'tools/list')).result, 'tools');
  // Exactly the pinned tool contract, by name: a new tool needs no count edited here, and a server
  // still running an older build (a missed functions deploy) fails on the name it lacks.
  const names = Array.isArray(tools) ? tools.map((tool) => String(field(tool, 'name'))) : [];
  expect(names.toSorted()).toStrictEqual(Object.keys(TOOL_SCOPES).toSorted());
  const balances = await callTool(token, 'get_balances');
  expect(balances.isError).toBe(false);
  const accounts = firstList(field(balances.data, 'accounts'));
  const bank = accounts.find((account) => field(account, 'kind') === 'bank');
  const preview = await callTool(token, 'preview_bank_feed', {
    batchId: crypto.randomUUID(),
    sourceId: crypto.randomUUID(),
    captureId: crypto.randomUUID(),
    accountId: field(bank, 'id'),
    coverage: { from: '2026-11-01', to: '2026-11-02' },
    rows: [
      { occurrenceId: crypto.randomUUID(), state: 'pending', amount: { minor: -1201, currency: 'LKR' } },
    ],
  });
  expect(preview).toMatchObject({
    isError: false,
    data: { status: 'preview', rows: [{ action: 'hold', reason: 'pending' }] },
  });

  const queue = (await callTool(token, 'get_review_queue')).data;
  expect(Array.isArray(field(queue, 'groups'))).toBe(true);
  const [question] = firstList(field(queue, 'singles'));
  const options = field(question, 'options');
  const best = field(question, 'bestOptionId');
  expect(Array.isArray(options)).toBe(true);
  const resolved = await callTool(token, 'resolve_question', {
    questionId: field(question, 'id'),
    optionId: best,
  });
  expect(resolved.isError).toBe(false);

  await gotoApp(page, '/settings');
  // Each row carries its audited action as data-action; the visible text is plain words only (D-045).
  const log = page.getByRole('region', { name: 'Activity log' });
  await expect(log.locator('[data-action="mcp.get_balances"]').first()).toBeVisible();
  await expect(log.locator('[data-action="mcp.resolve_question"]').first()).toBeVisible();
  await expect(log).not.toContainText('mcp.');

  await revokeAgentToken(page, 'j10 agent');
  // Its only token gone, focus is on the section's heading, not lost on the page (D-115).
  await expect(page.getByRole('heading', { name: 'Agents', level: 2 })).toBeFocused();
  const denied = await mcpCall(token, 'tools/call', { name: 'get_balances', arguments: {} });
  expect(denied.status).toBe(401);
  expect(denied.wwwAuthenticate).toContain('resource_metadata');
});
