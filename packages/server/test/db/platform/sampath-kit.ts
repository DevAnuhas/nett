/**
 * Shared by the DB tests of Sampath's own route (D-139): a person with a Sampath account, the real
 * ingest endpoint, and what was stored and asked. Synthetic texts only; codes are 000000.
 */
import { SAMPATH_FOOTER } from '@nett/core/parsers/banks/sampath/fixtures/sms.ts';
import { createDevice } from '../../../src/access.ts';
import { bankSmsCapture } from '../../../src/capture.ts';
import type { QuestionCard } from '../../../src/contracts.ts';
import { createIngestHandler } from '../../../src/platform/ingest-http.ts';
import { answerQuestion, listOpenQuestions } from '../../../src/review.ts';
import { createBank } from '../engine/helpers.ts';
import { asUser, createTestUser, testSql } from '../helpers.ts';
import type { TestUser } from '../helpers.ts';

export const NOW = new Date('2026-11-26T09:00:00Z');
export const RECEIVED_AT = '2026-11-26T14:15:00+05:30';
export const STAMP = '26/11/2026 14:14:01';
/** The moment `STAMP` reads as: a held alert's stamp is read in Sri Lanka, where Sampath stamps it. */
export const STAMPED_AT = '2026-11-26T14:14:01+05:30';

/** A POS alert with a code after its time: it opens like an alert and reads no further. */
export function withCode(amount: string, stamp: string = STAMP): string {
  return `LKR ${amount} debited from AC **0001 via POS at SAMPLE CAFE 40000001\n${stamp} 000000\n${SAMPATH_FOOTER}`;
}

export type QuestionOption = QuestionCard['options'][number];

export interface Phone {
  user: TestUser;
  sampath: string;
  combank: string;
  token: string;
}

export interface Stored {
  body: string;
  status: string;
  fingerprint: string;
  error: string | null;
  masked: string | null;
  shape: string | null;
}

