/**
 * Learning a bank message's wording against Postgres (docs/learned-formats.md §5, §8.2, D-131),
 * with recorded synthetic answers (core formats/fixtures/sms.ts). Seams as in learn-kit.ts: only
 * gate.test.ts changes Nett's global AI state. Each test makes its own user.
 */
import { afterAll, describe, expect, it } from 'vitest';
import {
  INJECTED_OBEYED,
  INJECTED_SMS,
  OTP_SMS,
  PURCHASE_AGAIN_RECEIVED,
  PURCHASE_ANSWER,
  PURCHASE_AS_CREDIT,
  PURCHASE_RECEIVED,
  PURCHASE_SMS,
  PURCHASE_SMS_AGAIN,
  SECURITY_SMS,
} from '@nett/core/formats/fixtures/sms.ts';
import { bindSmsSender } from '../../../src/formats/senders.ts';
import { asUser, createTestUser, deleteTestUsers } from '../helpers.ts';
import type { TestUser } from '../helpers.ts';
import { createBank, deps } from './learn-kit.ts';
import { boundUser, learnSms, originalOf, scriptedSms, sms, smsCounts } from './sms-kit.ts';

describe('learnSmsFormat', () => {
  const users: TestUser[] = [];
  afterAll(async () => {
    await deleteTestUsers(...users);
  });

  it('learns a bound sender’s wording once, then reads the next message without the model', async () => {
    const { user } = await boundUser('sms-learn', users);
    const first = await sms(user, PURCHASE_SMS, PURCHASE_RECEIVED);
    expect(first).toMatchObject({ status: 'accepted', detail: { outcome: 'ignored' } });
    const model = scriptedSms(PURCHASE_ANSWER);
    const learned = await learnSms(user, originalOf(first), { ports: model.ports, deps: deps(model.steps) });
    expect(learned).toMatchObject({ status: 'learned', outcome: 'estimated', failure: null });
    expect(model.steps).toStrictEqual(['reserve', 'call']);
    await expect(sms(user, PURCHASE_SMS_AGAIN, PURCHASE_AGAIN_RECEIVED)).resolves.toMatchObject({
      status: 'accepted',
      detail: { outcome: 'estimated' },
    });
    expect(model.requests).toHaveLength(1);
  });

  it('sends the sender and the masked message only: no digit', async () => {
    const { user } = await boundUser('sms-sent', users);
    const model = scriptedSms(PURCHASE_ANSWER);
    await learnSms(user, originalOf(await sms(user, PURCHASE_SMS, PURCHASE_RECEIVED)), {
      ports: model.ports,
      deps: deps(model.steps),
    });
    expect(model.requests.map((r) => r.sender)).toStrictEqual(['SAMPLEBNK']);
    expect(model.requests[0]?.text).toContain('ending #####');
    expect(JSON.stringify(model.requests)).not.toMatch(/\d/u);
  });

  it('never sends a security message: refused before any request, nothing reserved', async () => {
    const { user } = await boundUser('sms-security', users);
    const stored = await sms(user, SECURITY_SMS, PURCHASE_RECEIVED);
    const model = scriptedSms(PURCHASE_ANSWER);
    await expect(
      learnSms(user, originalOf(stored), { ports: model.ports, deps: deps(model.steps) }),
    ).rejects.toMatchObject({ code: 'invalid_input' });
    expect(model.steps).toStrictEqual([]);
    await expect(smsCounts(user)).resolves.toMatchObject({ calls: 0 });
  });

  it('never stores a one-time code, so there is nothing to learn from', async () => {
    const { user } = await boundUser('sms-otp', users);
    await expect(sms(user, OTP_SMS, PURCHASE_RECEIVED)).resolves.toStrictEqual({
      status: 'dropped',
      detail: { outcome: 'otp' },
    });
    await expect(smsCounts(user)).resolves.toMatchObject({ originals: 0 });
  });

  it.each([
    ['a wording learned as money in', PURCHASE_SMS, PURCHASE_AS_CREDIT],
    ['the answer of a model that obeyed the message', INJECTED_SMS, INJECTED_OBEYED],
  ])('refuses %s: no template, no transaction', async (_name, text, answer) => {
    const { user } = await boundUser(`sms-refused-${text.length}`, users);
    const model = scriptedSms(answer);
    const result = await learnSms(user, originalOf(await sms(user, text, PURCHASE_RECEIVED)), {
      ports: model.ports,
      deps: deps(model.steps),
    });
    expect(result).toStrictEqual({
      status: 'refused',
      outcome: null,
      transactionId: null,
      failure: 'unsure',
    });
    await expect(smsCounts(user)).resolves.toMatchObject({
      transactions: 0,
      active: 0,
      rejected: 1,
      calls: 1,
    });
  });

  it('with the switch off: no call, and the message stays as today', async () => {
    const { user } = await boundUser('sms-off', users);
    const stored = await sms(user, PURCHASE_SMS, PURCHASE_RECEIVED);
    const model = scriptedSms(PURCHASE_ANSWER);
    await expect(
      learnSms(user, originalOf(stored), {
        ports: model.ports,
        deps: deps(model.steps, { on: () => false }),
      }),
    ).rejects.toMatchObject({ code: 'ai_unavailable', detail: { reason: 'off' } });
    expect(model.steps).toStrictEqual([]);
    await expect(smsCounts(user)).resolves.toMatchObject({ originals: 1, transactions: 0, calls: 0 });
  });

  it('a card the template reads but no account matches becomes the route question, never a guess', async () => {
    const { user } = await boundUser('sms-route', users);
    const model = scriptedSms(PURCHASE_ANSWER);
    await learnSms(user, originalOf(await sms(user, PURCHASE_SMS, PURCHASE_RECEIVED)), {
      ports: model.ports,
      deps: deps(model.steps),
    });
    const other = PURCHASE_SMS_AGAIN.replace('#4321', '#9876');
    await expect(sms(user, other, PURCHASE_AGAIN_RECEIVED)).resolves.toMatchObject({
      status: 'accepted',
      detail: { outcome: 'unrouted' },
    });
    expect(model.requests).toHaveLength(1);
  });
});

