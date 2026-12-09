/**
 * Unsure bank messages are held, never guessed (D-132): a message a learned wording matches but
 * cannot read surely, and the example of a wording learning refused, are held with nothing posted
 * until the person answers. The answer posts through the normal path once; answering again, or
 * after "not a transaction", changes nothing. Recorded synthetic answers; each test its own user.
 */
import { afterAll, describe, expect, it } from 'vitest';
import {
  PURCHASE_AGAIN_RECEIVED,
  PURCHASE_ANSWER,
  PURCHASE_AS_CREDIT,
  PURCHASE_RECEIVED,
  PURCHASE_SMS,
  PURCHASE_SMS_AGAIN,
} from '@nett/core/formats/fixtures/sms.ts';
import { answerUnsureSms } from '../../../src/formats/unsure-sms.ts';
import type { UnsureSmsAnswer } from '../../../src/formats/unsure-sms.ts';
import { asUser, deleteTestUsers } from '../helpers.ts';
import type { TestUser } from '../helpers.ts';
import { deps } from './learn-kit.ts';
import { boundUser, learnSms, originalOf, scriptedSms, SMS_NOW, sms, smsCounts } from './sms-kit.ts';

/** The second purchase with a date no calendar has: the wording matches, the date does not read. */
const UNREADABLE_DATE = PURCHASE_SMS_AGAIN.replace('16/11/26', '39/19/26');

interface Held {
  status: string;
  error: string | null;
  reason: string | null;
}

async function heldState(user: TestUser, originalId: string): Promise<Held> {
  return asUser(user, async (ctx) => {
    const [row] = await ctx.tx<Held[]>`
      select status::text as status, parse->>'error' as error, parse->'held'->>'reason' as reason
      from nett.originals where id = ${originalId}`;
    if (row === undefined) throw new Error('no original');
    return row;
  });
}

async function answer(user: TestUser, originalId: string, given: UnsureSmsAnswer) {
  return asUser(user, async (ctx) => answerUnsureSms(ctx, { originalId, answer: given }), { now: SMS_NOW });
}

/** The person's answer for the unreadable purchase: money out, on the bound account. */
function post(bank: string): Extract<UnsureSmsAnswer, { kind: 'post' }> {
  return {
    kind: 'post',
    direction: 'out',
    accountId: bank,
    amount: { minor: 64_000, currency: 'LKR' },
    date: '2026-11-16',
    merchant: 'SAMPLE BAKERY NUGEGODA',
  };
}

describe('unsure bank messages: held until the person answers', () => {
  const users: TestUser[] = [];
  afterAll(async () => {
    await deleteTestUsers(...users);
  });

  /** A bound sender whose purchase wording is learned, and a later message it cannot read surely. */
  async function heldRead(label: string): Promise<{ user: TestUser; bank: string; originalId: string }> {
    const { user, bank } = await boundUser(label, users);
    const model = scriptedSms(PURCHASE_ANSWER);
    await learnSms(user, originalOf(await sms(user, PURCHASE_SMS, PURCHASE_RECEIVED)), {
      ports: model.ports,
      deps: deps(model.steps),
    });
    const unsure = await sms(user, UNREADABLE_DATE, PURCHASE_AGAIN_RECEIVED);
    return { user, bank, originalId: originalOf(unsure) };
  }

  it('holds a message its learned wording matches but cannot read surely, and posts nothing', async () => {
    const { user, originalId } = await heldRead('sms-unsure-read');
    await expect(heldState(user, originalId)).resolves.toStrictEqual({
      status: 'unrouted',
      error: 'learned_unsure',
      reason: 'read',
    });
    await expect(smsCounts(user)).resolves.toMatchObject({ transactions: 1 });
  });

  it('holds the example of a wording learning refused, and posts nothing', async () => {
    const { user } = await boundUser('sms-unsure-wording', users);
    const stored = originalOf(await sms(user, PURCHASE_SMS, PURCHASE_RECEIVED));
    const model = scriptedSms(PURCHASE_AS_CREDIT);
    await expect(
      learnSms(user, stored, { ports: model.ports, deps: deps(model.steps) }),
    ).resolves.toMatchObject({ status: 'refused', outcome: 'unrouted', failure: 'unsure' });
    await expect(heldState(user, stored)).resolves.toStrictEqual({
      status: 'unrouted',
      error: 'learned_unsure',
      reason: 'wording',
    });
    await expect(smsCounts(user)).resolves.toMatchObject({ transactions: 0 });
  });

  it('posts the answer once through the normal path; answering again changes nothing', async () => {
    const { user, bank, originalId } = await heldRead('sms-unsure-answer');
    const first = await answer(user, originalId, post(bank));
    expect([first.replay, first.outcome, first.transactionId === null]).toStrictEqual([
      false,
      'estimated',
      false,
    ]);
    const again = await answer(user, originalId, post(bank));
    expect([again.replay, again.transactionId]).toStrictEqual([true, null]);
    await expect(smsCounts(user)).resolves.toMatchObject({ transactions: 2 });
    await expect(heldState(user, originalId)).resolves.toMatchObject({ status: 'parsed', error: null });
  });

  it('takes "not a transaction": nothing posts, and a later answer changes nothing', async () => {
    const { user, bank, originalId } = await heldRead('sms-unsure-not');
    await expect(answer(user, originalId, { kind: 'not_a_transaction' })).resolves.toMatchObject({
      replay: false,
      outcome: 'ignored',
    });
    await expect(answer(user, originalId, post(bank))).resolves.toMatchObject({ replay: true });
    await expect(smsCounts(user)).resolves.toMatchObject({ transactions: 1 });
  });

  it.each([
    ['no amount', { minor: 0, currency: 'LKR' }, '2026-11-16'],
    ['a date after today', { minor: 64_000, currency: 'LKR' }, '2026-12-31'],
    ['a date that is not one', { minor: 64_000, currency: 'LKR' }, '2026-02-30'],
  ] as const)('refuses an answer with %s, and the message stays held', async (name, amount, date) => {
    const { user, bank, originalId } = await heldRead(`sms-unsure-bad-${name.length}`);
    const given: UnsureSmsAnswer = { ...post(bank), amount, date };
    await expect(answer(user, originalId, given)).rejects.toMatchObject({ code: 'invalid_input' });
    await expect(heldState(user, originalId)).resolves.toMatchObject({ error: 'learned_unsure' });
  });
});
