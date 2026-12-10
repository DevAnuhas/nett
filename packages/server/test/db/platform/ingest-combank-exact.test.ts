/**
 * ComBank's own sender through the real endpoint (D-140): an alert its parser reads whole is booked
 * as it came; one that opens like a ComBank purchase but does not read whole is stored with every
 * digit but its amount masked and asked with that amount, its card and its day; from a contact's
 * name it is held under ComBank's id. A one-time code in it is never kept. Synthetic texts only.
 */
import { afterAll, describe, expect, it } from 'vitest';
import { maskedSmsBody } from '@nett/core/formats/stored-sms.ts';
import { readComBankOpening } from '@nett/core/parsers/banks/combank/sms.ts';
import { setSmsStatus } from '../../../src/engine/sms-write.ts';
import { asUser, deleteTestUsers } from '../helpers.ts';
import type { TestUser } from '../helpers.ts';
import {
  RECEIVED_AT,
  answer,
  linesOn,
  onlyQuestion,
  onlyStored,
  phone,
  questions,
  onlyQuestionOf,
  questionsOf,
  optionOf,
  transactionsOf,
  send,
  storedBy,
  onlyStoredCancel,
  storedCancels,
} from './sampath-kit.ts';

/** A documented ComBank purchase on card 1234, read whole, two days before the cancel. */
const READ_PURCHASE =
  'Dear Cardholder, Purchase at SAMPLE BAKERY for LKR 720.00 on 24/11/26 02:34 PM has been authorised on your debit card ending #1234.';
/** A Sampath alert, read whole on its own. */
const SAMPATH_ALERT =
  'LKR 610.00 debited from AC **0001 via POS at SAMPLE STORE 40000002 26/11/2026 13:58:10';
/** A Sampath alert with a code after its time: it opens like one and reads no further. */
const HELD_SAMPATH =
  'LKR 640.00 debited from AC **0001 via POS at SAMPLE CAFE 40000001 26/11/2026 14:14:01 000000';
/** Two alerts pasted together, each opening like its own bank's: the first decides. */
const COMBANK_THEN_SAMPATH = `Dear Cardholder, Purchase at SAMPLE CAFE 482913 for LKR 895.00 on 17/11/26 02:34 PM has been authorised on your debit card ending #1234. ${SAMPATH_ALERT}`;
const SAMPATH_THEN_COMBANK = `${HELD_SAMPATH} ${READ_PURCHASE}`;

/** A ComBank cancel with a code in its merchant: its card reads, its merchant does not. */
const UNREAD_CANCEL = 'YOUR TRANSACTION AT SAMPLE 482913 ON YOUR CARD ENDING WITH 1234 HAS BEEN CANCELLED.';
/** A ComBank decline with a code in its merchant: no money moved, so nothing to ask. */
const UNREAD_DECLINE =
  'Dear Cardholder, your card was declined due to insufficient funds. The attempted transaction amount was LKR 1,250.00 at SAMPLE 482913 LK on 26/11/26 02:10 PM. Please check your balance and try again.';

/** A ComBank purchase with a code in its merchant: it opens like one and reads no further. */
function heldPurchase(amount: string): string {
  return `Dear Cardholder, Purchase at SAMPLE CAFE 482913 for LKR ${amount} on 17/11/26 02:34 PM has been authorised on your debit card ending #1234.`;
}

/** The text as ingest stores it: masked, its opening's figure kept where it sits. */
function storedBody(text: string): string {
  const opening = readComBankOpening({
    text,
    sender: 'COMBANK',
    receivedAt: RECEIVED_AT,
    timeZone: 'Asia/Colombo',
  });
  return maskedSmsBody(text, opening?.figure ?? null);
}

