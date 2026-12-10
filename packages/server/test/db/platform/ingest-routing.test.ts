/**
 * Which texts ingest stores (ARCHITECTURE.md §5.1 step 3, D-030 as amended by D-048), through the
 * real endpoint, use-case and ComBank parser: an allow-listed sender, or no usable sender (empty,
 * missing, a contact name) when the text is an alert of a bank the user has. Everything else is
 * dropped unstored; OTPs first. The audit names bank sender ids only, never a contact.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { combank } from '@nett/core/parsers/banks/combank/index.ts';
import { combankPurchaseSms } from '@nett/core/parsers/banks/combank/fixtures/sms.ts';
import { SAMPATH_SAMPLES } from '@nett/core/parsers/banks/sampath/fixtures/sms.ts';
import { createDevice } from '../../../src/access.ts';
import { createIngestHandler } from '../../../src/platform/ingest-http.ts';
import { createBank } from '../engine/helpers.ts';
import { asUser, createTestUser, deleteTestUsers, testSql } from '../helpers.ts';
import type { TestUser } from '../helpers.ts';

const NOW = new Date('2026-11-17T09:10:00Z');
const RECEIVED_AT = '2026-11-17T14:36:02+05:30';
const OTP = 'Please use the following OTP: 000000 to complete your Interactive Statement login.';

/** A ComBank purchase alert no other test in this file sends (amount in minor units). */
function purchase(amount: number): string {
  return combankPurchaseSms({
    descriptor: 'SAMPLE CAFE COLOMBO 05 LK',
    currency: 'LKR',
    amount,
    at: { year: 2026, month: 11, day: 17, hour: 14, minute: 34, second: 0 },
    last4: '1234',
  });
}

