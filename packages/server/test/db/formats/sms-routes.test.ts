/**
 * Which bank SMS are stored and how they are read (D-048, D-132), on real Postgres: a plug-in
 * bank's alert keeps its do-not-share footer on every route; a real code is dropped on every route;
 * a bound sender's alert with a footer is stored; a number bound to a plug-in bank's account reads
 * with that plug-in; a card the person has not added is asked about, never filed on the bound
 * account; a bound sender a plug-in later claims is still stored. Synthetic data only.
 */
import { afterAll, describe, expect, it } from 'vitest';
import {
  FOOTED_CODES,
  LOGIN_SMS,
  PURCHASE_AGAIN_RECEIVED,
  PURCHASE_ANSWER,
  PURCHASE_RECEIVED,
  PURCHASE_SMS,
  PURCHASE_SMS_AGAIN,
} from '@nett/core/formats/fixtures/sms.ts';
import { COMBANK_SAMPLES } from '@nett/core/parsers/banks/combank/fixtures/sms.ts';
import { SAMPATH_SAMPLES } from '@nett/core/parsers/banks/sampath/fixtures/sms.ts';
import { bindSmsSender } from '../../../src/formats/senders.ts';
import { ingestSms } from '../../../src/ingest.ts';
import { asUser, createTestUser, deleteTestUsers } from '../helpers.ts';
import type { TestUser } from '../helpers.ts';
import { createBank, deps } from './learn-kit.ts';
import {
  boundUser,
  learnSms,
  originalOf,
  scriptedSms,
  sms,
  smsCounts,
  swapParsersForTests,
  testBank,
} from './sms-kit.ts';

const AFTER = new Date('2026-11-27T12:00:00+05:30');
const OTP = 'Your one time password is 000000. Do not share it with anyone.';

async function send(
  user: TestUser,
  text: string,
  sender: string,
  options: { receivedAt?: string; deliveryId?: string } = {},
) {
  const { receivedAt = '2026-11-26T08:45:00Z', deliveryId } = options;
  return asUser(
    user,
    async (ctx) =>
      ingestSms(ctx, {
        text,
        sender,
        receivedAt,
        via: 'test',
        ...(deliveryId === undefined ? {} : { deliveryId }),
      }),
    { now: AFTER },
  );
}

