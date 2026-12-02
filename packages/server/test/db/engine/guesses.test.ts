/**
 * Best guesses through the real pipeline (§6.1): a spending question says why it guessed (history,
 * a merchant word, the most used category over 90 days), and a person is only offered on evidence.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { addTransaction } from '../../../src/entries.ts';
import { ingestSms } from '../../../src/ingest.ts';
import { answerQuestion, getQuestion } from '../../../src/review.ts';
import { swapParsersForTests } from '../../../src/engine/parsers.ts';
import { asUser, createTestUser, deleteTestUsers } from '../helpers.ts';
import type { TestUser } from '../helpers.ts';
import { createBank, createPlace, NOW, placeId, questionsOf } from './helpers.ts';
import { sms, testBank } from './testbank.ts';

/** The question raised about this SMS, as [best label, its hint] plus every label. */
async function ask(user: TestUser, fields: Record<string, string>) {
  const at = fields.at ?? '2026-11-30T12:00:00+05:30';
  const result = await asUser(
    user,
    async (ctx) =>
      ingestSms(ctx, {
        text: sms({ acct: '0001', card: '1234', ccy: 'LKR', at, ...fields }),
        sender: 'TESTBANK',
        receivedAt: at,
        via: 'test',
      }),
    { now: NOW },
  );
  const transactionId = result.detail?.transactionId ?? null;
  const open = await questionsOf(user);
  const question = open.find((q) => q.transaction_id === transactionId);
  if (!question) throw new Error('no question about the SMS');
  const card = await asUser(user, async (ctx) => getQuestion(ctx, question.id));
  const top = card.options.find((o) => o.id === card.bestOptionId);
  return { id: card.id, best: [top?.label, top?.hint], labels: card.options.map((o) => o.label) };
}

async function spend(user: TestUser, category: string, date: string): Promise<void> {
  await asUser(
    user,
    async (ctx) =>
      addTransaction(ctx, {
        amount: { minor: 100_000, currency: 'LKR' },
        direction: 'out',
        description: 'Sample spend',
        date,
        categoryId: await placeId(ctx, category),
      }),
    { now: NOW },
  );
}

describe('best guesses', () => {
  const users: TestUser[] = [];
  let restore: () => void;
  beforeAll(() => {
    restore = swapParsersForTests([testBank]);
  });
  afterAll(async () => {
    restore();
    await deleteTestUsers(...users);
  });

  async function cardholder(label: string): Promise<TestUser> {
    const user = await createTestUser(label);
    users.push(user);
    await createBank(user, {
      name: 'Test card',
      aliases: [
        { kind: 'card_last4', value: '1234' },
        { kind: 'account_suffix', value: '0001' },
      ],
    });
    return user;
  }

  it('reads a merchant word and says so', async () => {
    const user = await cardholder('guess-word');
    const q = await ask(user, { type: 'purchase', amount: '850.00', merchant: 'SAMPLE CAFE' });
    expect(q.best).toStrictEqual(['Eating out', 'Looks like a café or restaurant']);
  });

  it('follows the last visit once the user answered it', async () => {
    const user = await cardholder('guess-history');
    const first = await ask(user, { type: 'purchase', amount: '850.00', merchant: 'SAMPLE SHOP' });
    await asUser(user, async (ctx) =>
      answerQuestion(ctx, {
        questionId: first.id,
        answer: {
          custom: { type: 'categorize', categoryId: await placeId(ctx, 'Health') },
          saveAsRule: false,
        },
      }),
    );
    const second = await ask(user, {
      type: 'purchase',
      amount: '900.00',
      merchant: 'SAMPLE SHOP',
      at: '2026-11-30T18:00:00+05:30',
    });
    expect(second.best).toStrictEqual(['Health', 'Like your last visit']);
  });

  it('falls back to the category used most over the last 90 days, today included', async () => {
    const user = await cardholder('guess-most');
    // 2 Dec: the window starts on 4 Sep. Two Rent spends a day earlier do not count; one Shopping does.
    await spend(user, 'Rent', '2026-09-03');
    await spend(user, 'Rent', '2026-09-03');
    await spend(user, 'Shopping', '2026-09-04');
    const q = await ask(user, { type: 'purchase', amount: '850.00', merchant: 'SAMPLE TRADERS' });
    expect(q.best).toStrictEqual(['Shopping', 'Your most used category']);
  });

  it('never offers a person a transfer names only by surname', async () => {
    const user = await cardholder('guess-surname');
    await createPlace(user, 'person', 'Kamal Silva', []);
    const [mason, kamal] = [
      await ask(user, { type: 'transfer', amount: '15,000.00', ref: 'R SILVA MASON' }),
      await ask(user, {
        type: 'transfer',
        amount: '16,000.00',
        ref: 'K SILVA',
        at: '2026-11-30T19:00:00+05:30',
      }),
    ];
    expect({
      mason: mason.labels.filter((l) => l.includes('Kamal')),
      kamal: kamal.best[0],
    }).toStrictEqual({ mason: [], kamal: 'Kamal Silva owes me' });
  });
});
