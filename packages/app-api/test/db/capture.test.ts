import { afterAll, describe, expect, it } from 'vitest';
import { createDevice, revokeDevice } from '@nett/server/access.ts';
import { captureFormatCounts } from '@nett/server/capture.ts';
import { asUser, createTestUser, deleteTestUsers, testSql } from '../../../server/test/db/helpers.ts';
import type { TestUser } from '../../../server/test/db/helpers.ts';
import { appApi, buildRequest } from './kit.ts';

const CAPTURE_AT = '2026-11-03T09:00:00.000Z';
const TEST_AT = '2026-11-03T09:30:00.000Z';

async function recordCaptures(owner: TestUser, deviceId: string): Promise<void> {
  await asUser(owner, async ({ tx }) => {
    await tx`
      insert into nett.originals (kind, fingerprint, body, received_at, via, device_id, status, parse, created_at)
      values
        ('sms', ${crypto.randomUUID()}, 'Synthetic capture', ${CAPTURE_AT}, 'shortcut', ${deviceId},
         'parsed', '{"result":"payment","parser":"combank"}', ${CAPTURE_AT}),
        ('sms', ${crypto.randomUUID()}, 'Synthetic unknown format', ${TEST_AT}, 'shortcut', ${deviceId},
         'ignored', '{"result":"unrecognised","parser":"combank","captureShape":"amount_date"}', ${TEST_AT})`;
    await tx`
      insert into nett.audit_log (actor_type, actor_id, action, outcome, at)
      values ('device', ${deviceId}, 'ingest.test', 'ok', ${TEST_AT})`;
    // A bound sender's security message and a code, both dropped: only the first is counted (D-132).
    await tx`
      insert into nett.audit_log (actor_type, actor_id, action, outcome, at, detail)
      values
        ('device', ${deviceId}, 'ingest.sms', 'ok', ${TEST_AT}, '{"result":"dropped","outcome":"security"}'),
        ('device', ${deviceId}, 'ingest.sms', 'ok', ${TEST_AT}, '{"result":"dropped","outcome":"otp"}')`;
  });
}

describe('capture health for Bank SMS', () => {
  const users: TestUser[] = [];

  afterAll(async () => {
    await deleteTestUsers(...users);
  });

  it('separates recognised captures, test events, unknown formats and security drops without exposing originals or tokens', async () => {
    const owner = await createTestUser('capture-owner');
    const other = await createTestUser('capture-other');
    users.push(owner, other);
    const api = await appApi();
    const connected = await asUser(owner, async (ctx) => createDevice(ctx, 'Sample iPhone'));
    const retired = await asUser(owner, async (ctx) => createDevice(ctx, 'Retired iPhone'));
    await asUser(owner, async (ctx) => revokeDevice(ctx, retired.item.id));
    await recordCaptures(owner, connected.item.id);
    const [mine, theirs, signedOut] = await Promise.all([
      api.call(owner, 'GET', '/v1/capture'),
      api.call(other, 'GET', '/v1/capture'),
      api.handler(buildRequest(null, 'GET', '/v1/capture')),
    ]);
    expect([mine.status, theirs.status, signedOut.status]).toStrictEqual([200, 200, 401]);
    expect(mine.body).toStrictEqual({
      devices: [
        {
          id: connected.item.id,
          name: 'Sample iPhone',
          status: 'received',
          lastCaptureAt: CAPTURE_AT,
          lastTestAt: TEST_AT,
          unrecognisedCount: 1,
          securityDroppedCount: 1,
        },
        {
          id: retired.item.id,
          name: 'Retired iPhone',
          status: 'revoked',
          lastCaptureAt: null,
          lastTestAt: null,
          unrecognisedCount: 0,
          securityDroppedCount: 0,
        },
      ],
      lastCaptureAt: CAPTURE_AT,
      lastTestAt: TEST_AT,
    });
    expect(theirs.body).toStrictEqual({ devices: [], lastCaptureAt: null, lastTestAt: null });
  });

  it('gives an operator only counts and hides the aggregate from an ordinary owner', async () => {
    const operator = await createTestUser('capture-operator');
    const owner = await createTestUser('capture-format-owner');
    users.push(operator, owner);
    await testSql()`insert into nett.admins (user_id) values (${operator.userId})`;
    const device = await asUser(owner, async (ctx) => createDevice(ctx, 'Sample format phone'));
    await asUser(owner, async ({ tx }) => {
      await tx`insert into nett.originals (kind, fingerprint, body, received_at, via, device_id, status, parse, created_at)
        values ('sms', ${crypto.randomUUID()}, 'Synthetic unknown bank format', '2040-02-03T19:00Z', 'shortcut',
          ${device.item.id}, 'ignored', '{"result":"unrecognised","parser":"combank","captureShape":"unlabelled"}', '2040-02-03T19:00Z')`;
    });
    const now = new Date('2040-02-04T01:00:00Z');
    await expect(asUser(owner, captureFormatCounts, { now })).rejects.toMatchObject({ code: 'not_found' });
    await expect(asUser(operator, captureFormatCounts, { now })).resolves.toStrictEqual([
      { day: '2040-02-04', bank: 'combank', shape: 'unlabelled', messages: 1 },
    ]);
  });
});