describe('which bank SMS are stored, and how they are read', () => {
  const users: TestUser[] = [];
  afterAll(async () => {
    await deleteTestUsers(...users);
  });

  async function person(label: string): Promise<TestUser> {
    const made = await createTestUser(label);
    users.push(made);
    return made;
  }

  it.each(['', 'Mum'])(
    'stores and reads a Sampath alert sent with sender %j, its do-not-share footer and all',
    async (sender) => {
      const user = await person(`sms-route-sampath-${sender.length}`);
      await createBank(user, {
        name: 'Sample Sampath',
        bankCode: 'sampath',
        aliases: [{ kind: 'account_suffix', value: '0001' }],
      });
      const result = await send(user, SAMPATH_SAMPLES.pos, sender);
      expect([result.status, result.detail?.outcome]).toStrictEqual(['accepted', 'estimated']);
    },
  );

  it('drops a real code on every route: a plug-in bank, no sender, a bound sender', async () => {
    const user = await person('sms-route-otp');
    await createBank(user, { name: 'Sample Sampath', bankCode: 'sampath' });
    const bank = await createBank(user, { name: 'Sample savings', bankCode: 'samplebank' });
    await asUser(user, async (ctx) => bindSmsSender(ctx, { sender: 'SAMPLEBNK', accountId: bank }));
    const results = await Promise.all(['SAMPATHTXN', '', 'SAMPLEBNK'].map(async (s) => send(user, OTP, s)));
    expect(results.map((r) => r.detail?.outcome)).toStrictEqual(['otp', 'otp', 'otp']);
  });

  it.each(FOOTED_CODES)(
    'drops %j as a code on every route, a bound sender’s too, with a delivery id, storing nothing',
    async (text) => {
      const user = await person(`sms-route-footed-${FOOTED_CODES.indexOf(text)}`);
      await createBank(user, { name: 'Sample Sampath', bankCode: 'sampath' });
      const bank = await createBank(user, { name: 'Sample savings', bankCode: 'samplebank' });
      await asUser(user, async (ctx) => bindSmsSender(ctx, { sender: 'SAMPLEBNK', accountId: bank }));
      const results = await Promise.all(
        ['SAMPATHTXN', '', 'Mum', 'SAMPLEBNK'].map(async (sender) =>
          send(user, text, sender, { deliveryId: crypto.randomUUID() }),
        ),
      );
      expect(results.map((r) => r.detail?.outcome)).toStrictEqual(['otp', 'otp', 'otp', 'otp']);
      await expect(smsCounts(user)).resolves.toMatchObject({ originals: 0 });
    },
  );

  it('drops a bound sender’s security message as security, storing nothing, so Capture health can count it', async () => {
    const { user } = await boundUser('sms-route-security', users);
    const alertWithCode = `Lanka Sample Bank: LKR 1,250.00 debited from A/C XXXX0001 at SAMPLE CAFE. Ref 123456. Never share your OTP.`;
    const results = await Promise.all(
      [LOGIN_SMS, alertWithCode].map(async (text) => send(user, text, 'SAMPLEBNK')),
    );
    expect(results.map((r) => r.detail?.outcome)).toStrictEqual(['security', 'security']);
    await expect(smsCounts(user)).resolves.toMatchObject({ originals: 0 });
  });

  it('stores a bound sender’s alert that carries a never-share footer', async () => {
    const { user } = await boundUser('sms-route-footer', users);
    const footed = `${PURCHASE_SMS} Never share your OTP/PIN with anyone.`;
    await expect(sms(user, footed, PURCHASE_RECEIVED)).resolves.toMatchObject({ status: 'accepted' });
  });

  it('reads a ComBank alert from a number bound to a ComBank account, with the ComBank plug-in', async () => {
    const user = await person('sms-route-bound-plugin');
    const card = await createBank(user, {
      name: 'Sample ComBank debit',
      bankCode: 'combank',
      aliases: [{ kind: 'card_last4', value: '1234' }],
    });
    await asUser(user, async (ctx) => bindSmsSender(ctx, { sender: '0771234567', accountId: card }));
    const result = await send(user, COMBANK_SAMPLES.purchaseLkr, '+94 77 123 4567', {
      receivedAt: '2026-11-17T09:06:00Z',
    });
    expect([result.status, result.detail?.outcome]).toStrictEqual(['accepted', 'estimated']);
  });

  it('asks which account a bound sender’s message is for when it names a card the person has not added', async () => {
    const { user } = await boundUser('sms-route-unknown-card', users);
    const model = scriptedSms(PURCHASE_ANSWER);
    await learnSms(user, originalOf(await sms(user, PURCHASE_SMS, PURCHASE_RECEIVED)), {
      ports: model.ports,
      deps: deps(model.steps),
    });
    const other = await sms(user, PURCHASE_SMS_AGAIN.replace('#4321', '#9999'), PURCHASE_AGAIN_RECEIVED);
    expect(other.detail?.outcome).toBe('unrouted');
  });

  it('still stores a bound sender’s message when a plug-in later claims that sender', async () => {
    const user = await person('sms-route-claimed');
    const bank = await createBank(user, { name: 'Sample savings', bankCode: 'samplebank' });
    await asUser(user, async (ctx) => bindSmsSender(ctx, { sender: 'TESTBANK', accountId: bank }));
    const restore = swapParsersForTests([testBank]);
    try {
      await expect(send(user, PURCHASE_SMS, 'TESTBANK')).resolves.toMatchObject({ status: 'accepted' });
    } finally {
      restore();
    }
  });
});
