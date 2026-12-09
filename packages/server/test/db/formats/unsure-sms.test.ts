/**
 * Unsure bank messages become a question, never a guess (D-132): a message a learned wording
 * matches but cannot read surely, and the example of a wording learning refused, are held with
 * nothing posted and asked as a single `sms_unsure` question installed builds show and answer by
 * option id. Each option posts once, on its account and in its direction; "Not a payment" posts
 * nothing; a second answer is the existing already-answered refusal. Synthetic data only.
 */
import { afterAll, describe, expect, it } from 'vitest';
import {
  balanceAsAmount,
  PURCHASE_AGAIN_RECEIVED,
  PURCHASE_ANSWER,
  PURCHASE_AS_CREDIT,
  PURCHASE_RECEIVED,
  PURCHASE_SMS,
  PURCHASE_SMS_AGAIN,
  PURCHASE_SMS_UNKNOWN_CARD,
  PURCHASE_SWAPPED_AS_CREDIT,
  REFUND_AS_CREDIT,
  REFUND_RECEIVED,
  REFUND_SMS,
  TWO_FIGURES_DECIMAL,
  TWO_FIGURES_RECEIVED,
} from '@nett/core/formats/fixtures/sms.ts';
import type { OptionAction } from '@nett/core/types.ts';
import type { QuestionCard } from '../../../src/contracts.ts';
import { unbindSmsSender } from '../../../src/formats/senders.ts';
import { unreadBoundSms } from '../../../src/formats/unread-sms.ts';
import { answerQuestion, listOpenQuestions } from '../../../src/review.ts';
import { asUser, deleteTestUsers } from '../helpers.ts';
import type { TestUser } from '../helpers.ts';
import { deps } from './learn-kit.ts';
import { boundUser, learnSms, originalOf, scriptedSms, SMS_NOW, sms, smsCounts } from './sms-kit.ts';

/** The second purchase with a date no calendar has: the wording matches, the date does not read. */
const UNREADABLE_DATE = PURCHASE_SMS_AGAIN.replace('16/11/26', '39/19/26');

async function question(user: TestUser): Promise<QuestionCard> {
  const open = await asUser(user, async (ctx) => listOpenQuestions(ctx), { now: SMS_NOW });
  const found = open.filter((q) => q.kind === 'sms_unsure');
  const [only, ...more] = found;
  if (only === undefined || more.length > 0) {
    throw new Error(`expected one sms_unsure question, found ${found.length}`);
  }
  return only;
}

/** The option whose action is exactly this one. */
function optionFor(card: QuestionCard, action: OptionAction): string {
  const option = card.options.find((o) => JSON.stringify(o.action) === JSON.stringify(action));
  if (option === undefined) throw new Error(`no option ${JSON.stringify(action)}`);
  return option.id;
}

async function answer(user: TestUser, card: QuestionCard, optionId: string) {
  return asUser(user, async (ctx) => answerQuestion(ctx, { questionId: card.id, answer: { optionId } }), {
    now: SMS_NOW,
  });
}

/** A stored message's status and what its parse record says was unsure, and who read it. */
async function recordOf(
  user: TestUser,
  originalId: string,
): Promise<{ status: string; unsure: string | null; parser: string | null }> {
  return asUser(user, async (ctx) => {
    const [row] = await ctx.tx<{ status: string; unsure: string | null; parser: string | null }[]>`
      select status::text as status, parse->>'unsure' as unsure, parse->>'parser' as parser
      from nett.originals where id = ${originalId}`;
    if (row === undefined) throw new Error('no original');
    return row;
  });
}

/** The ledger lines on one account, oldest first: the money that landed there. */
async function linesOn(user: TestUser, accountId: string): Promise<number[]> {
  return asUser(user, async (ctx) => {
    const rows = await ctx.tx<{ amount_minor: string }[]>`
      select l.amount_minor::text from nett.ledger_lines l join nett.transactions t on t.id = l.transaction_id
      where l.account_id = ${accountId} order by t.created_at, l.id`;
    return rows.map((r) => Number(r.amount_minor));
  });
}

