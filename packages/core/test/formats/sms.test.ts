/**
 * Learned SMS templates (docs/learned-formats.md §3.3, §5; D-131): the filter and mask before
 * anything is learned, resolving careful and careless answers, and deterministic reading after.
 */
import { describe, expect, it } from 'vitest';
import {
  CREDIT_ANSWER,
  CREDIT_RECEIVED,
  CREDIT_SMS,
  INJECTED_OBEYED,
  INJECTED_SMS,
  LOGIN_SMS,
  MISSING_SLOT_TEXT,
  OTP_SMS,
  PURCHASE_AGAIN_RECEIVED,
  PURCHASE_ANSWER,
  PURCHASE_AS_CREDIT,
  PURCHASE_RECEIVED,
  PURCHASE_SMS,
  PURCHASE_SMS_AGAIN,
  SAMPLE_SENDER,
  SECURITY_SMS,
  TWO_AMOUNTS,
  WITHDRAWAL_AGAIN_RECEIVED,
  WITHDRAWAL_ANSWER,
  WITHDRAWAL_RECEIVED,
  WITHDRAWAL_SMS,
  WITHDRAWAL_SMS_AGAIN,
} from '../../src/formats/fixtures/sms.ts';
import {
  applySmsTemplate,
  compileSms,
  isSecurityText,
  maskSmsExample,
  readSmsOutput,
  resolveSmsTemplate,
  smsSkeleton,
} from '../../src/formats/sms.ts';
import type { SmsContext, SmsTemplate } from '../../src/formats/sms.ts';
import { normalizeMerchant } from '../../src/parsers/merchant.ts';

const ZONE = 'Asia/Colombo';

function ctx(receivedAt: string, sender = SAMPLE_SENDER): SmsContext {
  return { sender, receivedAt, timeZone: ZONE, currency: 'LKR' };
}

function masked(text: string): string {
  const m = maskSmsExample(text);
  if (m === null) throw new Error('refused to mask');
  return m;
}

function resolve(answer: unknown, text: string, receivedAt: string) {
  return resolveSmsTemplate(answer, { masked: masked(text), text }, ctx(receivedAt));
}

function learned(answer: unknown, text: string, receivedAt: string): SmsTemplate {
  const result = resolve(answer, text, receivedAt);
  if (!result.ok) throw new Error(`${result.failure}: ${result.detail}`);
  return result.template;
}

describe('before learning: the filter and the mask', () => {
  it.each([
    ['a one-time password', OTP_SMS],
    ['a changed password', SECURITY_SMS],
    ['a sign-in from a new device', LOGIN_SMS],
    ['a verification message', 'Verify your Lanka Sample Bank card to continue.'],
    ['a blocked card', 'Your card ending 4321 has been blocked.'],
    ['a PIN', 'Your new PIN has been sent by post.'],
  ])('drops %s, so it is never an example', (_name, text) => {
    expect(isSecurityText(text)).toBe(true);
    expect(maskSmsExample(text)).toBeNull();
  });

  it('keeps a transaction alert, every digit masked, single-spaced', () => {
    expect(isSecurityText(PURCHASE_SMS)).toBe(false);
    expect(maskSmsExample(`  ${PURCHASE_SMS}  `)).toBe(
      'Dear Customer, your card ending ##### was used for LKR #,###.## at SAMPLE CAFE COLOMBO on ##/##/## at ##:## PM. Avl Bal LKR ##,###.##',
    );
    expect(maskSmsExample('x'.repeat(401))).toBeNull();
  });
});

describe('the mask sends no number and no month or day name', () => {
  it('masks month and weekday names, and numbers in any script', () => {
    expect(maskSmsExample(WITHDRAWAL_SMS)).toBe(
      'Lanka Sample Bank: LKR #,###.## withdrawn from A/C ######## at SAMPLE ATM KANDY on @@@ ##-@@@-#### ##:##.',
    );
    expect(maskSmsExample('Debited LKR ௫௦.00 at SAMPLE SHOP, ref ¹²³')).toBe(
      'Debited LKR ##.## at SAMPLE SHOP, ref ###',
    );
  });

  it('reads the next message whatever weekday its wording names', () => {
    const template = learned(WITHDRAWAL_ANSWER, WITHDRAWAL_SMS, WITHDRAWAL_RECEIVED);
    expect(applySmsTemplate(template, WITHDRAWAL_SMS_AGAIN, ctx(WITHDRAWAL_AGAIN_RECEIVED))).toMatchObject({
      kind: 'read',
      parsed: {
        type: 'atm_withdrawal',
        amount: { minor: 200_000, currency: 'LKR' },
        occurredAt: '2026-11-15T09:40:00+05:30',
      },
    });
  });

  it('reads a weekday or a reference of another length: each masked word matches a word of any length', () => {
    const template = learned(WITHDRAWAL_ANSWER, WITHDRAWAL_SMS, WITHDRAWAL_RECEIVED);
    const tuesday = WITHDRAWAL_SMS_AGAIN.replace('on Sun', 'on Tuesday');
    expect(applySmsTemplate(template, tuesday, ctx(WITHDRAWAL_AGAIN_RECEIVED))).toMatchObject({
      kind: 'read',
    });
  });
});

