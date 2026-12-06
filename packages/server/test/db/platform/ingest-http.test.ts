/**
 * The ingest endpoint over real Request/Response objects (ARCHITECTURE.md §8.2): auth before
 * anything else touches the DB, limits, OTPs dropped unstored but audited against the device, an
 * atomic rate limit, audit without SMS text, responses without ledger data, and a device token
 * only ever writing into its own owner (J8).
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createDevice, revokeDevice } from '../../../src/access.ts';
import type { IngestSmsInput, IngestSmsResult } from '../../../src/contracts.ts';
import type { Ctx } from '../../../src/db.ts';
import { NettError } from '../../../src/errors.ts';
import { INGEST_LIMITS, createIngestHandler, rateMinute } from '../../../src/platform/ingest-http.ts';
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
    expect(rows.at(-1)).toStrictEqual({
      outcome: 'ok',
      target_type: 'original',
      detail: { sender: 'COMBANK', via: 'shortcut', result: 'accepted', outcome: 'estimated' },
    });
    expect(JSON.stringify(rows)).not.toContain('SAMPLE CAFE');
  });

  it('drops an OTP from a known device unstored, never passed on, audited without the text', async () => {
    const ingestSms = vi.fn<typeof storingIngest>(storingIngest);
    const handler = createIngestHandler({ sql: testSql(), ingestSms, now: () => NOW });
    const device = await asUser(alice, async (ctx) => createDevice(ctx, 'OTP phone'));
    const originalsBefore = await originalsOf(alice);
    const res = await handler(post(device.token, { ...SMS, text: OTP_TEXT }));
    const originalsAfter = await originalsOf(alice);
    expect({
      response: [res.status, await res.text()],
      passedOn: ingestSms.mock.calls.length,
      stored: originalsAfter.length - originalsBefore.length,
      deviceUsed: (await lastUsed(device.item.id)) instanceof Date,
    }).toStrictEqual({ response: [202, '{"status":"dropped"}'], passedOn: 0, stored: 0, deviceUsed: true });
    const rows = await auditOf(alice, device.item.id);
    expect(rows).toStrictEqual([
      {
        outcome: 'ok',
        target_type: null,
        detail: { sender: 'COMBANK', via: 'shortcut', result: 'dropped', outcome: 'otp' },
      },
    ]);
    expect(JSON.stringify(rows)).not.toContain('000000');
  });

  it('answers an OTP from an unknown token with 401, not dropped', async () => {
    const ingestSms = vi.fn<typeof storingIngest>(storingIngest);
    const handler = createIngestHandler({ sql: testSql(), ingestSms, now: () => NOW });
    const res = await handler(post(`nett_dev_${'Z'.repeat(32)}`, { ...SMS, text: OTP_TEXT }));
    expect([res.status, await res.text()]).toStrictEqual([401, '{"error":"unauthorized"}']);
    expect(ingestSms).not.toHaveBeenCalled();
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

  it('passes no usable sender on as empty: missing, null, blank or longer than a sender id', async () => {
    const seen: string[] = [];
    const handler = createIngestHandler({
      sql: testSql(),
      now: () => NOW,
      ingestSms: async (ctx, input) => {
        seen.push(input.sender);
        return storingIngest(ctx, input);
      },
    });
    const { sender: _omitted, ...withoutSender } = SMS;
    const bodies: unknown[] = [
      { ...withoutSender, text: `${SMS.text} [s1]` },
      { ...SMS, sender: null, text: `${SMS.text} [s2]` },
      { ...SMS, sender: '   ', text: `${SMS.text} [s3]` },
      { ...SMS, sender: 'S'.repeat(INGEST_LIMITS.maxSenderChars + 1), text: `${SMS.text} [s4]` },
      { ...SMS, sender: ' Mum ', text: `${SMS.text} [s5]` },
    ];
    const statuses = await Promise.all(
      bodies.map(async (b) => handler(post(aliceToken, b)).then((r) => r.status)),
    );
    expect(statuses).toStrictEqual(bodies.map(() => 202));
    expect(seen.toSorted()).toStrictEqual(['', '', '', '', 'Mum']);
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
    // A fixed clock in the middle of a minute: the window cannot roll over during the test.
    const now = new Date('2026-11-17T09:10:30Z');
    const handler = createIngestHandler({ sql: testSql(), ingestSms: storingIngest, now: () => now });
    const receivedAt = now.toISOString();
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
    const rows = await auditOf(carol, busy.item.id);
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
    // The next minute is a new window.
    const later = new Date(now.getTime() + 60_000);
    const nextMinute = createIngestHandler({ sql: testSql(), ingestSms: storingIngest, now: () => later });
    const res = await nextMinute(
      post(busy.token, { ...SMS, text: `${SMS.text} [next]`, received_at: later.toISOString() }),
    );
    expect(res.status).toBe(202);
  });

  it('counts OTPs and rejected calls too, so no request is free', async () => {
    const phone = await asUser(carol, async (ctx) => createDevice(ctx, 'OTP flood phone'));
    const now = new Date('2026-11-17T09:20:30Z');
    const handler = createIngestHandler({ sql: testSql(), ingestSms: storingIngest, now: () => now });
    // OTPs (dropped, 202) alternating with texts too old to accept (400).
    const texts = Array.from({ length: INGEST_LIMITS.perDevicePerMinute }, (_, i) => [
      OTP_TEXT,
      `${SMS.text} [old ${i}]`,
    ])
      .flat()
      .slice(0, INGEST_LIMITS.perDevicePerMinute + 1);
    const statuses: number[] = [];
    for (const text of texts) {
      // oxlint-disable-next-line no-await-in-loop -- the limit is about calls in sequence
      const res = await handler(post(phone.token, { ...SMS, text, received_at: '2026-11-01T09:00:00Z' }));
      statuses.push(res.status);
    }
    expect(new Set(statuses.slice(0, -1))).toStrictEqual(new Set([202, 400]));
    expect(statuses.at(-1)).toBe(429);
  });
});

describe('rateMinute', () => {
  it('buckets an instant into its UTC minute', () => {
    expect(
      [
        '2026-11-17T09:10:00.000Z',
        '2026-11-17T09:10:59.999Z',
        '2026-11-17T09:11:00.000Z',
        '2026-12-31T23:59:59.999Z',
      ].map((iso) => rateMinute(new Date(iso)).toISOString()),
    ).toStrictEqual([
      '2026-11-17T09:10:00.000Z',
      '2026-11-17T09:10:00.000Z',
      '2026-11-17T09:11:00.000Z',
      '2026-12-31T23:59:00.000Z',
    ]);
  });
});
