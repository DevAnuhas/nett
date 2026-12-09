/**
 * A message read by a learned wording (D-132) goes through the same bank feed join and hold as a
 * plug-in's (D-128): a purchase the feed already booked with a tip is held the same way, with the
 * same facts, on the account it is for. Synthetic data and a recorded synthetic model answer only.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { SmsTemplateOutput } from '@nett/core/formats/sms.ts';
import { ingest, review } from '@nett/server';
import { bindSmsSender } from '@nett/server/formats/senders.ts';
import { asUser, deleteTestUsers } from '../../../server/test/db/helpers.ts';
import type { TestUser } from '../../../server/test/db/helpers.ts';
import { deps } from '../../../server/test/db/formats/learn-kit.ts';
import { learnSms, originalOf, scriptedSms } from '../../../server/test/db/formats/sms-kit.ts';
import { booked, feedKit, NOW, swapParsersForTests, testBank } from './feed-kit.ts';
import type { FeedWorld } from './feed-kit.ts';

const LKR = (minor: number) => ({ minor, currency: 'LKR' });

/** The same cafe purchase as the plug-in's, in a bank's own words, from a sender the person bound. */
/** It names no card or account: the sender is bound, so the binding says which account (D-132). */
const CAFE_SMS =
  'Lanka Sample Bank: your card was used for LKR 10.00 at SAMPLE CAFE on 03/12/26 at 02:30 PM.';

const CAFE_WORDING: SmsTemplateOutput = {
  is_transaction: true,
  kind: 'card_purchase',
  slots: [
    { name: 'currency', text: 'LKR' },
    { name: 'amount', text: '##.##' },
    { name: 'merchant', text: 'SAMPLE CAFE' },
    { name: 'date', text: '##/##/##' },
    { name: 'time', text: '##:## PM' },
  ],
};

/** The same wording answered as money in: the bank's own words ("used") refuse it, so it is asked. */
const CAFE_AS_CREDIT: SmsTemplateOutput = { ...CAFE_WORDING, kind: 'account_credit' };

/** Held messages without the ids that differ between two people (their original and account). */
function facts(held: unknown): unknown[] {
  if (!Array.isArray(held)) throw new TypeError('held messages are a list');
  const list: unknown[] = held;
  return list.map((message) => {
    if (typeof message !== 'object' || message === null) throw new TypeError('a held message is an object');
    const entries: [string, unknown][] = Object.entries(message);
    return Object.fromEntries(entries.filter(([key]) => key !== 'originalId' && key !== 'accountId'));
  });
}

/** Answers the person's one sms_unsure question with its first "money out" option. */
async function answerMoneyOut(user: TestUser): Promise<void> {
  await asUser(
    user,
    async (ctx) => {
      const open = await review.listOpenQuestions(ctx);
      const card = open.find((q) => q.kind === 'sms_unsure');
      const out = card?.options.find((o) => o.action.type === 'sms_out');
      if (card === undefined || out === undefined) throw new Error('no sms_unsure question to answer');
      await review.answerQuestion(ctx, { questionId: card.id, answer: { optionId: out.id } });
    },
    { now: NOW },
  );
}

describe('a learned wording’s message and the bank feed', () => {
  const users: TestUser[] = [];
  let restore: () => void;
  beforeAll(() => {
    restore = swapParsersForTests([testBank]);
  });
  afterAll(async () => {
    restore();
    await deleteTestUsers(...users);
  });
  const { workspace, feed, ingestSms, heldMessages } = feedKit(users);

  /** A world whose feed booked the cafe purchase with a tip (Rs 10.80). */
  async function tippedCafe(): Promise<FeedWorld> {
    const world = await workspace();
    await feed(world, { ...world.batch, rows: [booked({ amount: LKR(-1080), description: 'Sample cafe' })] });
    return world;
  }

  it('is held over a feed posting exactly as a plug-in bank’s message is', async () => {
    const plugin = await tippedCafe();
    await ingestSms(plugin, { type: 'purchase', amount: '10.00', merchant: 'SAMPLE CAFE' });

    const learned = await tippedCafe();
    await asUser(learned.user, async (ctx) =>
      bindSmsSender(ctx, { sender: 'SAMPLEBNK', accountId: learned.bankId }),
    );
    const stored = await asUser(
      learned.user,
      async (ctx) =>
        ingest.ingestSms(ctx, {
          text: CAFE_SMS,
          sender: 'SAMPLEBNK',
          receivedAt: '2026-12-03T09:00:00Z',
          via: 'test',
        }),
      { now: NOW },
    );
    const model = scriptedSms(CAFE_WORDING);
    const result = await learnSms(learned.user, originalOf(stored), {
      ports: model.ports,
      deps: deps(model.steps),
      now: NOW,
    });
    expect(result).toMatchObject({ status: 'learned', outcome: 'unrouted' });

    const [pluginHeld, learnedHeld] = await Promise.all([heldMessages(plugin), heldMessages(learned)]);
    expect(facts(learnedHeld)).toStrictEqual(facts(pluginHeld));
    expect(facts(pluginHeld)).toMatchObject([{ reason: 'bank_feed_overlap', amount: LKR(-1000) }]);
    expect([learnedHeld, pluginHeld]).toMatchObject([
      [{ accountId: learned.bankId }],
      [{ accountId: plugin.bankId }],
    ]);
  });

  it('holds an unsure message answered as money out over the feed posting, as a plug-in’s is held', async () => {
    const plugin = await tippedCafe();
    await ingestSms(plugin, { type: 'purchase', amount: '10.00', merchant: 'SAMPLE CAFE' });

    const learned = await tippedCafe();
    await asUser(learned.user, async (ctx) =>
      bindSmsSender(ctx, { sender: 'SAMPLEBNK', accountId: learned.bankId }),
    );
    const stored = await asUser(
      learned.user,
      async (ctx) =>
        ingest.ingestSms(ctx, {
          text: CAFE_SMS,
          sender: 'SAMPLEBNK',
          receivedAt: '2026-12-03T09:00:00Z',
          via: 'test',
        }),
      { now: NOW },
    );
    const model = scriptedSms(CAFE_AS_CREDIT);
    await expect(
      learnSms(learned.user, originalOf(stored), { ports: model.ports, deps: deps(model.steps), now: NOW }),
    ).resolves.toMatchObject({ status: 'refused', outcome: 'unrouted' });
    await answerMoneyOut(learned.user);

    const [pluginHeld, learnedHeld] = await Promise.all([heldMessages(plugin), heldMessages(learned)]);
    expect(facts(learnedHeld)).toStrictEqual(facts(pluginHeld));
  });
});