describe('resolveSmsTemplate', () => {
  it('learns a purchase: the real message reads to the cent, the date format from the real date', () => {
    const result = resolve(PURCHASE_ANSWER, PURCHASE_SMS, PURCHASE_RECEIVED);
    expect(result).toMatchObject({
      ok: true,
      template: {
        sender: SAMPLE_SENDER,
        kind: 'card_purchase',
        currency: { kind: 'slot' },
        dateFormat: 'dmy_short',
      },
      parsed: {
        type: 'card_purchase',
        account: { kind: 'card_last4', value: '4321' },
        amount: { minor: 125_000, currency: 'LKR' },
        occurredAt: '2026-11-14T14:34:00+05:30',
        merchantRaw: 'SAMPLE CAFE COLOMBO',
        merchant: normalizeMerchant('SAMPLE CAFE COLOMBO'),
      },
    });
  });

  it('learns a credit to a masked account', () => {
    expect(resolve(CREDIT_ANSWER, CREDIT_SMS, CREDIT_RECEIVED)).toMatchObject({
      ok: true,
      parsed: {
        type: 'account_credit',
        account: { kind: 'account_suffix', value: '0001' },
        amount: { minor: 1_500_000, currency: 'LKR' },
        occurredAt: '2026-11-14T00:00:00+05:30',
      },
    });
  });

  it('refuses a template that would mis-sign the money: the bank’s own words say otherwise', () => {
    expect(resolve(PURCHASE_AS_CREDIT, PURCHASE_SMS, PURCHASE_RECEIVED)).toMatchObject({
      ok: false,
      failure: 'unsure',
      detail: 'the message’s own words do not say account_credit'.replace('’', "'"),
    });
  });

  it('says what a refused wording still read, and the direction the bank’s own words give', () => {
    expect(resolve(PURCHASE_AS_CREDIT, PURCHASE_SMS, PURCHASE_RECEIVED)).toMatchObject({
      ok: false,
      failure: 'unsure',
      reading: {
        facts: { amount: { minor: 125_000, currency: 'LKR' }, merchant: 'SAMPLE CAFE COLOMBO' },
        direction: 'out',
      },
    });
  });

  it('refuses the answer of a model that obeyed an instruction in the message', () => {
    expect(resolve(INJECTED_OBEYED, INJECTED_SMS, PURCHASE_RECEIVED)).toMatchObject({
      ok: false,
      failure: 'unsure',
    });
  });

  it.each([
    ['two amounts', TWO_AMOUNTS, 'exactly one amount'],
    [
      'a slot the example does not print',
      MISSING_SLOT_TEXT,
      'the amount slot is not in the example after what came before it',
    ],
    [
      'no account on a purchase',
      { ...PURCHASE_ANSWER, slots: PURCHASE_ANSWER.slots.filter((s) => s.name !== 'account') },
      'an account',
    ],
    [
      'no merchant on a purchase',
      { ...PURCHASE_ANSWER, slots: PURCHASE_ANSWER.slots.filter((s) => s.name !== 'merchant') },
      'a merchant',
    ],
    ['an extra key', { ...PURCHASE_ANSWER, confidence: 1 }, 'answer keys'],
    ['an unknown slot', { ...PURCHASE_ANSWER, slots: [{ name: 'iban', text: '##' }] }, 'slot name'],
    ['an unknown kind', { ...PURCHASE_ANSWER, kind: 'refund' }, 'kind'],
  ])('refuses %s', (_name, answer, detail) => {
    expect(resolve(answer, PURCHASE_SMS, PURCHASE_RECEIVED)).toStrictEqual({
      ok: false,
      failure: 'invalid_template',
      detail,
    });
  });

  it('says when the model finds no transaction', () => {
    const answer = { is_transaction: false, kind: null, slots: [] };
    expect(resolve(answer, PURCHASE_SMS, PURCHASE_RECEIVED)).toMatchObject({
      ok: false,
      failure: 'not_a_transaction',
    });
  });

  it('reads a day-first or month-first date the way that lands near the day it arrived', () => {
    const dayFirst = PURCHASE_SMS.replace('14/11/26', '11/12/26');
    expect(resolve(PURCHASE_ANSWER, dayFirst, '2026-12-11T10:00:00+05:30')).toMatchObject({
      ok: true,
      template: { dateFormat: 'dmy_short' },
    });
    const monthFirst = PURCHASE_SMS.replace('14/11/26', '12/11/26');
    expect(resolve(PURCHASE_ANSWER, monthFirst, '2026-12-11T10:00:00+05:30')).toMatchObject({
      ok: true,
      template: { dateFormat: 'mdy_short' },
    });
  });

  it('refuses a date nowhere near the day it arrived', () => {
    expect(resolve(PURCHASE_ANSWER, PURCHASE_SMS, '2026-12-09T10:00:00+05:30')).toMatchObject({
      ok: false,
      failure: 'unsure',
    });
  });

  it('refuses a template that is all slots and no wording', () => {
    const bare = {
      is_transaction: true,
      kind: 'transfer_out',
      slots: [
        { name: 'account', text: '####' },
        { name: 'amount', text: '###.##' },
      ],
    };
    expect(
      resolveSmsTemplate(bare, { masked: '#### ###.##', text: '1234 500.00' }, ctx(CREDIT_RECEIVED)),
    ).toMatchObject({
      ok: false,
    });
  });
});