export async function send(
  p: Phone,
  text: string,
  sender: string,
  again: { receivedAt?: string; deliveryId?: string; now?: Date } = {},
): Promise<unknown> {
  // The endpoint refuses a received_at more than 10 minutes after its clock: a later text sends
  // its own clock with it.
  const handler = createIngestHandler({ sql: testSql(), now: () => again.now ?? NOW });
  const body = {
    text,
    sender,
    received_at: again.receivedAt ?? RECEIVED_AT,
    ...(again.deliveryId === undefined ? {} : { delivery_id: again.deliveryId }),
  };
  const res = await handler(
    new Request('http://localhost/functions/v1/ingest', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${p.token}` },
      body: JSON.stringify(body),
    }),
  );
  return res.json();
}

/** Who each stored message is under, its status, and what its parse record says of its text. */
export interface StoredBy {
  sender: string | null;
  status: string;
  masked: string | null;
  result: string | null;
  stampedAt: string | null;
}

export async function storedBy(p: Phone): Promise<StoredBy[]> {
  const rows = await testSql()<StoredBy[]>`
    select sender, status::text as status, parse->>'masked' as masked, parse->>'result' as result,
           parse->>'stampedAt' as "stampedAt"
    from nett.originals where owner_id = ${p.user.userId} and kind = 'sms'`;
  return [...rows];
}

/** How many texts Capture health counts as unread, across this person's phones. */
export async function unreadCount(p: Phone): Promise<number> {
  const capture = await asUser(p.user, async (ctx) => bankSmsCapture(ctx));
  return capture.devices.reduce((sum, d) => sum + d.unrecognisedCount, 0);
}

/** The option of a question whose action is of this type. */
export function optionOf(card: QuestionCard, type: string): QuestionOption {
  const option = card.options.find((o) => o.action.type === type);
  if (option === undefined) {
    throw new Error(`no ${type} option`);
  }
  return option;
}

export async function answer(p: Phone, card: QuestionCard, optionId: string, at: Date = NOW): Promise<void> {
  await asUser(p.user, async (ctx) => answerQuestion(ctx, { questionId: card.id, answer: { optionId } }), {
    now: at,
  });
}

/** The day of each transaction booked for this person. */
export async function bookedDays(p: Phone): Promise<string[]> {
  const rows = await testSql()<{ day: string }[]>`
    select purchase_date::text as day from nett.transactions where owner_id = ${p.user.userId}`;
  return rows.map((r) => r.day);
}

export async function stored(p: Phone): Promise<Stored[]> {
  const rows = await testSql()<Stored[]>`
    select body, status::text as status, fingerprint, parse->>'error' as error,
           parse->>'masked' as masked, parse->>'captureShape' as shape
    from nett.originals where owner_id = ${p.user.userId} and kind = 'sms'`;
  return [...rows];
}

/** The one message this phone stored. */
export async function onlyStored(p: Phone): Promise<Stored> {
  const [row, ...more] = await stored(p);
  if (row === undefined || more.length > 0) {
    throw new Error(`expected one stored message, found ${more.length + 1}`);
  }
  return row;
}

/** The one open question of a kind this person was asked; throws unless there is exactly one. */
export async function onlyQuestionOf(p: Phone, kind: string): Promise<QuestionCard> {
  const [card, ...more] = await questionsOf(p, kind);
  if (card === undefined || more.length > 0) {
    throw new Error(`expected one ${kind} question`);
  }
  return card;
}

/** The open questions of one kind this person was asked. */
export async function questionsOf(p: Phone, kind: string): Promise<QuestionCard[]> {
  const open = await asUser(p.user, async (ctx) => listOpenQuestions(ctx), { now: NOW });
  return open.filter((q) => q.kind === kind);
}

export async function questions(p: Phone, at: Date = NOW): Promise<QuestionCard[]> {
  const open = await asUser(p.user, async (ctx) => listOpenQuestions(ctx), { now: at });
  return open.filter((q) => q.kind === 'sms_unsure');
}

/** The one unsure question this phone was asked, its first option, and the day it was asked with. */
export async function onlyQuestion(
  p: Phone,
  at: Date = NOW,
): Promise<{ card: QuestionCard; first: QuestionOption; day: string | null }> {
  const [card, ...more] = await questions(p, at);
  const first = card?.options[0];
  if (card === undefined || first === undefined || more.length > 0) {
    throw new Error('expected one sms_unsure question');
  }
  const [row] = await testSql()<{ day: string | null }[]>`
    select context->>'day' as day from nett.questions where id = ${card.id}`;
  return { card, first, day: row?.day ?? null };
}

/** A new person with a Sampath account (its last four 0001), a ComBank card (ending 1234), and a phone. */
export async function phone(users: TestUser[]): Promise<Phone> {
  const user = await createTestUser('sampath-exact');
  users.push(user);
  const sampathAccount = await createBank(user, {
    name: 'Sampath',
    bankCode: 'sampath',
    aliases: [{ kind: 'account_suffix', value: '0001' }],
  });
  const combankCard = await createBank(user, {
    name: 'ComBank',
    bankCode: 'combank',
    aliases: [{ kind: 'card_last4', value: '1234' }],
  });
  const device = await asUser(user, async (ctx) => createDevice(ctx, 'Sampath phone'));
  return { user, sampath: sampathAccount, combank: combankCard, token: device.token };
}

/** The lines booked on one of this person's accounts. */
export async function linesOn(p: Phone, account: string): Promise<{ amount: string; currency: string }[]> {
  const lines = await testSql()<{ amount: string; currency: string }[]>`
    select amount_minor::text as amount, currency from nett.ledger_lines
    where owner_id = ${p.user.userId} and account_id = ${account}`;
  return [...lines];
}

/** Each transaction booked for this person, with its state. */
export async function transactionsOf(p: Phone): Promise<{ id: string; state: string }[]> {
  const rows = await testSql()<{ id: string; state: string }[]>`
    select id, state::text as state from nett.transactions where owner_id = ${p.user.userId}`;
  return [...rows];
}

/** Each stored message's id and the cancel card its record keeps, if any. */
export async function storedCancels(p: Phone): Promise<{ id: string; cancelCard: string | null }[]> {
  const rows = await testSql()<{ id: string; cancelCard: string | null }[]>`
    select id, parse->>'cancelCard' as "cancelCard" from nett.originals
    where owner_id = ${p.user.userId} and kind = 'sms'`;
  return [...rows];
}

/** The one stored message's id and cancel card; throws unless there is exactly one. */
export async function onlyStoredCancel(p: Phone): Promise<{ id: string; cancelCard: string | null }> {
  const [row, ...more] = await storedCancels(p);
  if (row === undefined || more.length > 0) {
    throw new Error('expected one stored message');
  }
  return row;
}
