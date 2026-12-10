/**
 * ComBank's own sender through the real endpoint (D-140): an alert its parser reads whole is booked
 * as it came; one that opens like a ComBank purchase but does not read whole is stored with every
 * digit but its amount masked and asked with that amount, its card and its day; from a contact's
 * name it is held under ComBank's id. A one-time code in it is never kept. Synthetic texts only.
 */
import { afterAll, describe, expect, it } from 'vitest';
import { maskedSmsBody } from '@nett/core/formats/stored-sms.ts';
import { readComBankOpening } from '@nett/core/parsers/banks/combank/sms.ts';
import { deleteTestUsers } from '../helpers.ts';
import type { TestUser } from '../helpers.ts';
import {
  RECEIVED_AT,
  answer,
  linesOn,
  onlyQuestion,
  onlyStored,
  phone,
  questions,
  send,
  storedBy,
} from './sampath-kit.ts';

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
});
