/**
 * The ingest endpoint over real Request/Response objects (ARCHITECTURE.md §8.2): auth, limits,
 * OTP dropped before any DB work, rate limit, audit without SMS text, responses without ledger
 * data, and a device token only ever writing into its own owner (J8).
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createDevice, revokeDevice } from '../../../src/access.ts';
import type { IngestSmsInput, IngestSmsResult } from '../../../src/contracts.ts';
import type { Ctx } from '../../../src/db.ts';
import { NettError } from '../../../src/errors.ts';
import { INGEST_LIMITS, createIngestHandler } from '../../../src/platform/ingest-http.ts';
import { sha256Hex } from '../../../src/platform/tokens.ts';
import { asUser, createTestUser, deleteTestUsers, testSql } from '../helpers.ts';
import type { TestUser } from '../helpers.ts';

const NOW = new Date('2026-11-17T09:10:00Z');
const SMS = {
  text: 'Dear Cardholder, Purchase at SAMPLE CAFE COLOMBO 05 LK for LKR 850.00 on 17/11/26 02:34 PM has been authorised on your debit card ending #1234.',
  sender: 'COMBANK',
  received_at: '2026-11-17T14:36:02+05:30',
};
const OTP_TEXT = 'Please use the following OTP: 000000 to complete your Interactive Statement login.';

/** A stand-in for ingest.ingestSms that stores the original through RLS, like the real one. */
async function storingIngest(ctx: Ctx, input: IngestSmsInput): Promise<IngestSmsResult> {
  const fingerprint = await sha256Hex(`${input.sender}|${input.text}|${input.receivedAt}`);
  const rows = await ctx.tx<{ id: string }[]>`
    insert into nett.originals (kind, fingerprint, sender, body, received_at, via, device_id)
    values ('sms', ${fingerprint}, ${input.sender}, ${input.text}, ${input.receivedAt}, ${input.via}, ${input.deviceId ?? null})
    on conflict (owner_id, fingerprint) do nothing returning id`;
  const [row] = rows;
  if (row === undefined) return { status: 'duplicate' };
  // Server-internal detail that must never reach the device.
  return {
    status: 'accepted',
    detail: { originalId: row.id, outcome: 'estimated', transactionId: crypto.randomUUID() },
  };
}

function post(token: string | null, body: unknown, headers: Record<string, string> = {}): Request {
  return new Request('http://localhost/functions/v1/ingest', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      ...(token === null ? {} : { authorization: `Bearer ${token}` }),
      ...headers,
    },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
}

async function originalsOf(user: TestUser): Promise<{ body: string; device_id: string | null }[]> {
  const rows = await testSql()<{ body: string; device_id: string | null }[]>`
    select body, device_id from nett.originals where owner_id = ${user.userId} order by created_at`;
  return [...rows];
}

async function auditOf(
  user: TestUser,
  deviceId: string | null = null,
): Promise<{ outcome: string; detail: Record<string, unknown>; target_type: string | null }[]> {
  const rows = await testSql()<
    { outcome: string; detail: Record<string, unknown>; target_type: string | null }[]
  >`
    select outcome, detail, target_type from nett.audit_log
    where owner_id = ${user.userId} and action = 'ingest.sms'
      and (${deviceId}::text is null or actor_id = ${deviceId}::text)
    order by id`;
  return [...rows];
}

async function lastUsed(deviceId: string): Promise<Date | null> {
  const rows = await testSql()<
    { last_used_at: Date | null }[]
  >`select last_used_at from nett.devices where id = ${deviceId}`;
  return rows[0]!.last_used_at;
}