describe('ingest: ComBank alerts are read whole, else held masked', () => {
  const users: TestUser[] = [];

  afterAll(async () => {
    await deleteTestUsers(...users);
  });

  it('books a documented alert as it came', async () => {
    const p = await phone(users);
    const text =
      'Dear Cardholder, Purchase at SAMPLE CAFE COLOMBO 05 LK for LKR 710.00 on 17/11/26 02:34 PM has been authorised on your debit card ending #1234.';
    await expect(send(p, text, 'COMBANK')).resolves.toStrictEqual({ status: 'accepted' });
    await expect(storedBy(p)).resolves.toMatchObject([{ sender: 'COMBANK', status: 'parsed', masked: null }]);
  });

  it('stores a held purchase with every digit but its amount masked', async () => {
    const p = await phone(users);
    const text = heldPurchase('850.00');
    await expect(send(p, text, 'COMBANK')).resolves.toStrictEqual({ status: 'accepted' });
    const row = await onlyStored(p);
    expect(row).toMatchObject({ body: storedBody(text), status: 'unrouted', masked: 'digits' });
    expect(row.body).toContain('LKR 850.00');
    expect(row.body).not.toContain('482913');
  });

  it('asks a held purchase with its amount, its card and its stamped day, and books the answer', async () => {
    const p = await phone(users);
    await send(p, heldPurchase('860.00'), 'COMBANK');
    const { card, first, day } = await onlyQuestion(p);
    expect(card.amount).toStrictEqual({ minor: 86_000, currency: 'LKR' });
    expect(first.action).toStrictEqual({ type: 'sms_out', accountId: p.combank });
    expect(day).toBe('2026-11-17');
    await answer(p, card, first.id);
    await expect(linesOn(p, p.combank)).resolves.toStrictEqual([{ amount: '-86000', currency: 'LKR' }]);
  });

  it('holds a ComBank-shaped text from a contact’s name under ComBank’s id', async () => {
    const p = await phone(users);
    await expect(send(p, heldPurchase('870.00'), 'Bank')).resolves.toStrictEqual({ status: 'accepted' });
    await expect(storedBy(p)).resolves.toMatchObject([
      { sender: 'COMBANK', status: 'unrouted', masked: 'digits' },
    ]);
    await expect(questions(p)).resolves.toHaveLength(1);
  });

  it('takes a resend of a held purchase for the same message', async () => {
    const p = await phone(users);
    const text = heldPurchase('880.00');
    await expect(send(p, text, 'COMBANK')).resolves.toStrictEqual({ status: 'accepted' });
    await expect(
      send(p, text, 'COMBANK', { receivedAt: '2026-11-26T14:18:00+05:30' }),
    ).resolves.toStrictEqual({
      status: 'duplicate',
    });
    await expect(questions(p)).resolves.toHaveLength(1);
  });

  it('offers a read purchase on its card to an unread cancel, and never voids it', async () => {
    const p = await phone(users);
    // Stamped two days before the cancel: inside the window a cancel looks back over.
    await send(p, READ_PURCHASE, 'COMBANK');
    const [purchase] = await transactionsOf(p);
    await expect(
      send(p, UNREAD_CANCEL, 'COMBANK', { receivedAt: '2026-11-26T14:20:00+05:30' }),
    ).resolves.toStrictEqual({ status: 'accepted' });
    const card = await onlyQuestionOf(p, 'cancel_ambiguous');
    expect(card.options.map((o) => o.action)).toContainEqual({
      type: 'void_transaction',
      transactionId: purchase?.id,
    });
    await expect(transactionsOf(p)).resolves.toStrictEqual([{ id: purchase?.id, state: 'estimated' }]);
  });

  it('asks an unread cancel on a card not yet added once its card is routed', async () => {
    const p = await phone(users);
    await send(p, UNREAD_CANCEL.replace('1234', '5678'), 'COMBANK');
    const route = await onlyQuestionOf(p, 'route_account');
    await answer(p, route, optionOf(route, 'route_account').id);
    await expect(questionsOf(p, 'cancel_ambiguous')).resolves.toHaveLength(1);
  });

  it.each([
    ['a held ComBank purchase, a Sampath alert pasted after it', COMBANK_THEN_SAMPATH, 'COMBANK'],
    ['a held Sampath alert, a ComBank alert pasted after it', SAMPATH_THEN_COMBANK, 'SAMPATHTXN'],
  ])('holds %s under the bank it opens like', async (_name, text, bank) => {
    const p = await phone(users);
    await expect(send(p, text, 'Bank')).resolves.toStrictEqual({ status: 'accepted' });
    await expect(storedBy(p)).resolves.toMatchObject([
      { sender: bank, status: 'unrouted', masked: 'digits' },
    ]);
    await expect(questions(p)).resolves.toHaveLength(1);
  });

  it('asks an unread cancel from a contact’s name under ComBank’s id, its text masked', async () => {
    const p = await phone(users);
    await expect(send(p, UNREAD_CANCEL, 'Bank')).resolves.toStrictEqual({ status: 'accepted' });
    await expect(storedBy(p)).resolves.toMatchObject([{ sender: 'COMBANK', masked: 'digits' }]);
    await expect(questionsOf(p, 'cancel_ambiguous')).resolves.toHaveLength(1);
  });

  it('counts an unread decline from a contact’s name under ComBank’s id, never asked', async () => {
    const p = await phone(users);
    await expect(send(p, UNREAD_DECLINE, 'Bank')).resolves.toStrictEqual({ status: 'accepted' });
    await expect(storedBy(p)).resolves.toMatchObject([
      { sender: 'COMBANK', status: 'ignored', masked: 'digits', result: 'unrecognised' },
    ]);
    await expect(questions(p)).resolves.toStrictEqual([]);
  });

  it('keeps an unread cancel’s card in its record through a later status', async () => {
    const p = await phone(users);
    await send(p, UNREAD_CANCEL, 'COMBANK');
    const cancel = await onlyStoredCancel(p);
    expect(cancel.cancelCard).toBe('1234');
    await asUser(p.user, async (ctx) => setSmsStatus(ctx, cancel.id, 'ignored', { answered: 'later' }));
    await expect(storedCancels(p)).resolves.toStrictEqual([{ id: cancel.id, cancelCard: '1234' }]);
  });
});