describe('ingest: which texts are stored', () => {
  let user: TestUser;
  let token: string;
  let deviceId: string;

  beforeAll(async () => {
    user = await createTestUser('ingest-route');
    await createBank(user, {
      name: 'ComBank',
      bankCode: 'combank',
      aliases: [{ kind: 'card_last4', value: '1234' }],
    });
    const device = await asUser(user, async (ctx) => createDevice(ctx, 'Routing phone'));
    ({ token } = device);
    deviceId = device.item.id;
  });

  afterAll(async () => {
    await deleteTestUsers(user);
  });

  async function send(text: string, sender?: string | null): Promise<{ status: number; body: unknown }> {
    const handler = createIngestHandler({ sql: testSql(), now: () => NOW });
    const res = await handler(
      new Request('http://localhost/functions/v1/ingest', {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
        body: JSON.stringify({ text, received_at: RECEIVED_AT, ...(sender === undefined ? {} : { sender }) }),
      }),
    );
    return { status: res.status, body: await res.json() };
  }

  async function stored(text: string): Promise<{ sender: string; status: string }[]> {
    const rows = await testSql()<{ sender: string; status: string }[]>`
      select sender, status::text from nett.originals where owner_id = ${user.userId} and body = ${text}`;
    return [...rows];
  }

  it('stores an alert from an allow-listed sender', async () => {
    const text = purchase(85_001);
    await expect(send(text, 'COMBANK')).resolves.toStrictEqual({ status: 202, body: { status: 'accepted' } });
    await expect(stored(text)).resolves.toStrictEqual([{ sender: 'COMBANK', status: 'parsed' }]);
  });

  it.each([
    ['an empty sender', '', 85_101],
    ['no sender field', undefined, 85_102],
    ['a null sender', null, 85_103],
    ['a contact name', 'Mum', 85_104],
    ['a long contact name', 'Commercial Bank of Ceylon PLC Card Alerts', 85_106],
  ])('stores a bank alert with %s, under the bank’s sender id', async (_label, sender, amount) => {
    const text = purchase(amount);
    await expect(send(text, sender)).resolves.toStrictEqual({ status: 202, body: { status: 'accepted' } });
    await expect(stored(text)).resolves.toStrictEqual([{ sender: 'COMBANK', status: 'parsed' }]);
  });

  it.each([
    ['a phone number', '+94 77 000 0000', 85_201],
    ['a local number', '0770000000', 85_202],
    ['a number in brackets', '(011) 230-3050', 85_203],
    ['a short code that is not a bank id', '8888', 85_204],
    ['a number longer than a sender id', '+94 77 000 0000 000 000 000 000 000', 85_205],
  ])(
    'drops a bank alert from %s, unstored: a number never vouches for a text',
    async (_label, sender, amount) => {
      const text = purchase(amount);
      await expect(send(text, sender)).resolves.toStrictEqual({ status: 202, body: { status: 'dropped' } });
      await expect(stored(text)).resolves.toStrictEqual([]);
    },
  );

  it('drops an OTP from a number first, as an OTP', async () => {
    const otp = `${OTP} [number]`;
    await expect(send(otp, '+94 77 000 0000')).resolves.toStrictEqual({
      status: 202,
      body: { status: 'dropped' },
    });
    const rows = await testSql()<{ outcome: string }[]>`
      select detail->>'outcome' as outcome from nett.audit_log
      where owner_id = ${user.userId} and actor_id = ${deviceId} and detail->>'sender' = 'other'
        and detail->>'outcome' = 'otp'`;
    expect(rows.length).toBeGreaterThanOrEqual(1);
    await expect(stored(otp)).resolves.toStrictEqual([]);
  });

  it('drops a personal text with no usable sender, unstored', async () => {
    const lunch = 'Lunch at 1? I paid Rs 850 at the cafe';
    const market = 'Purchase at the market went fine';
    const texts = [lunch, market];
    const results = await Promise.all([send(lunch, ''), send(market, 'Mum')]);
    expect(results).toStrictEqual(texts.map(() => ({ status: 202, body: { status: 'dropped' } })));
    await expect(Promise.all(texts.map(async (t) => stored(t)))).resolves.toStrictEqual([[], []]);
  });

  it('drops an OTP first, whatever the sender', async () => {
    const results = await Promise.all([send(OTP, ''), send(OTP, 'COMBANK'), send(OTP, 'Mum')]);
    expect(results).toStrictEqual(results.map(() => ({ status: 202, body: { status: 'dropped' } })));
    await expect(stored(OTP)).resolves.toStrictEqual([]);
    const rows = await testSql()<{ outcome: string }[]>`
      select detail->>'outcome' as outcome from nett.audit_log
      where owner_id = ${user.userId} and actor_id = ${deviceId} and detail->>'outcome' = 'otp'`;
    expect(rows.length).toBeGreaterThanOrEqual(3);
  });

  it('records only a fixed format shape for an unrecognised alert from a configured bank, its digits masked', async () => {
    const text = 'Synthetic data: LKR 22.50 issued 2026-11-17 at SAMPLE CAFE.';
    await expect(send(text, 'COMBANK')).resolves.toStrictEqual({ status: 202, body: { status: 'accepted' } });
    // A text the plug-in cannot read is stored with every digit masked (D-139); its shape is read first.
    const rows = await testSql()<{ status: string; parse: unknown }[]>`
      select status, parse from nett.originals
      where owner_id = ${user.userId} and body = 'Synthetic data: LKR ##.## issued ####-##-## at SAMPLE CAFE.'`;
    expect([...rows]).toStrictEqual([
      {
        status: 'ignored',
        parse: {
          parser: 'combank',
          version: combank.parserVersion,
          result: 'unrecognised',
          masked: 'digits',
          captureShape: 'amount_date',
        },
      },
    ]);
    await expect(stored(text)).resolves.toStrictEqual([]);
  });

  it('drops the alert of a bank the user has no account at, by sender or by content', async () => {
    const text = SAMPATH_SAMPLES.pos;
    const results = await Promise.all([send(text, 'SAMPATHTXN'), send(text, ''), send(text, 'Mum')]);
    expect(results).toStrictEqual(results.map(() => ({ status: 202, body: { status: 'dropped' } })));
    await expect(stored(text)).resolves.toStrictEqual([]);
  });

  it('treats an alert sent twice, with and without its sender, as one message', async () => {
    const text = purchase(85_300);
    const first = await send(text, 'COMBANK');
    const again = await send(text, '');
    expect([first.body, again.body]).toStrictEqual([{ status: 'accepted' }, { status: 'duplicate' }]);
    await expect(stored(text)).resolves.toHaveLength(1);
  });

  it('audits bank sender ids only: an empty or unknown sender is recorded as such, never by name', async () => {
    await send(purchase(85_400), 'Mum');
    await send(purchase(85_401), '');
    const rows = await testSql()<{ sender: string }[]>`
      select detail->>'sender' as sender from nett.audit_log
      where owner_id = ${user.userId} and actor_id = ${deviceId} and action = 'ingest.sms'`;
    const senders = new Set(rows.map((r) => r.sender));
    expect([senders.has('Mum'), senders.has('other'), senders.has('none')]).toStrictEqual([
      false,
      true,
      true,
    ]);
  });
});
