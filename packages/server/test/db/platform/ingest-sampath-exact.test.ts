/**
 * Sampath's own sender through the real endpoint (D-139): an alert its parser reads exactly is
 * stored and booked as it came; one that opens like an alert but does not read exactly is stored
 * with every digit but its amount masked, fingerprinted and checked for a retry on that masked
 * text, and asked as an `sms_unsure` question with its amount, account and day; any other text a
 * plug-in cannot read is stored masked and unread. A one-time code in any of them is never kept.
 */
import { afterAll, describe, expect, it } from 'vitest';
import { maskedSmsBody } from '@nett/core/formats/stored-sms.ts';
import { SAMPATH_FOOTER } from '@nett/core/parsers/banks/sampath/fixtures/sms.ts';
import { sampath } from '@nett/core/parsers/banks/sampath/index.ts';
import { sha256Hex, smsFingerprintSource } from '@nett/core/reconcile/index.ts';
import { registeredParsers, swapParsersForTests } from '../../../src/engine/parsers.ts';
import { createBank } from '../engine/helpers.ts';
import { deleteTestUsers, testSql } from '../helpers.ts';
import type { TestUser } from '../helpers.ts';
import {
  RECEIVED_AT,
  STAMP,
  STAMPED_AT,
  answer,
  bookedDays,
  onlyQuestion,
  onlyStored,
  optionOf,
  phone,
  linesOn,
  questions,
  send,
  stored,
  storedBy,
  unreadCount,
  withCode,
} from './sampath-kit.ts';

