/**
 * The Shortcut's test alert (docs/shortcut.md): recognised after the token check and the rate
 * limit, answered 202 { status: 'test' }, the device marked as heard from (the live check turns
 * green), audited as ingest.test, and nothing else stored: no original, no transaction.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { SHORTCUT_TEST_ALERT } from '@nett/core/parsers/shortcut.ts';
import { createDevice, listDevices } from '../../../src/access.ts';
import type { IngestSmsInput, IngestSmsResult } from '../../../src/contracts.ts';
import { one } from '../../../src/db.ts';
import type { Ctx } from '../../../src/db.ts';
import { INGEST_LIMITS, createIngestHandler } from '../../../src/platform/ingest-http.ts';
import { createBank } from '../engine/helpers.ts';
import { asUser, createTestUser, deleteTestUsers, testSql } from '../helpers.ts';
import type { TestUser } from '../helpers.ts';

const NOW = new Date('2026-11-17T09:10:30Z');

function post(token: string, sender = '', text = SHORTCUT_TEST_ALERT): Request {
  return new Request('http://localhost/functions/v1/ingest', {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
    body: JSON.stringify({ text, sender, received_at: NOW.toISOString() }),
  });
}

async function countsOf(user: TestUser): Promise<{ originals: number; transactions: number }> {
  const [row] = await testSql()<{ originals: number; transactions: number }[]>`
    select (select count(*)::integer from nett.originals where owner_id = ${user.userId}) as originals,
           (select count(*)::integer from nett.transactions where owner_id = ${user.userId}) as transactions`;
  return row ?? { originals: -1, transactions: -1 };
}

/** What the Shortcut guide's live check asks: has this device been heard from since `since`? */
async function heardSince(user: TestUser, deviceId: string, since: Date): Promise<boolean> {
  const devices = await asUser(user, async (ctx) => listDevices(ctx));
  const lastUsedAt = devices.find((d) => d.id === deviceId)?.lastUsedAt ?? null;
  return lastUsedAt !== null && Date.parse(lastUsedAt) >= since.getTime();
}

async function auditOf(user: TestUser, deviceId: string) {
  const rows = await testSql()<{ action: string; outcome: string; detail: Record<string, unknown> }[]>`
    select action, outcome, detail from nett.audit_log
    where owner_id = ${user.userId} and actor_id = ${deviceId} order by id`;
  return [...rows];
}

describe('the Shortcut test alert', () => {
  let user: TestUser;

  beforeAll(async () => {
    user = await createTestUser('ingest-test-alert');
    // A ComBank account: the test alert is in ComBank's format and must still never be stored.
    await createBank(user, {
      name: 'ComBank',
      bankCode: 'combank',
      aliases: [{ kind: 'card_last4', value: '0000' }],
    });
  });

  afterAll(async () => {
    vi.restoreAllMocks();
    await deleteTestUsers(user);
  });

  it('answers test, marks the device heard, audits ingest.test and stores nothing', async () => {
    const device = await asUser(user, async (ctx) => createDevice(ctx, 'Test alert phone'));
    const ingestSms = vi.fn<(ctx: Ctx, input: IngestSmsInput) => Promise<IngestSmsResult>>();
    const handler = createIngestHandler({ sql: testSql(), ingestSms, now: () => NOW });
    const before = await countsOf(user);
    const since = one(await testSql()<{ now: Date }[]>`select now()`).now;
    const res = await handler(post(device.token, 'Mum'));
    expect({
      response: [res.status, await res.text()],
      passedOn: ingestSms.mock.calls.length,
      counts: await countsOf(user),
      heard: await heardSince(user, device.item.id, since),
    }).toStrictEqual({ response: [202, '{"status":"test"}'], passedOn: 0, counts: before, heard: true });
    const audit = await auditOf(user, device.item.id);
    expect(audit).toStrictEqual([{ action: 'ingest.test', outcome: 'ok', detail: { via: 'shortcut' } }]);
  });

  it('comes after the token check: an unknown token gets 401 and nothing is audited', async () => {
    const handler = createIngestHandler({ sql: testSql(), now: () => NOW });
    const res = await handler(post(`nett_dev_${'T'.repeat(32)}`));
    expect([res.status, await res.text()]).toStrictEqual([401, '{"error":"unauthorized"}']);
    const rows = await testSql()`
      select 1 from nett.audit_log where owner_id = ${user.userId} and action = 'ingest.test' and actor_id is null`;
    expect(rows).toHaveLength(0);
  });

  it('drops a one-time code carrying the test marker before counting a successful test', async () => {
    const device = await asUser(user, async (ctx) => createDevice(ctx, 'Marker test phone'));
    const handler = createIngestHandler({ sql: testSql(), now: () => NOW });
    const res = await handler(post(device.token, 'COMBANK', 'Nett-test. Your OTP is 000000.'));
    expect([res.status, await res.json()]).toStrictEqual([202, { status: 'dropped' }]);
    await expect(auditOf(user, device.item.id)).resolves.toStrictEqual([
      {
        action: 'ingest.sms',
        outcome: 'ok',
        detail: { result: 'dropped', outcome: 'otp', sender: 'COMBANK', via: 'shortcut' },
      },
    ]);
    await expect(countsOf(user)).resolves.toStrictEqual({ originals: 0, transactions: 0 });
  });

  it('comes after the rate limit: a device over its limit gets 429, not test', async () => {
    const device = await asUser(user, async (ctx) => createDevice(ctx, 'Busy test phone'));
    const handler = createIngestHandler({ sql: testSql(), now: () => NOW });
    const statuses: number[] = [];
    for (let i = 0; i <= INGEST_LIMITS.perDevicePerMinute; i += 1) {
      // oxlint-disable-next-line no-await-in-loop -- the limit is about calls in sequence
      const res = await handler(post(device.token));
      statuses.push(res.status);
    }
    expect(statuses).toStrictEqual([
      ...Array.from({ length: INGEST_LIMITS.perDevicePerMinute }, () => 202),
      429,
    ]);
    const audit = await auditOf(user, device.item.id);
    expect(audit.map((a) => [a.action, a.outcome])).toStrictEqual([
      ...Array.from({ length: INGEST_LIMITS.perDevicePerMinute }, () => ['ingest.test', 'ok']),
      ['ingest.sms', 'denied'],
    ]);
    await expect(countsOf(user)).resolves.toMatchObject({ originals: 0, transactions: 0 });
  });
});
