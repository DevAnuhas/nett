/**
 * The fixture of route-answer-lock-order.test.ts a card SMS and a route answer whose
 * candidate windows overlap on receipts waiting on Unassigned payment.
 */
import type { IngestSmsInput } from '../../../src/contracts.ts';
import type { Ctx } from '../../../src/db.ts';
import { attachReceipt } from '../../../src/entries.ts';
import { ingestSms } from '../../../src/ingest.ts';
import { asUser } from '../helpers.ts';
import type { TestUser } from '../helpers.ts';
import { createBank, NOW } from './helpers.ts';
import { sms } from './testbank.ts';

/** A test-bank card purchase at 10:00 on `day` of November 2026, received five minutes later. */
export function purchase(card: string, amount: string, day: string, merchant: string): IngestSmsInput {
  return {
    text: sms({ type: 'purchase', card, amount, ccy: 'LKR', merchant, at: `2026-11-${day}T10:00:00+05:30` }),
    sender: 'TESTBANK',
    receivedAt: `2026-11-${day}T10:05:00+05:30`,
    via: 'test',
  };
}

/** The known card's purchase on 11 Nov: its candidate window is 10-13 Nov. */
export const CARD_SMS = purchase('1234', '850.00', '11', 'SAMPLE CAFE');

/** The Shortcut's POST of `input`, as the device `token`. */
export function shortcutPost(token: string, input: IngestSmsInput): Request {
  return new Request('http://localhost/functions/v1/ingest', {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
    body: JSON.stringify({ text: input.text, sender: input.sender, received_at: input.receivedAt }),
  });
}

export interface RouteRace {
  question: string;
  optionId: string;
  /** Receipts on Unassigned payment, in id order. */
  low: string;
  middle: string;
  high: string;
}

/** A receipt photo with no card picked, Rs 3,00n.00 at a bakery on 13 Nov: it waits on Unassigned payment. */
async function receipt(ctx: Ctx, n: number): Promise<string> {
  const made = await attachReceipt(ctx, {
    bytes: new Uint8Array([n, n + 1, n + 2]),
    mimeType: 'image/jpeg',
    via: 'web',
    extracted: {
      merchant: 'Sample Bakery',
      date: '2026-11-13',
      total: { minor: 300_000 + n * 1000, currency: 'LKR' },
    },
  });
  if (!made.created || made.joined) throw new Error('the receipt did not wait on Unassigned payment');
  return made.transactionId;
}

/**
 * A known card (1234) and a new one nobody has routed yet; two SMS of an unknown card (5555)
 * waiting on one "Which account is this?" question, on 10 Nov (window 9-12 Nov) and 13 Nov
 * (window 12-15 Nov); and three receipts on Unassigned payment, in id order: `low` (13 Nov),
 * `middle` (13 Nov), `high` (10 Nov). The first waiting SMS takes only `high`, the second `low`
 * and `middle`, and the card SMS of 11 Nov all three. Nothing joins: every amount differs.
 *
 * Ids are random, so the roles are given by id once the receipts exist: all three are attached on
 * 13 Nov and the one that sorts last is moved to 10 Nov. The race reads that date only through the
 * SMS candidate windows, and no SMS has arrived yet. Drawing receipts until one happened to sort
 * last was a gamble: with 60 draws it lost about one run in 31.
 */
export async function routeRace(user: TestUser): Promise<RouteRace> {
  await createBank(user, {
    name: 'Test card',
    kind: 'credit_card',
    aliases: [{ kind: 'card_last4', value: '1234' }],
  });
  const newCard = await createBank(user, { name: 'New card', kind: 'credit_card' });
  return asUser(
    user,
    async (ctx) => {
      const [low = '', middle = '', high = ''] = [
        await receipt(ctx, 1),
        await receipt(ctx, 2),
        await receipt(ctx, 3),
      ].toSorted();
      await ctx.tx`update nett.transactions set purchase_date = ${'2026-11-10'}::date where id = ${high}`;
      for (const waiting of [
        purchase('5555', '100.00', '10', 'SAMPLE SHOP'),
        purchase('5555', '200.00', '13', 'SAMPLE SHOP'),
      ]) {
        // oxlint-disable-next-line no-await-in-loop -- in arrival order
        const result = await ingestSms(ctx, waiting);
        if (result.detail?.outcome !== 'unrouted') throw new Error('the unknown card was routed');
      }
      const [q] = await ctx.tx<
        { id: string; options: { id: string; action: { type: string; accountId?: string } }[] }[]
      >`
        select id, options from nett.questions where kind = 'route_account' and status = 'open'`;
      const option = q?.options.find(
        (o) => o.action.type === 'route_account' && o.action.accountId === newCard,
      );
      if (q === undefined || option === undefined) throw new Error('no route question for the new card');
      return { question: q.id, optionId: option.id, low, middle, high };
    },
    { now: NOW },
  );
}