describe('unsure bank messages: a question installed builds can show and answer', () => {
  const users: TestUser[] = [];
  afterAll(async () => {
    await deleteTestUsers(...users);
  });

  /** A bound sender whose purchase wording is learned, and a later message it cannot read surely. */
  async function unsureRead(label: string): Promise<{ user: TestUser; bank: string }> {
    const { user, bank } = await boundUser(label, users);
    const model = scriptedSms(PURCHASE_ANSWER);
    await learnSms(user, originalOf(await sms(user, PURCHASE_SMS, PURCHASE_RECEIVED)), {
      ports: model.ports,
      deps: deps(model.steps),
    });
    const unsure = await sms(user, UNREADABLE_DATE, PURCHASE_AGAIN_RECEIVED);
    if (unsure.detail?.outcome !== 'unrouted') throw new Error(`not held: ${JSON.stringify(unsure)}`);
    return { user, bank };
  }

  it('asks a single question about an unsure reading, and posts nothing until it is answered', async () => {
    const { user, bank } = await unsureRead('sms-ask-read');
    const card = await question(user);
    expect(card).toMatchObject({
      prompt: 'A bank text said Rs 640.00 on Sample savings. What was it?',
      amount: { minor: 64_000, currency: 'LKR' },
      urgent: false,
      transaction: null,
    });
    expect(card.options.map((o) => [o.label, o.action, o.rulable])).toStrictEqual([
      ['Rs 640.00 out of Sample savings', { type: 'sms_out', accountId: bank }, false],
      ['Rs 640.00 into Sample savings', { type: 'sms_in', accountId: bank }, false],
      ['Not a payment', { type: 'sms_dismiss' }, false],
    ]);
    await expect(smsCounts(user)).resolves.toMatchObject({ transactions: 1 });
  });

  it.each([
    ['out of the account', 'sms_out', -64_000],
    ['into the account', 'sms_in', 64_000],
  ] as const)('posts the answer %s once, through the normal path', async (_name, type, minor) => {
    const { user, bank } = await unsureRead(`sms-ask-${type}`);
    const card = await question(user);
    const before = await linesOn(user, bank);
    const answered = await answer(user, card, optionFor(card, { type, accountId: bank }));
    await expect(linesOn(user, bank)).resolves.toStrictEqual([...before, minor]);
    await expect(answer(user, card, optionFor(card, { type, accountId: bank }))).rejects.toMatchObject({
      code: 'conflict',
    });
    await expect(linesOn(user, bank)).resolves.toHaveLength(before.length + 1);
    expect(answered.transactionId).not.toBeNull();
  });

  it('takes "Not a payment": nothing posts', async () => {
    const { user, bank } = await unsureRead('sms-ask-dismiss');
    const card = await question(user);
    const before = await linesOn(user, bank);
    await answer(user, card, optionFor(card, { type: 'sms_dismiss' }));
    await expect(linesOn(user, bank)).resolves.toStrictEqual(before);
    await expect(smsCounts(user)).resolves.toMatchObject({ transactions: 1 });
  });

  it('asks about the example of a wording learning refused, its bank’s own words first', async () => {
    const { user, bank } = await boundUser('sms-ask-wording', users);
    const stored = originalOf(await sms(user, PURCHASE_SMS, PURCHASE_RECEIVED));
    const model = scriptedSms(PURCHASE_AS_CREDIT);
    await expect(
      learnSms(user, stored, { ports: model.ports, deps: deps(model.steps) }),
    ).resolves.toMatchObject({ status: 'refused', outcome: 'unrouted', failure: 'unsure' });
    const card = await question(user);
    expect([card.amount, card.options[0]?.action, card.bestOptionId === card.options[0]?.id]).toStrictEqual([
      { minor: 125_000, currency: 'LKR' },
      { type: 'sms_out', accountId: bank },
      true,
    ]);
    await expect(smsCounts(user)).resolves.toMatchObject({ transactions: 0 });
    // The card the message names is the likely account: the prompt names it.
    expect(card.prompt).toBe('A bank text said Rs 1,250.00 on Sample savings. What was it?');
  });

  it('marks no best guess when the message names a card the person has not added, and still offers every account', async () => {
    const { user } = await boundUser('sms-ask-no-likely', users);
    const stored = originalOf(await sms(user, PURCHASE_SMS_UNKNOWN_CARD, PURCHASE_RECEIVED));
    const model = scriptedSms(PURCHASE_AS_CREDIT);
    await learnSms(user, stored, { ports: model.ports, deps: deps(model.steps) });
    const card = await question(user);
    expect([card.bestOptionId, card.options.map((o) => o.id), card.prompt]).toStrictEqual([
      '',
      ['o1', 'i1', 'n'],
      'A bank text from SAMPLEBNK said Rs 1,250.00. What was it?',
    ]);
  });

  it('marks no best guess on a refund, whose words give no direction, though its account is likely', async () => {
    const { user, bank } = await boundUser('sms-ask-refund', users);
    const stored = originalOf(await sms(user, REFUND_SMS, REFUND_RECEIVED));
    const model = scriptedSms(REFUND_AS_CREDIT);
    await learnSms(user, stored, { ports: model.ports, deps: deps(model.steps) });
    const card = await question(user);
    expect([card.bestOptionId, card.options[0]?.action, card.prompt]).toStrictEqual([
      '',
      { type: 'sms_out', accountId: bank },
      'A bank text said Rs 1,250.00 on Sample savings. What was it?',
    ]);
  });

  it('keeps a message whose amount does not read visible and retryable: ignored, its record kept, never held unseen', async () => {
    const { user } = await boundUser('sms-ask-no-amount', users);
    const model = scriptedSms(PURCHASE_ANSWER);
    await learnSms(user, originalOf(await sms(user, PURCHASE_SMS, PURCHASE_RECEIVED)), {
      ports: model.ports,
      deps: deps(model.steps),
    });
    const zero = await sms(
      user,
      PURCHASE_SMS_AGAIN.replace('LKR 640.00', 'LKR 0.00'),
      PURCHASE_AGAIN_RECEIVED,
    );
    await expect(recordOf(user, originalOf(zero))).resolves.toStrictEqual({
      status: 'ignored',
      unsure: 'amount',
      parser: 'samplebank',
    });
  });

  it.each([
    [
      'reads the balance as the amount',
      TWO_FIGURES_DECIMAL,
      TWO_FIGURES_RECEIVED,
      balanceAsAmount('#####.##'),
    ],
    [
      'swaps the amount and balance, and its kind too',
      PURCHASE_SMS,
      PURCHASE_RECEIVED,
      PURCHASE_SWAPPED_AS_CREDIT,
    ],
  ])(
    'asks nothing when a wording %s: unread, listed to learn again, its amount recorded as what was unsure',
    async (_name, text, receivedAt, careless) => {
      const { user } = await boundUser(`sms-ask-amount-${text.length}`, users);
      const stored = originalOf(await sms(user, text, receivedAt));
      const model = scriptedSms(careless);
      await expect(
        learnSms(user, stored, { ports: model.ports, deps: deps(model.steps) }),
      ).resolves.toMatchObject({ status: 'refused', outcome: 'ignored', failure: 'unsure' });
      const [open, listed] = await asUser(
        user,
        async (ctx) => Promise.all([listOpenQuestions(ctx), unreadBoundSms(ctx)]),
        { now: SMS_NOW },
      );
      expect([open, listed.map((m) => m.originalId)]).toStrictEqual([[], [stored]]);
      await expect(recordOf(user, stored)).resolves.toMatchObject({ status: 'ignored', unsure: 'amount' });
    },
  );

  it('posts an answer after the sender was unbound, on the account the person chose', async () => {
    const { user, bank } = await unsureRead('sms-ask-unbound');
    const card = await question(user);
    await asUser(user, async (ctx) => unbindSmsSender(ctx, 'SAMPLEBNK'));
    await answer(user, card, optionFor(card, { type: 'sms_out', accountId: bank }));
    await expect(linesOn(user, bank)).resolves.toContain(-64_000);
  });
});
