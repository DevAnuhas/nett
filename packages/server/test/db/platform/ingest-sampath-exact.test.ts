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
import { sha256Hex, smsFingerprintSource } from '@nett/core/reconcile/index.ts';
import { createDevice } from '../../../src/access.ts';
import type { QuestionCard } from '../../../src/contracts.ts';
import { createIngestHandler } from '../../../src/platform/ingest-http.ts';
import { answerQuestion, listOpenQuestions } from '../../../src/review.ts';
import { createBank } from '../engine/helpers.ts';
import { asUser, createTestUser, deleteTestUsers, testSql } from '../helpers.ts';
import type { TestUser } from '../helpers.ts';

const NOW = new Date('2026-11-26T09:00:00Z');
const RECEIVED_AT = '2026-11-26T14:15:00+05:30';
const STAMP = '26/11/2026 14:14:01';

/** A POS alert with a code after its time: it opens like an alert and reads no further. */
function withCode(amount: string): string {
  return `LKR ${amount} debited from AC **0001 via POS at SAMPLE CAFE 40000001\n${STAMP} 000000\n${SAMPATH_FOOTER}`;
}

type QuestionOption = QuestionCard['options'][number];

interface Phone {
  user: TestUser;
  sampath: string;
  token: string;
}

interface Stored {
  body: string;
  status: string;
  fingerprint: string;
  error: string | null;
  masked: string | null;
  shape: string | null;
}

async function send(p: Phone, text: string, sender: string): Promise<unknown> {
  const handler = createIngestHandler({ sql: testSql(), now: () => NOW });
  const res = await handler(
    new Request('http://localhost/functions/v1/ingest', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${p.token}` },
      body: JSON.stringify({ text, sender, received_at: RECEIVED_AT }),
    }),
  );
  return res.json();
}

async function stored(p: Phone): Promise<Stored[]> {
  const rows = await testSql()<Stored[]>`
    select body, status::text as status, fingerprint, parse->>'error' as error,
           parse->>'masked' as masked, parse->>'captureShape' as shape
    from nett.originals where owner_id = ${p.user.userId} and kind = 'sms'`;
  return [...rows];
}

/** The one message this phone stored. */
async function onlyStored(p: Phone): Promise<Stored> {
  const [row, ...more] = await stored(p);
  if (row === undefined || more.length > 0) {
    throw new Error(`expected one stored message, found ${more.length + 1}`);
  }
  return row;
}

async function questions(p: Phone): Promise<QuestionCard[]> {
  const open = await asUser(p.user, async (ctx) => listOpenQuestions(ctx), { now: NOW });
  return open.filter((q) => q.kind === 'sms_unsure');
}

/** The one unsure question this phone was asked, its first option, and the day it was asked with. */
async function onlyQuestion(
  p: Phone,
): Promise<{ card: QuestionCard; first: QuestionOption; day: string | null }> {
  const [card, ...more] = await questions(p);
  const first = card?.options[0];
  if (card === undefined || first === undefined || more.length > 0) {
    throw new Error('expected one sms_unsure question');
  }
  const [row] = await testSql()<{ day: string | null }[]>`
    select context->>'day' as day from nett.questions where id = ${card.id}`;
  return { card, first, day: row?.day ?? null };
}

describe('ingest: Sampath alerts are read exactly, else held masked', () => {
  const users: TestUser[] = [];

  afterAll(async () => {
    await deleteTestUsers(...users);
  });

  async function phone(): Promise<Phone> {
    const user = await createTestUser('sampath-exact');
    users.push(user);
    const sampath = await createBank(user, {
      name: 'Sampath',
      bankCode: 'sampath',
      aliases: [{ kind: 'account_suffix', value: '0001' }],
    });
    await createBank(user, { name: 'ComBank', bankCode: 'combank' });
    const device = await asUser(user, async (ctx) => createDevice(ctx, 'Sampath phone'));
    return { user, sampath, token: device.token };
  }

  it('stores and books a documented alert as it came', async () => {
    const p = await phone();
    const text = `LKR 610.00 debited from AC **0001 via POS at SAMPLE CAFE 40000001\n${STAMP}\n${SAMPATH_FOOTER}`;
    await expect(send(p, text, 'SAMPATHTXN')).resolves.toStrictEqual({ status: 'accepted' });
    await expect(stored(p)).resolves.toMatchObject([{ body: text, status: 'parsed', masked: null }]);
  });

  it('stores an alert with a code in it masked, fingerprinted on the masked text, and held', async () => {
    const p = await phone();
    const text = withCode('500.00');
    await expect(send(p, text, 'SAMPATHTXN')).resolves.toStrictEqual({ status: 'accepted' });
    const body = maskedSmsBody(text, 'LKR 500.00'.length);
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
    const p = await phone();
    await send(p, withCode('505.00'), 'SAMPATHTXN');
    const { card, first, day } = await onlyQuestion(p);
    expect(card.amount).toStrictEqual({ minor: 50_500, currency: 'LKR' });
    expect(first.action).toStrictEqual({ type: 'sms_out', accountId: p.sampath });
    expect(day).toBe('2026-11-26');
  });

  it('takes a resend of the same text for a retry of the held one', async () => {
    const p = await phone();
    const text = withCode('520.00');
    await expect(send(p, text, 'SAMPATHTXN')).resolves.toStrictEqual({ status: 'accepted' });
    await expect(send(p, text, 'SAMPATHTXN')).resolves.toStrictEqual({ status: 'duplicate' });
    await expect(stored(p)).resolves.toHaveLength(1);
    await expect(questions(p)).resolves.toHaveLength(1);
  });

  it('books the answer as money out of the Sampath account', async () => {
    const p = await phone();
    await send(p, withCode('540.00'), 'SAMPATHTXN');
    const { card, first } = await onlyQuestion(p);
    await asUser(
      p.user,
      async (ctx) => answerQuestion(ctx, { questionId: card.id, answer: { optionId: first.id } }),
      {
        now: NOW,
      },
    );
    const lines = await testSql()<{ amount: string; currency: string }[]>`
      select amount_minor::text as amount, currency from nett.ledger_lines
      where owner_id = ${p.user.userId} and account_id = ${p.sampath}`;
    expect([...lines]).toStrictEqual([{ amount: '-54000', currency: 'LKR' }]);
  });

  it.each([
    ['Sampath', 'SAMPATHTXN', `Sampath Bank: your statement is ready. ${STAMP}`, 'date'],
    ['ComBank', 'COMBANK', 'Auth code 123456.', 'unlabelled'],
  ])('stores any other text %s cannot read masked and unread', async (_bank, sender, text, shape) => {
    const p = await phone();
    await expect(send(p, text, sender)).resolves.toStrictEqual({ status: 'accepted' });
    const row = await onlyStored(p);
    expect(row).toMatchObject({ status: 'ignored', masked: 'digits', shape });
    expect(row.body).not.toMatch(/\p{N}/u);
    await expect(questions(p)).resolves.toStrictEqual([]);
  });
});
