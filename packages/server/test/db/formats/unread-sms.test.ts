/**
 * The bank messages nothing read, from a sender the person bound (D-132), listed so the person can
 * ask Nett to learn their wording (docs/learned-formats.md §8.2): newest first, the person's own
 * only, and gone once a plug-in or a learned wording reads them, or once the sender is unbound or
 * its account archived (learning would refuse them then). Synthetic data only; each test makes its
 * own users.
 */
import { afterAll, describe, expect, it } from 'vitest';
import {
  PURCHASE_AGAIN_RECEIVED,
  PURCHASE_ANSWER,
  PURCHASE_RECEIVED,
  PURCHASE_SMS,
  PURCHASE_SMS_AGAIN,
} from '@nett/core/formats/fixtures/sms.ts';
import { COMBANK_SAMPLES, COMBANK_SENDER } from '@nett/core/parsers/banks/combank/fixtures/sms.ts';
import { archiveAccount } from '../../../src/accounts.ts';
import { unreadBoundSms } from '../../../src/formats.ts';
import type { UnreadSms } from '../../../src/formats.ts';
import { unbindSmsSender } from '../../../src/formats/senders.ts';
import { asUser, createTestUser, deleteTestUsers } from '../helpers.ts';
import type { TestUser } from '../helpers.ts';
import { createBank, deps } from './learn-kit.ts';
import { boundUser, learnSms, originalOf, scriptedSms, sms } from './sms-kit.ts';

/** The list as Settings reads it: a read-only transaction, through RLS. */
async function unread(user: TestUser, limit?: number): Promise<UnreadSms[]> {
  return asUser(user, async (ctx) => unreadBoundSms(ctx, limit === undefined ? {} : { limit }), {
    readOnly: true,
  });
}

describe('unreadBoundSms', () => {
  const users: TestUser[] = [];
  afterAll(async () => {
    await deleteTestUsers(...users);
  });

  it('lists a bound sender’s message nothing read: its sender, when it arrived, its text and account', async () => {
    const { user, bank } = await boundUser('unread-listed', users);
    const stored = await sms(user, PURCHASE_SMS, PURCHASE_RECEIVED);
    expect(stored).toMatchObject({ status: 'accepted', detail: { outcome: 'ignored' } });
    await expect(unread(user)).resolves.toStrictEqual([
      {
        originalId: originalOf(stored),
        sender: 'SAMPLEBNK',
        receivedAt: new Date(PURCHASE_RECEIVED).toISOString(),
        text: PURCHASE_SMS,
        accountId: bank,
      },
    ]);
  });

  it('lists the newest first, and no more than the limit', async () => {
    const { user } = await boundUser('unread-order', users);
    const older = originalOf(await sms(user, PURCHASE_SMS, PURCHASE_RECEIVED));
    const newer = originalOf(await sms(user, PURCHASE_SMS_AGAIN, PURCHASE_AGAIN_RECEIVED));
    await expect(unread(user).then((list) => list.map((m) => m.originalId))).resolves.toStrictEqual([
      newer,
      older,
    ]);
    await expect(unread(user, 1).then((list) => list.map((m) => m.originalId))).resolves.toStrictEqual([
      newer,
    ]);
  });

  it('refuses a limit that is not a whole number from 1 to 100', async () => {
    const user = await createTestUser('unread-limit');
    users.push(user);
    await expect(unread(user, 0)).rejects.toMatchObject({ code: 'invalid_input' });
    await expect(unread(user, 101)).rejects.toMatchObject({ code: 'invalid_input' });
    await expect(unread(user, 1.5)).rejects.toMatchObject({ code: 'invalid_input' });
    await expect(unread(user, 100)).resolves.toStrictEqual([]);
  });

  it('leaves out what a plug-in read, and a plug-in sender’s message no one bound', async () => {
    const { user } = await boundUser('unread-plugin', users);
    await createBank(user, {
      name: 'ComBank savings',
      bankCode: 'combank',
      aliases: [{ kind: 'card_last4', value: '1234' }],
    });
    await expect(
      sms(user, COMBANK_SAMPLES.purchaseLkr, '2026-11-17T14:35:00+05:30', COMBANK_SENDER),
    ).resolves.toMatchObject({ status: 'accepted' });
    await expect(
      sms(user, COMBANK_SAMPLES.cancelled, '2026-11-17T15:00:00+05:30', COMBANK_SENDER),
    ).resolves.toMatchObject({ status: 'accepted' });
    await expect(unread(user)).resolves.toStrictEqual([]);
  });

  it('leaves out a message once a learned wording read it, and the next one in that wording', async () => {
    const { user } = await boundUser('unread-learned', users);
    const first = originalOf(await sms(user, PURCHASE_SMS, PURCHASE_RECEIVED));
    await expect(unread(user).then((list) => list.map((m) => m.originalId))).resolves.toStrictEqual([first]);
    const model = scriptedSms(PURCHASE_ANSWER);
    await expect(
      learnSms(user, first, { ports: model.ports, deps: deps(model.steps) }),
    ).resolves.toMatchObject({
      status: 'learned',
    });
    await expect(sms(user, PURCHASE_SMS_AGAIN, PURCHASE_AGAIN_RECEIVED)).resolves.toMatchObject({
      status: 'accepted',
      detail: { outcome: 'estimated' },
    });
    await expect(unread(user)).resolves.toStrictEqual([]);
  });

  it('leaves out a message learning found no payment in, so it is not offered again', async () => {
    const { user } = await boundUser('unread-no-payment', users);
    const stored = originalOf(await sms(user, PURCHASE_SMS, PURCHASE_RECEIVED));
    const model = scriptedSms({ is_transaction: false, kind: null, slots: [] });
    await learnSms(user, stored, { ports: model.ports, deps: deps(model.steps) });
    await expect(unread(user)).resolves.toStrictEqual([]);
  });

  it('leaves out a sender’s messages once the sender is unbound', async () => {
    const { user } = await boundUser('unread-unbound', users);
    await sms(user, PURCHASE_SMS, PURCHASE_RECEIVED);
    await asUser(user, async (ctx) => unbindSmsSender(ctx, 'SAMPLEBNK'));
    await expect(unread(user)).resolves.toStrictEqual([]);
  });

  it('leaves out a sender’s messages while its account is archived, as learning would refuse them', async () => {
    const { user, bank } = await boundUser('unread-archived', users);
    await sms(user, PURCHASE_SMS, PURCHASE_RECEIVED);
    await asUser(user, async (ctx) => archiveAccount(ctx, bank));
    await expect(unread(user)).resolves.toStrictEqual([]);
  });

  it('never lists another person’s messages, even from the same sender', async () => {
    const [mine, theirs] = await Promise.all([
      boundUser('unread-mine', users),
      boundUser('unread-theirs', users),
    ]);
    const own = originalOf(await sms(mine.user, PURCHASE_SMS, PURCHASE_RECEIVED));
    const other = originalOf(await sms(theirs.user, PURCHASE_SMS_AGAIN, PURCHASE_AGAIN_RECEIVED));
    await expect(
      Promise.all([unread(mine.user), unread(theirs.user)]).then((lists) =>
        lists.map((list) => list.map((m) => [m.originalId, m.accountId])),
      ),
    ).resolves.toStrictEqual([[[own, mine.bank]], [[other, theirs.bank]]]);
  });
});