describe('ingest endpoint', () => {
  let alice: TestUser;
  let bob: TestUser;
  let aliceToken: string;
  let aliceDeviceId: string;

  beforeAll(async () => {
    alice = await createTestUser('ingest-alice');
    bob = await createTestUser('ingest-bob');
    const created = await asUser(alice, async (ctx) => createDevice(ctx, 'Alice phone'));
    aliceToken = created.token;
    aliceDeviceId = created.item.id;
  });

  afterAll(async () => {
    vi.restoreAllMocks();
    await deleteTestUsers(alice, bob);
  });

  it("accepts an SMS into the device owner's ledger only and answers without ledger data", async () => {
    const handler = createIngestHandler({ sql: testSql(), ingestSms: storingIngest, now: () => NOW });
    const res = await handler(post(aliceToken, { ...SMS, text: `${SMS.text} [a1]` }));
    expect(res.status).toBe(202);
    await expect(res.text()).resolves.toBe('{"status":"accepted"}');
    await expect(originalsOf(alice)).resolves.toContainEqual({
      body: `${SMS.text} [a1]`,
      device_id: aliceDeviceId,
    });
    await expect(originalsOf(bob)).resolves.toStrictEqual([]);
  });

  it('answers 200 duplicate for the same SMS twice and stores it once', async () => {
    const handler = createIngestHandler({ sql: testSql(), ingestSms: storingIngest, now: () => NOW });
    const sms = { ...SMS, text: `${SMS.text} [dup]` };
    await handler(post(aliceToken, sms));
    const res = await handler(post(aliceToken, sms));
    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toStrictEqual({ status: 'duplicate' });
    const stored = await originalsOf(alice);
    expect(stored.filter((o) => o.body === sms.text)).toHaveLength(1);
  });

  it('passes the device and via to the use-case and audits without the SMS text', async () => {
    const seen: IngestSmsInput[] = [];
    const handler = createIngestHandler({
      sql: testSql(),
      now: () => NOW,
      ingestSms: async (ctx, input) => {
        seen.push(input);
        return storingIngest(ctx, input);
      },
    });
    const text = `${SMS.text} [audit]`;
    await handler(post(aliceToken, { ...SMS, text, sender: ' COMBANK ' }));
    expect(seen).toStrictEqual([
      { text, sender: 'COMBANK', receivedAt: SMS.received_at, via: 'shortcut', deviceId: aliceDeviceId },
    ]);
    const rows = await auditOf(alice);
    expect(rows.at(-1)).toMatchObject({
      outcome: 'ok',
      target_type: 'original',
      detail: { sender: 'COMBANK' },
    });
    expect(JSON.stringify(rows)).not.toContain('SAMPLE CAFE');
  });

  it('drops OTPs before any DB work: nothing stored, audited or looked up', async () => {
    const ingestSms = vi.fn<typeof storingIngest>(storingIngest);
    const handler = createIngestHandler({ sql: testSql(), ingestSms, now: () => NOW });
    const [originalsBefore, auditBefore] = await Promise.all([originalsOf(alice), auditOf(alice)]);
    const usedBefore = await lastUsed(aliceDeviceId);
    const res = await handler(post(aliceToken, { ...SMS, text: OTP_TEXT }));
    expect([res.status, await res.text()]).toStrictEqual([202, '{"status":"dropped"}']);
    expect(ingestSms).not.toHaveBeenCalled();
    const [originalsAfter, auditAfter] = await Promise.all([originalsOf(alice), auditOf(alice)]);
    expect([originalsAfter.length, auditAfter.length]).toStrictEqual([
      originalsBefore.length,
      auditBefore.length,
    ]);
    await expect(lastUsed(aliceDeviceId)).resolves.toStrictEqual(usedBefore);
  });

  it('rejects missing, malformed, unknown and revoked tokens with the same 401', async () => {
    const handler = createIngestHandler({ sql: testSql(), ingestSms: storingIngest, now: () => NOW });
    const revoked = await asUser(alice, async (ctx) => createDevice(ctx, 'Revoked phone'));
    await asUser(alice, async (ctx) => revokeDevice(ctx, revoked.item.id));
    const tokens = [
      null,
      'nett_dev_short',
      `nett_dev_${'Q'.repeat(32)}`,
      revoked.token,
      `nett_pat_${'Q'.repeat(40)}`,
    ];
    const answers = await Promise.all(
      tokens.map(async (t) => {
        const res = await handler(post(t, { ...SMS, text: `${SMS.text} [401]` }));
        return [res.status, await res.text(), res.headers.get('www-authenticate')];
      }),
    );
    expect(answers).toStrictEqual(tokens.map(() => [401, '{"error":"unauthorized"}', 'Bearer']));
    await expect(originalsOf(alice)).resolves.not.toContainEqual(
      expect.objectContaining({ body: `${SMS.text} [401]` }),
    );
  });

  it('enforces method, content type and the 4 KB body limit', async () => {
    const handler = createIngestHandler({ sql: testSql(), ingestSms: storingIngest, now: () => NOW });
    const get = await handler(
      new Request('http://localhost/ingest', {
        method: 'GET',
        headers: { authorization: `Bearer ${aliceToken}` },
      }),
    );
    const form = await handler(
      post(aliceToken, 'text=hi', { 'content-type': 'application/x-www-form-urlencoded' }),
    );
    const big = await handler(post(aliceToken, { ...SMS, pad: 'x'.repeat(INGEST_LIMITS.maxBodyBytes) }));
    const lying = await handler(
      post(aliceToken, { ...SMS, pad: 'x'.repeat(5000) }, { 'content-length': '10' }),
    );
    expect([get.status, get.headers.get('allow'), form.status, big.status, lying.status]).toStrictEqual([
      405,
      'POST',
      415,
      413,
      413,
    ]);
  });

  it('validates fields and received_at, auditing the rejected calls', async () => {
    const device = await asUser(alice, async (ctx) => createDevice(ctx, 'Validation phone'));
    const handler = createIngestHandler({ sql: testSql(), ingestSms: storingIngest, now: () => NOW });
    const bodies: unknown[] = [
      '{not json',
      '[]',
      { ...SMS, text: '' },
      { ...SMS, text: 'x'.repeat(INGEST_LIMITS.maxTextChars + 1) },
      { ...SMS, sender: 'S'.repeat(INGEST_LIMITS.maxSenderChars + 1) },
      { ...SMS, sender: 7 },
      { ...SMS, received_at: '17/11/2026' },
      { ...SMS, received_at: '2026-11-17T14:36:02' },
    ];
    const statuses = await Promise.all(
      bodies.map(async (b) => handler(post(device.token, b)).then((res) => res.status)),
    );
    expect(statuses).toStrictEqual(bodies.map(() => 400));
    const old = await handler(
      post(device.token, { ...SMS, text: `${SMS.text} [old]`, received_at: '2026-11-09T09:00:00Z' }),
    );
    const future = await handler(
      post(device.token, { ...SMS, text: `${SMS.text} [future]`, received_at: '2026-11-17T09:30:00Z' }),
    );
    expect([old.status, future.status]).toStrictEqual([400, 400]);
    const rows = await auditOf(alice, device.item.id);
    expect(rows.filter((r) => r.detail.error === 'invalid_input')).toHaveLength(2);
  });

  it('accepts the edges of the received_at window and a 1,000 character text', async () => {
    const handler = createIngestHandler({ sql: testSql(), ingestSms: storingIngest, now: () => NOW });
    const edges = [
      {
        ...SMS,
        text: `[edge-old] ${'x'.repeat(INGEST_LIMITS.maxTextChars - 11)}`,
        received_at: '2026-11-10T09:10:01Z',
      },
      { ...SMS, text: `${SMS.text} [edge-future]`, received_at: '2026-11-17T09:19:59Z' },
      { ...SMS, text: `${SMS.text} [edge-ms]`, received_at: '2026-11-17T14:36:02.123+05:30' },
    ];
    const statuses = await Promise.all(
      edges.map(async (b) => handler(post(aliceToken, b)).then((res) => res.status)),
    );
    expect(statuses).toStrictEqual([202, 202, 202]);
  });

  it('maps use-case failures to statuses without detail', async () => {
    const cases: [Error, number, string][] = [
      [new NettError('not_implemented', 'ingestSms is not implemented yet'), 503, '{"error":"unavailable"}'],
      [new NettError('invalid_input', 'bad'), 400, '{"error":"invalid_request","message":"bad"}'],
      [new Error('connection reset with secret detail'), 500, '{"error":"internal"}'],
    ];
    const answers = await Promise.all(
      cases.map(async ([error], i) => {
        const handler = createIngestHandler({
          sql: testSql(),
          now: () => NOW,
          ingestSms: async () => {
            throw error;
          },
        });
        const res = await handler(post(aliceToken, { ...SMS, text: `${SMS.text} [fail ${i}]` }));
        return [res.status, await res.text()];
      }),
    );
    expect(answers).toStrictEqual(cases.map(([, status, body]) => [status, body]));
  });
});