describe('applySmsTemplate: a saved template reads the next message alone', () => {
  it('reads another purchase in the same wording', () => {
    const template = learned(PURCHASE_ANSWER, PURCHASE_SMS, PURCHASE_RECEIVED);
    expect(applySmsTemplate(template, PURCHASE_SMS_AGAIN, ctx(PURCHASE_AGAIN_RECEIVED))).toMatchObject({
      kind: 'read',
      parsed: { type: 'card_purchase', amount: { minor: 64_000 }, occurredAt: '2026-11-16T09:05:00+05:30' },
    });
  });

  it('reads a sender written another way as the same sender (normalizeSender)', () => {
    const template = learned(PURCHASE_ANSWER, PURCHASE_SMS, PURCHASE_RECEIVED);
    const written = ctx(PURCHASE_AGAIN_RECEIVED, ' Sample-Bnk ');
    expect(applySmsTemplate(template, PURCHASE_SMS_AGAIN, written)).toMatchObject({ kind: 'read' });
  });

  it('does not read other wording, or the same wording from another sender', () => {
    const template = learned(PURCHASE_ANSWER, PURCHASE_SMS, PURCHASE_RECEIVED);
    expect(applySmsTemplate(template, CREDIT_SMS, ctx(CREDIT_RECEIVED))).toStrictEqual({ kind: 'no_match' });
    expect(
      applySmsTemplate(template, PURCHASE_SMS_AGAIN, ctx(PURCHASE_AGAIN_RECEIVED, 'OTHERBNK')),
    ).toStrictEqual({
      kind: 'no_match',
    });
  });

  it('is unsure, never guessing, when the amount, the account or the date does not read', () => {
    const template = learned(PURCHASE_ANSWER, PURCHASE_SMS, PURCHASE_RECEIVED);
    const zero = PURCHASE_SMS_AGAIN.replace('LKR 640.00', 'LKR 0.00');
    expect(applySmsTemplate(template, zero, ctx(PURCHASE_AGAIN_RECEIVED))).toMatchObject({
      kind: 'unsure',
      reason: 'amount',
      facts: { amount: null, merchant: 'SAMPLE BAKERY NUGEGODA', account: { value: '4321' } },
      direction: 'out',
    });
    const badDate = PURCHASE_SMS_AGAIN.replace('16/11/26', '31/02/26');
    expect(applySmsTemplate(template, badDate, ctx(PURCHASE_AGAIN_RECEIVED))).toMatchObject({
      kind: 'unsure',
      reason: 'date',
      facts: { amount: { minor: 64_000, currency: 'LKR' }, occurredAt: null },
    });
    const shortCard = PURCHASE_SMS_AGAIN.replace('#4321', '#321');
    expect(applySmsTemplate(template, shortCard, ctx(PURCHASE_AGAIN_RECEIVED))).toMatchObject({
      kind: 'unsure',
      reason: 'account',
      facts: { account: null },
    });
  });
});

describe('the template’s pieces', () => {
  it('compiles to one anchored expression and has a stable skeleton', () => {
    const template = learned(PURCHASE_ANSWER, PURCHASE_SMS, PURCHASE_RECEIVED);
    expect(compileSms(template.parts).source.startsWith(String.raw`^\s*`)).toBe(true);
    expect(smsSkeleton(template)).toBe(
      'SAMPLEBNKDear Customer, your card ending {account} was used for {currency} {amount} at {merchant} on {date} at {time}. Avl Bal {balance}',
    );
    expect(readSmsOutput(PURCHASE_ANSWER)).toStrictEqual(PURCHASE_ANSWER);
  });
});