describe('ingest: Sampath alerts are read exactly, else held masked', () => {
  const users: TestUser[] = [];

  afterAll(async () => {
    await deleteTestUsers(...users);
  });

  it('stores and books a documented alert as it came', async () => {
    const p = await phone(users);
    const text = `LKR 610.00 debited from AC **0001 via POS at SAMPLE CAFE 40000001\n${STAMP}\n${SAMPATH_FOOTER}`;
    await expect(send(p, text, 'SAMPATHTXN')).resolves.toStrictEqual({ status: 'accepted' });
    await expect(stored(p)).resolves.toMatchObject([{ body: text, status: 'parsed', masked: null }]);
  });

  it('stores an alert with a code in it masked, fingerprinted on the masked text, and held', async () => {
    const p = await phone(users);
    const text = withCode('500.00');
    await expect(send(p, text, 'SAMPATHTXN')).resolves.toStrictEqual({ status: 'accepted' });
    const body = maskedSmsBody(text, { start: 0, end: 'LKR 500.00'.length });
    expect(body).not.toContain('000000');
    await expect(onlyStored(p)).resolves.toStrictEqual({
      body,
      status: 'unrouted',
      fingerprint: await sha256Hex(smsFingerprintSource('SAMPATHTXN', body, RECEIVED_AT)),
      error: 'learned_unsure',
      masked: 'digits',
      shape: null,
    });
  });

  it('asks a held alert with its amount, the Sampath account and its day', async () => {
    const p = await phone(users);
    await send(p, withCode('505.00'), 'SAMPATHTXN');
    const { card, first, day } = await onlyQuestion(p);
    expect(card.amount).toStrictEqual({ minor: 50_500, currency: 'LKR' });
    expect(first.action).toStrictEqual({ type: 'sms_out', accountId: p.sampath });
    expect(day).toBe('2026-11-26');
  });

  it('takes a resend of the same text for a retry of the held one', async () => {
    const p = await phone(users);
    const text = withCode('520.00');
    await expect(send(p, text, 'SAMPATHTXN')).resolves.toStrictEqual({ status: 'accepted' });
    await expect(send(p, text, 'SAMPATHTXN')).resolves.toStrictEqual({ status: 'duplicate' });
    await expect(stored(p)).resolves.toHaveLength(1);
    await expect(questions(p)).resolves.toHaveLength(1);
  });

  it('books the answer as money out of the Sampath account', async () => {
    const p = await phone(users);
    await send(p, withCode('540.00'), 'SAMPATHTXN');
    const { card, first } = await onlyQuestion(p);
    await answer(p, card, first.id);
    await expect(linesOn(p, p.sampath)).resolves.toStrictEqual([{ amount: '-54000', currency: 'LKR' }]);
  });

  it.each([
    ['Sampath', 'SAMPATHTXN', `Sampath Bank: your statement is ready. ${STAMP}`, 'date'],
    ['ComBank', 'COMBANK', 'Auth code 123456.', 'unlabelled'],
  ])('stores any other text %s cannot read masked and unread', async (_bank, sender, text, shape) => {
    const p = await phone(users);
    await expect(send(p, text, sender)).resolves.toStrictEqual({ status: 'accepted' });
    const row = await onlyStored(p);
    expect(row).toMatchObject({ status: 'ignored', masked: 'digits', shape });
    expect(row.body).not.toMatch(/\p{N}/u);
    await expect(questions(p)).resolves.toStrictEqual([]);
  });

  it.each([
    ['a contact’s name', 'Sampath'],
    ['no sender', ''],
  ])('holds an alert that opens like Sampath’s from %s, under Sampath’s id', async (_name, sender) => {
    const p = await phone(users);
    await expect(send(p, withCode('560.00'), sender)).resolves.toStrictEqual({ status: 'accepted' });
    await expect(storedBy(p)).resolves.toStrictEqual([
      {
        sender: 'SAMPATHTXN',
        status: 'unrouted',
        masked: 'digits',
        result: 'unrecognised',
        stampedAt: STAMPED_AT,
      },
    ]);
    const { card } = await onlyQuestion(p);
    expect(card.amount).toStrictEqual({ minor: 56_000, currency: 'LKR' });
  });

  it('counts an alert two banks read the opening of as unread, under no sender, never asked', async () => {
    const p = await phone(users);
    await createBank(p.user, { name: 'Sampath twin', bankCode: 'sampath_twin' });
    const twin = {
      ...sampath,
      bankCode: 'sampath_twin',
      displayName: 'Sampath twin',
      smsSenders: ['SAMPATHTWIN'],
    };
    const restore = swapParsersForTests([...registeredParsers(), twin]);
    try {
      await expect(send(p, withCode('570.00'), '')).resolves.toStrictEqual({ status: 'accepted' });
    } finally {
      restore();
    }
    await expect(storedBy(p)).resolves.toStrictEqual([
      { sender: '', status: 'ignored', masked: 'digits', result: 'unrecognised', stampedAt: null },
    ]);
    const row = await onlyStored(p);
    expect(row.body).not.toMatch(/\p{N}/u);
    await expect(unreadCount(p)).resolves.toBe(1);
    await expect(questions(p)).resolves.toStrictEqual([]);
  });

  it('asks two held alerts of one amount, stamped minutes apart, as two', async () => {
    const p = await phone(users);
    const first = withCode('580.00');
    const second = first.replace('14:14:01', '14:20:33');
    await expect(send(p, first, 'SAMPATHTXN')).resolves.toStrictEqual({ status: 'accepted' });
    await expect(
      send(p, second, 'SAMPATHTXN', { receivedAt: '2026-11-26T14:21:00+05:30' }),
    ).resolves.toStrictEqual({
      status: 'accepted',
    });
    await expect(questions(p)).resolves.toHaveLength(2);
  });

  it.each([
    ['two minutes later', { receivedAt: '2026-11-26T14:17:00+05:30' }],
    ['with a delivery id', { deliveryId: crypto.randomUUID() }],
  ])('takes a resend %s for a retry of the held one', async (_name, again) => {
    const p = await phone(users);
    const text = withCode('590.00');
    await expect(send(p, text, 'SAMPATHTXN')).resolves.toStrictEqual({ status: 'accepted' });
    await expect(send(p, text, 'SAMPATHTXN', again)).resolves.toStrictEqual({ status: 'duplicate' });
    await expect(stored(p)).resolves.toHaveLength(1);
  });

  it.each([
    ['posting it', 'sms_out'],
    ['"Not a payment"', 'sms_dismiss'],
  ])('keeps a held text marked masked, with its stamp, after %s', async (_name, type) => {
    const p = await phone(users);
    const text = withCode('600.00');
    await send(p, text, 'SAMPATHTXN');
    const { card } = await onlyQuestion(p);
    await answer(p, card, optionOf(card, type).id);
    await expect(storedBy(p)).resolves.toMatchObject([{ masked: 'digits', stampedAt: STAMPED_AT }]);
    // Answered or not, the same text sent again within 15 minutes is still the one message.
    await expect(
      send(p, text, 'SAMPATHTXN', { receivedAt: '2026-11-26T14:20:00+05:30' }),
    ).resolves.toStrictEqual({
      status: 'duplicate',
    });
  });

  it('takes the same delivery id sent twice for one held text', async () => {
    const p = await phone(users);
    const text = withCode('610.00');
    const deliveryId = crypto.randomUUID();
    await expect(send(p, text, 'SAMPATHTXN', { deliveryId })).resolves.toStrictEqual({ status: 'accepted' });
    // 26 minutes later: past the nearby-text window and with another fingerprint, so only the
    // delivery id's own window (31 days) can take it for the same message.
    await expect(
      send(p, text, 'SAMPATHTXN', {
        deliveryId,
        receivedAt: '2026-11-26T14:41:00+05:30',
        now: new Date('2026-11-26T09:15:00Z'),
      }),
    ).resolves.toStrictEqual({ status: 'duplicate' });
    await expect(questions(p)).resolves.toHaveLength(1);
  });

  it('asks a New York profile with the day Sampath stamped, read in Sri Lanka, and books that day', async () => {
    const p = await phone(users);
    await testSql()`update nett.profiles set timezone = 'America/New_York' where owner_id = ${p.user.userId}`;
    // 01:05 on 27/11 in Colombo is 14:35 on 26/11 in New York; it arrived five minutes later.
    const text = `LKR 620.00 debited from AC **0001 via POS at SAMPLE CAFE 40000001\n27/11/2026 01:05:00 000000\n${SAMPATH_FOOTER}`;
    // Sent, asked and answered at 14:45 in New York (19:45 UTC), before its midnight.
    const at = new Date('2026-11-26T19:45:00Z');
    await expect(
      send(p, text, 'SAMPATHTXN', { receivedAt: '2026-11-26T19:40:00Z', now: at }),
    ).resolves.toStrictEqual({
      status: 'accepted',
    });
    const { card, day } = await onlyQuestion(p, at);
    expect(day).toBe('2026-11-26');
    await answer(p, card, optionOf(card, 'sms_out').id, at);
    await expect(bookedDays(p)).resolves.toStrictEqual(['2026-11-26']);
  });

  it('asks an old alert shared again today for the day it was stamped', async () => {
    const p = await phone(users);
    const text = withCode('630.00', '10/11/2026 09:00:00');
    await expect(send(p, text, 'SAMPATHTXN')).resolves.toStrictEqual({ status: 'accepted' });
    const { day } = await onlyQuestion(p);
    expect(day).toBe('2026-11-10');
  });

  it('asks two old alerts of one amount, shared again minutes apart, as two', async () => {
    const p = await phone(users);
    const first = withCode('640.00', '10/11/2026 09:00:00');
    const second = withCode('640.00', '12/11/2026 18:30:00');
    await expect(send(p, first, 'SAMPATHTXN')).resolves.toStrictEqual({ status: 'accepted' });
    await expect(
      send(p, second, 'SAMPATHTXN', { receivedAt: '2026-11-26T14:20:00+05:30' }),
    ).resolves.toStrictEqual({ status: 'accepted' });
    await expect(questions(p)).resolves.toHaveLength(2);
  });

  it('takes a slow phone’s retry for the same message, whether or not the stamp stood', async () => {
    const p = await phone(users);
    const text = withCode('650.00');
    // The stamp (08:44:01 UTC) is 11.5 minutes ahead of the first arrival, too far to be its day,
    // and 8.5 minutes ahead of the retry: the retry check keys on the stamp as printed, both times.
    await expect(send(p, text, 'SAMPATHTXN', { receivedAt: '2026-11-26T08:32:31Z' })).resolves.toStrictEqual({
      status: 'accepted',
    });
    await expect(send(p, text, 'SAMPATHTXN', { receivedAt: '2026-11-26T08:35:31Z' })).resolves.toStrictEqual({
      status: 'duplicate',
    });
    await expect(questions(p)).resolves.toHaveLength(1);
  });
});
