/** J6: a bill photo attached through MCP becomes an entry and joins the card line when it arrives. */
import { loadExpected, loadSms } from '../../scripts/lib/scenarios/load.ts';
import { addScenarioBanks, createAgentToken, createDeviceToken, searchTimeline } from '../support/app.ts';
import { expect, test } from '../support/fixtures.ts';
import { forwardSms } from '../support/ingest.ts';
import { callTool } from '../support/mcp.ts';
import { signIn } from '../support/session.ts';

// 1×1 PNG, synthetic.
const PNG_1X1 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';

test('J6 receipt via MCP is joined by the card SMS, no duplicate', async ({ page, makeUser }) => {
  const expected = await loadExpected('two-bank-nov-2026');
  const sms = await loadSms('two-bank-nov-2026');
  const match = expected.smsMatches.find(
    (m) => m.row.file === 'combank.csv' && m.row.description.startsWith('PURCHASE'),
  );
  const message = match === undefined ? undefined : sms[match.sms.index];
  if (match === undefined || message === undefined) throw new Error('no ComBank purchase SMS');
  const merchant = match.row.description.replace(/^PURCHASE\s+/u, '');

  const user = await makeUser('j6');
  await signIn(page, user);
  await addScenarioBanks(page);
  const agent = await createAgentToken(page, 'j6 agent', 'Read and write');
  const attached = await callTool(agent, 'attach_receipt', {
    imageBase64: PNG_1X1,
    mimeType: 'image/png',
    extracted: {
      merchant,
      date: message.received_at.slice(0, 10),
      total: { minor: -match.row.amountMinor, currency: 'LKR' },
    },
  });
  expect(attached.isError).toBe(false);
  await expect(await searchTimeline(page, merchant)).toHaveCount(1);

  const device = await createDeviceToken(page, 'j6 iPhone');
  expect(
    (
      await forwardSms(device, {
        text: message.text,
        sender: message.sender,
        received_at: message.received_at,
      })
    ).status,
  ).toBe(202);
  const items = await searchTimeline(page, merchant);
  await expect(items).toHaveCount(1);
  await items.first().click();
  const sheet = page.getByRole('dialog');
  await expect(sheet).toContainText(message.text.slice(0, 40));
  await expect(sheet.getByRole('img')).toBeVisible();
});
