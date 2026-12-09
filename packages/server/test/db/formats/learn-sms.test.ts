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
import { archiveAccount } from '../../../src/accounts.ts';
import { reserveFormatCall } from '../../../src/formats/rate.ts';
import { bindSmsSender, listSmsSenders, unbindSmsSender } from '../../../src/formats/senders.ts';
import { asUser, createTestUser, deleteTestUsers, testSql } from '../helpers.ts';
import type { TestUser } from '../helpers.ts';
import { createBank, deps } from './learn-kit.ts';
import {
  accountOfSms,
  boundUser,
  callKinds,
  learnSms,
  originalOf,
  scriptedSms,
  senderOfSms,
  sms,
  smsCounts,
  storedSms,
  callVersions,
  swapParsersForTests,
  testBank,
} from './sms-kit.ts';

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

  it('never sends a security message stored before ingest dropped them: refused, nothing reserved', async () => {
    const { user } = await boundUser('sms-security', users);
    const stored = await storedSms(user, SECURITY_SMS, PURCHASE_RECEIVED);
    const model = scriptedSms(PURCHASE_ANSWER);
    await expect(
      learnSms(user, stored, { ports: model.ports, deps: deps(model.steps) }),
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
  ])('refuses %s: no template, no transaction, the message held', async (_name, text, answer) => {
    const { user } = await boundUser(`sms-refused-${text.length}`, users);
    const model = scriptedSms(answer);
    const result = await learnSms(user, originalOf(await sms(user, text, PURCHASE_RECEIVED)), {
      ports: model.ports,
      deps: deps(model.steps),
    });
    expect(result).toStrictEqual({
      status: 'refused',
      outcome: 'unrouted',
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

  it('files a bound sender’s message on the account its digits name; a card it names that the person has not added is asked about', async () => {
    const { user } = await boundUser('sms-route', users);
    const card = await createBank(user, {
      name: 'Sample card',
      bankCode: 'samplebank',
      kind: 'credit_card',
      aliases: [{ kind: 'card_last4', value: '9876' }],
    });
    const model = scriptedSms(PURCHASE_ANSWER);
    await learnSms(user, originalOf(await sms(user, PURCHASE_SMS, PURCHASE_RECEIVED)), {
      ports: model.ports,
      deps: deps(model.steps),
    });
    const onCard = await sms(user, PURCHASE_SMS_AGAIN.replace('#4321', '#9876'), PURCHASE_AGAIN_RECEIVED);
    const unnamed = await sms(
      user,
      PURCHASE_SMS_AGAIN.replace('#4321', '#5555'),
      '2026-11-16T09:30:00+05:30',
    );
    await expect(
      Promise.all([accountOfSms(user, originalOf(onCard)), accountOfSms(user, originalOf(unnamed))]),
    ).resolves.toStrictEqual([card, null]);
    expect(unnamed.detail?.outcome).toBe('unrouted');
    expect(model.requests).toHaveLength(1);
  });

  it('shares one learning rate with statements: a statement call counts against SMS', async () => {
    const user = await createTestUser('sms-rate');
    users.push(user);
    await asUser(user, async (ctx) => reserveFormatCall(ctx, 'statement_format', 1));
    await expect(asUser(user, async (ctx) => reserveFormatCall(ctx, 'sms_format', 1))).rejects.toMatchObject({
      code: 'rate_limited',
    });
  });

  it('records the call as SMS learning, on the rate it shares with statements', async () => {
    const { user } = await boundUser('sms-kind', users);
    const model = scriptedSms(PURCHASE_ANSWER);
    await learnSms(user, originalOf(await sms(user, PURCHASE_SMS, PURCHASE_RECEIVED)), {
      ports: model.ports,
      deps: deps(model.steps),
    });
    await expect(callKinds(user)).resolves.toStrictEqual(['sms_format']);
  });
});

/** How many learnings posted their message. */
function postedCount(results: readonly PromiseSettledResult<{ transactionId: string | null }>[]): number {
  return results.filter((r) => r.status === 'fulfilled' && r.value.transactionId !== null).length;
}

describe('learning one message, carefully', () => {
  const users: TestUser[] = [];
  afterAll(async () => {
    await deleteTestUsers(...users);
  });

  it('posts a message once when two learnings of it run together', async () => {
    const { user } = await boundUser('sms-learn-twice', users);
    const stored = originalOf(await sms(user, PURCHASE_SMS, PURCHASE_RECEIVED));
    const [first, second] = [scriptedSms(PURCHASE_ANSWER), scriptedSms(PURCHASE_ANSWER)];
    const results = await Promise.allSettled([
      learnSms(user, stored, { ports: first.ports, deps: deps(first.steps) }),
      learnSms(user, stored, { ports: second.ports, deps: deps(second.steps) }),
    ]);
    expect(postedCount(results)).toBe(1);
    await expect(smsCounts(user)).resolves.toMatchObject({ transactions: 1 });
  });

  it('posts a message once when two learnings of a message its wording already reads run together', async () => {
    const { user } = await boundUser('sms-learn-read-twice', users);
    // Stored before its wording was learned: listed to learn, though a saved wording now reads it.
    const listed = originalOf(await sms(user, PURCHASE_SMS_AGAIN, PURCHASE_AGAIN_RECEIVED));
    const model = scriptedSms(PURCHASE_ANSWER);
    await learnSms(user, originalOf(await sms(user, PURCHASE_SMS, PURCHASE_RECEIVED)), {
      ports: model.ports,
      deps: deps(model.steps),
    });
    const [first, second] = [scriptedSms(PURCHASE_ANSWER), scriptedSms(PURCHASE_ANSWER)];
    const results = await Promise.allSettled([
      learnSms(user, listed, { ports: first.ports, deps: deps(first.steps) }),
      learnSms(user, listed, { ports: second.ports, deps: deps(second.steps) }),
    ]);
    expect([postedCount(results), first.requests.length + second.requests.length]).toStrictEqual([1, 0]);
    await expect(smsCounts(user)).resolves.toMatchObject({ transactions: 2 });
  });

  it('refuses to learn from a sender the person did not add, a plug-in bank’s included: nothing sent', async () => {
    const user = await createTestUser('sms-learn-unbound-plugin');
    users.push(user);
    await createBank(user, { name: 'Sample ComBank', bankCode: 'combank' });
    const stored = await storedSms(
      user,
      'Dear Cardholder, your SAMPLE statement for card ending #1234 is now ready.',
      PURCHASE_RECEIVED,
      'COMBANK',
    );
    const model = scriptedSms(PURCHASE_ANSWER);
    await expect(
      learnSms(user, stored, { ports: model.ports, deps: deps(model.steps) }),
    ).rejects.toMatchObject({
      code: 'invalid_input',
      message: 'Nett learns a wording only from a sender you added. Add this sender under Bank SMS first.',
    });
    expect([model.steps, model.requests]).toStrictEqual([[], []]);
    await expect(smsCounts(user)).resolves.toMatchObject({ calls: 0 });
  });

  it('refuses to learn from a sender bound to an archived account, even one a plug-in now claims: nothing sent', async () => {
    const user = await createTestUser('sms-learn-archived');
    users.push(user);
    const archived = await createBank(user, { name: 'Sample savings', bankCode: 'samplebank' });
    await createBank(user, { name: 'Sample test bank', bankCode: testBank.bankCode });
    await asUser(user, async (ctx) => bindSmsSender(ctx, { sender: 'TESTBANK', accountId: archived }));
    await asUser(user, async (ctx) => archiveAccount(ctx, archived));
    const stored = await storedSms(
      user,
      'Dear Customer, your SAMPLE notice for card ending #4321 is ready.',
      PURCHASE_RECEIVED,
      'TESTBANK',
    );
    const model = scriptedSms(PURCHASE_ANSWER);
    const restore = swapParsersForTests([testBank]);
    try {
      await expect(
        learnSms(user, stored, { ports: model.ports, deps: deps(model.steps) }),
      ).rejects.toMatchObject({
        code: 'invalid_input',
        message: 'This sender’s account is archived, so Nett doesn’t learn from its messages.',
      });
    } finally {
      restore();
    }
    expect([model.steps, model.requests]).toStrictEqual([[], []]);
  });

  it('says a message is too long to learn from in its own words, not as a security message', async () => {
    const { user } = await boundUser('sms-learn-long', users);
    const stored = await storedSms(
      user,
      `Debited LKR 10.00 at SAMPLE SHOP ${'x'.repeat(420)}`,
      PURCHASE_RECEIVED,
    );
    const model = scriptedSms(PURCHASE_ANSWER);
    await expect(
      learnSms(user, stored, { ports: model.ports, deps: deps(model.steps) }),
    ).rejects.toMatchObject({
      code: 'invalid_input',
      message: 'This message is too long for Nett to learn its wording.',
    });
  });

  it('logs SMS learning under its own prompt version', async () => {
    const { user } = await boundUser('sms-learn-version', users);
    const model = scriptedSms(PURCHASE_ANSWER);
    await learnSms(user, originalOf(await sms(user, PURCHASE_SMS, PURCHASE_RECEIVED)), {
      ports: model.ports,
      deps: deps(model.steps),
    });
    await expect(callVersions(user)).resolves.toStrictEqual(['format-sms-1']);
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
    ['nothing', ' - . ', 'invalid_input'],
    ['a plug-in bank’s sender, however written', 'Com-Bank', 'invalid_input'],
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

  it('binds "0771234567", and a text from "+94 77 123 4567" is stored and listed as that sender', async () => {
    const user = await createTestUser('sms-bind-number');
    users.push(user);
    const bank = await createBank(user, { name: 'Sample savings', bankCode: 'samplebank' });
    await asUser(user, async (ctx) => bindSmsSender(ctx, { sender: '0771234567', accountId: bank }));
    const stored = await sms(user, PURCHASE_SMS, PURCHASE_RECEIVED, '+94 77 123 4567');
    expect(stored).toMatchObject({ status: 'accepted' });
    await expect(senderOfSms(user, originalOf(stored))).resolves.toBe('+94771234567');
    await expect(asUser(user, async (ctx) => listSmsSenders(ctx))).resolves.toStrictEqual([
      { sender: '+94771234567', accountId: bank },
    ]);
  });

  it('drops a bound sender’s security message unstored, as security, so Capture health counts it', async () => {
    const { user } = await boundUser('sms-bound-security', users);
    await expect(sms(user, SECURITY_SMS, PURCHASE_RECEIVED)).resolves.toStrictEqual({
      status: 'dropped',
      detail: { outcome: 'security' },
    });
    await expect(smsCounts(user)).resolves.toMatchObject({ originals: 0 });
  });

  it('unbinds, and the sender is dropped unstored again', async () => {
    const { user } = await boundUser('sms-unbind', users);
    await asUser(user, async (ctx) => unbindSmsSender(ctx, ' sample bnk '));
    await expect(sms(user, PURCHASE_SMS, PURCHASE_RECEIVED)).resolves.toMatchObject({ status: 'dropped' });
    await expect(asUser(user, async (ctx) => listSmsSenders(ctx))).resolves.toStrictEqual([]);
  });

  it('refuses binding and unbinding in the shared demo workspace', async () => {
    const user = await createTestUser('sms-bind-demo');
    users.push(user);
    const bank = await createBank(user, { name: 'Sample savings', bankCode: 'samplebank' });
    await testSql()`update nett.profiles set is_demo = true where owner_id = ${user.userId}`;
    await expect(
      asUser(user, async (ctx) => bindSmsSender(ctx, { sender: 'SAMPLEBNK', accountId: bank })),
    ).rejects.toMatchObject({ code: 'permission_denied' });
    await expect(asUser(user, async (ctx) => unbindSmsSender(ctx, 'SAMPLEBNK'))).rejects.toMatchObject({
      code: 'permission_denied',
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