describe('ingest rate limit', () => {
  let carol: TestUser;

  beforeAll(async () => {
    carol = await createTestUser('ingest-rate');
  });

  afterAll(async () => {
    await deleteTestUsers(carol);
  });

  it('allows 30 calls a minute per device, then 429 with one audit row per window', async () => {
    const busy = await asUser(carol, async (ctx) => createDevice(ctx, 'Busy phone'));
    const quiet = await asUser(carol, async (ctx) => createDevice(ctx, 'Quiet phone'));
    const handler = createIngestHandler({ sql: testSql(), ingestSms: storingIngest });
    const receivedAt = new Date().toISOString();
    const statuses: number[] = [];
    for (let i = 0; i < INGEST_LIMITS.perDevicePerMinute + 3; i += 1) {
      // oxlint-disable-next-line no-await-in-loop -- the limit is about calls in sequence
      const res = await handler(
        post(busy.token, { ...SMS, text: `${SMS.text} [rate ${i}]`, received_at: receivedAt }),
      );
      statuses.push(res.status);
    }
    expect(statuses).toStrictEqual([
      ...Array.from({ length: INGEST_LIMITS.perDevicePerMinute }, () => 202),
      429,
      429,
      429,
    ]);
    const rows = await auditOf(carol);
    const limited = rows.filter((r) => r.detail.error === 'rate_limited');
    expect(limited).toStrictEqual([
      {
        outcome: 'denied',
        target_type: null,
        detail: { sender: 'COMBANK', via: 'shortcut', error: 'rate_limited' },
      },
    ]);
    // The limit is per device: the owner's other device still gets through.
    const other = await handler(
      post(quiet.token, { ...SMS, text: `${SMS.text} [quiet]`, received_at: receivedAt }),
    );
    expect(other.status).toBe(202);
  });
});
