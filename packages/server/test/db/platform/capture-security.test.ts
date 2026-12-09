/**
 * A bound sender's security message is dropped unstored and counted on the Capture health of the
 * phone that sent it (D-132), so a bank whose alerts trip the filter is never lost silently. A code
 * is not counted: dropping it is what the filter is for (the endpoint drops one before ingest, as
 * the phone does). Through the real endpoint; each test makes its own owner and phones. Synthetic
 * texts only.
 */
import { afterAll, describe, expect, it } from 'vitest';
import { FOOTED_CODES, LOGIN_SMS } from '@nett/core/formats/fixtures/sms.ts';
import { createDevice } from '../../../src/access.ts';
import { bankSmsCapture } from '../../../src/capture.ts';
import { createIngestHandler } from '../../../src/platform/ingest-http.ts';
import { asUser, deleteTestUsers, testSql } from '../helpers.ts';
import type { TestUser } from '../helpers.ts';
import { boundUser } from '../formats/sms-kit.ts';

const NOW = new Date('2026-11-28T08:00:00Z');
const BLOCKED = 'Lanka Sample Bank: your card ending 4321 has been blocked. Call us if this was not you.';

function post(token: string, text: string): Request {
  return new Request('http://localhost/functions/v1/ingest', {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
    body: JSON.stringify({ sender: 'SAMPLEBNK', text, received_at: '2026-11-28T13:20:00+05:30' }),
  });
}

describe('security drops on Capture health', () => {
  const users: TestUser[] = [];
  afterAll(async () => {
    await deleteTestUsers(...users);
  });

  it('counts a bound sender’s security drops on the phone that sent them, never a code', async () => {
    const { user } = await boundUser('capture-security', users);
    const phone = await asUser(user, async (ctx) => createDevice(ctx, 'Sample phone'));
    const quiet = await asUser(user, async (ctx) => createDevice(ctx, 'Sample quiet phone'));
    const handler = createIngestHandler({ sql: testSql(), now: () => NOW });
    const sent = await Promise.all(
      [LOGIN_SMS, BLOCKED, FOOTED_CODES[0]].map(async (text) => {
        const res = await handler(post(phone.token, text));
        const body: unknown = await res.json();
        return [res.status, body];
      }),
    );
    const capture = await asUser(user, async (ctx) => bankSmsCapture(ctx), { now: NOW });
    const counts = Object.fromEntries(capture.devices.map((d) => [d.id, d.securityDroppedCount]));
    expect(sent).toStrictEqual(Array.from({ length: 3 }, () => [202, { status: 'dropped' }]));
    expect(counts).toStrictEqual({ [phone.item.id]: 2, [quiet.item.id]: 0 });
  });
});
