/**
 * Review probe (security/money review): the ingest rate limit (30/min/device) counts committed
 * audit rows, then runs the call, then writes the audit row. Requests that arrive together all see
 * the same count, so a burst is never limited. Production runs many edge isolates, each with its
 * own connection; a 20-connection pool stands in for them here.
 */
import { afterAll, describe, expect, it } from 'vitest';
import { createDevice } from '../../../src/access.ts';
import type { IngestSmsInput, IngestSmsResult } from '../../../src/contracts.ts';
import { createDb } from '../../../src/db.ts';
import type { Ctx } from '../../../src/db.ts';
import { INGEST_LIMITS, createIngestHandler } from '../../../src/platform/ingest-http.ts';
import { sha256Hex } from '../../../src/platform/tokens.ts';
import { TEST_DATABASE_URL, asUser, createTestUser, deleteTestUsers } from '../helpers.ts';
import type { TestUser } from '../helpers.ts';

async function storingIngest(ctx: Ctx, input: IngestSmsInput): Promise<IngestSmsResult> {
  const fingerprint = await sha256Hex(`${input.sender}|${input.text}|${input.receivedAt}`);
  const rows = await ctx.tx<{ id: string }[]>`
    insert into nett.originals (kind, fingerprint, sender, body, received_at, via, device_id)
    values ('sms', ${fingerprint}, ${input.sender}, ${input.text}, ${input.receivedAt}, ${input.via}, ${input.deviceId ?? null})
    on conflict (owner_id, fingerprint) do nothing returning id`;
  return rows[0] === undefined
    ? { status: 'duplicate' }
    : { status: 'accepted', detail: { originalId: rows[0].id, outcome: 'ignored' } };
}

describe('review: ingest rate limit under a burst', () => {
  const users: TestUser[] = [];
  const wide = createDb(TEST_DATABASE_URL, { max: 20 });
  afterAll(async () => {
    await deleteTestUsers(...users);
    await wide.end({ timeout: 5 });
  });

  it(`accepts at most ${INGEST_LIMITS.perDevicePerMinute} calls a minute from one device`, async () => {
    const user = await createTestUser('rev-rate');
    users.push(user);
    const { token } = await asUser(user, async (ctx) => createDevice(ctx, 'Burst phone'));
    const now = new Date();
    const handler = createIngestHandler({ sql: wide, ingestSms: storingIngest, now: () => now });
    const received = new Date(now.getTime() - 60_000).toISOString();
    const responses = await Promise.all(
      Array.from({ length: 80 }, async (_, i) =>
        handler(
          new Request('http://localhost/functions/v1/ingest', {
            method: 'POST',
            headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
            body: JSON.stringify({ text: `burst message ${i}`, sender: 'EXAMPLEAPP', received_at: received }),
          }),
        ),
      ),
    );
    const accepted = responses.filter((r) => r.status === 202).length;
    expect(accepted).toBeLessThanOrEqual(INGEST_LIMITS.perDevicePerMinute);
  });
});