describe('bound SMS senders', () => {
  const users: TestUser[] = [];
  afterAll(async () => {
    await deleteTestUsers(...users);
  });

  it('still drops an unbound unknown sender unstored (D-048)', async () => {
    const user = await createTestUser('sms-unbound');
    users.push(user);
    await createBank(user, { name: 'Sample savings', bankCode: 'samplebank' });
    await expect(sms(user, PURCHASE_SMS, PURCHASE_RECEIVED)).resolves.toStrictEqual({
      status: 'dropped',
      detail: { outcome: 'sender_not_allowed' },
    });
    await expect(smsCounts(user)).resolves.toMatchObject({ originals: 0 });
  });

  it.each([
    ['a phone number', '+94 77 000 0000', 'invalid_input'],
    ['a plug-in bank’s sender', 'COMBANK', 'invalid_input'],
  ])('refuses to bind %s', async (_name, sender, code) => {
    const user = await createTestUser('sms-bind');
    users.push(user);
    const bank = await createBank(user, { name: 'Sample savings', bankCode: 'samplebank' });
    await expect(
      asUser(user, async (ctx) => bindSmsSender(ctx, { sender, accountId: bank })),
    ).rejects.toMatchObject({
      code,
    });
  });

  it('binds a sender once per account, and not to another account', async () => {
    const user = await createTestUser('sms-bind-twice');
    users.push(user);
    const bank = await createBank(user, { name: 'Sample savings', bankCode: 'samplebank' });
    const card = await createBank(user, { name: 'Sample card', bankCode: 'samplebank', kind: 'credit_card' });
    await expect(
      asUser(user, async (ctx) => bindSmsSender(ctx, { sender: ' samplebnk ', accountId: bank })),
    ).resolves.toStrictEqual({
      sender: 'SAMPLEBNK',
      accountId: bank,
    });
    await expect(
      asUser(user, async (ctx) => bindSmsSender(ctx, { sender: 'SAMPLEBNK', accountId: card })),
    ).rejects.toMatchObject({
      code: 'conflict',
    });
  });
});
