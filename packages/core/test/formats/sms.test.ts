/**
 * Learned SMS templates (docs/learned-formats.md §3.3, §5; D-131): the filter and mask before
 * anything is learned, resolving careful and careless answers, and deterministic reading after.
 */
import { describe, expect, it } from 'vitest';
import {
  balanceAsAmount,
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
  REFUND_AS_CREDIT,
  REFUND_RECEIVED,
  REFUND_SMS,
  SAMPLE_SENDER,
  TRANSFER_SMS,
  SECURITY_SMS,
  TWO_AMOUNTS,
  TWO_FIGURES_DECIMAL,
  TWO_FIGURES_RECEIVED,
  TWO_FIGURES_WHOLE,
  WITHDRAWAL_AGAIN_RECEIVED,
  WITHDRAWAL_ANSWER,
  WITHDRAWAL_RECEIVED,
  WITHDRAWAL_SMS,
  WITHDRAWAL_SMS_AGAIN,
} from '../../src/formats/fixtures/sms.ts';
import {
  NO_ACCOUNT,
  applySmsTemplate,
  compileSms,
  isSecurityText,
  maskSmsExample,
  readSmsOutput,
  resolveSmsTemplate,
  smsSkeleton,
} from '../../src/formats/sms.ts';
import type { SmsContext, SmsPart, SmsTemplate } from '../../src/formats/sms.ts';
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

describe('the strict filter: codes and security messages, never a bank’s do-not-share footer', () => {
  const footed =
    'Lanka Sample Bank: LKR 1,250.00 debited from A/C XXXX0001 at SAMPLE CAFE. Never share your OTP/PIN with anyone.';

  it('lets an alert whose only code words are its do-not-share footer through, and learnable', () => {
    expect([isSecurityText(footed), maskSmsExample(footed) === null]).toStrictEqual([false, false]);
  });

  it('still stops a real code, footer or not', () => {
    expect(isSecurityText('Your OTP is 000000. Never share your OTP with anyone.')).toBe(true);
  });
});

describe('what counts as an answer, and when it is asked instead (D-132)', () => {
  it.each([
    ['a transaction of no kind', { is_transaction: true, kind: null, slots: [] }],
    [
      'no transaction, yet an amount marked',
      { is_transaction: false, kind: null, slots: [{ name: 'amount', text: '#,###.##' }] },
    ],
  ])('asks about %s, never storing it as not a transaction', (_name, answer) => {
    expect(resolve(answer, PURCHASE_SMS, PURCHASE_RECEIVED)).toMatchObject({ ok: false, failure: 'unsure' });
  });

  it('takes only a clean "not a transaction": no kind and no slots', () => {
    const clean = { is_transaction: false, kind: null, slots: [] };
    expect(resolve(clean, PURCHASE_SMS, PURCHASE_RECEIVED)).toMatchObject({
      ok: false,
      failure: 'not_a_transaction',
    });
  });

  it('never saves a wording when two amounts are printed and neither is marked the balance', () => {
    const noBalance = {
      ...PURCHASE_ANSWER,
      slots: PURCHASE_ANSWER.slots.filter((x) => x.name !== 'balance'),
    };
    const result = resolve(noBalance, PURCHASE_SMS, PURCHASE_RECEIVED);
    expect(result).toMatchObject({ ok: false, failure: 'unsure', unsureOf: 'amount' });
    // Asking would show the model's guess as the amount: the message stays unread instead.
    expect(result).not.toHaveProperty('reading');
  });

  it('carries a withdrawal only when the bank’s words name one, so an ATM wording answered out posts as one', () => {
    const noAccount = {
      ...WITHDRAWAL_ANSWER,
      slots: WITHDRAWAL_ANSWER.slots.filter((x) => x.name !== 'account'),
    };
    expect(resolve(noAccount, WITHDRAWAL_SMS, WITHDRAWAL_RECEIVED)).toMatchObject({
      ok: false,
      reading: { smsKind: 'atm_withdrawal' },
    });
  });

  it('reads a refused wording’s account as the bank’s own words give it: the card a purchase names', () => {
    // The model called the purchase money in; its card is still a card, so it routes to the account.
    expect(resolve(PURCHASE_AS_CREDIT, PURCHASE_SMS, PURCHASE_RECEIVED)).toMatchObject({
      ok: false,
      reading: { facts: { account: { kind: 'card_last4', value: '4321' } } },
    });
  });

  it('trusts the answer’s kind when the words agree: a card debit refused for its merchant keeps its card', () => {
    const noMerchant = {
      ...PURCHASE_ANSWER,
      slots: PURCHASE_ANSWER.slots.filter((s) => s.name !== 'merchant'),
    };
    expect(resolve(noMerchant, PURCHASE_SMS, PURCHASE_RECEIVED)).toMatchObject({
      ok: false,
      reading: { facts: { account: { kind: 'card_last4', value: '4321' } } },
    });
  });

  it('trusts a transfer the words agree with, merchant slot and all: its account stays an account', () => {
    const transfer = {
      is_transaction: true,
      kind: 'transfer_out',
      slots: [
        { name: 'amount', text: '#,###.##' },
        { name: 'merchant', text: 'SAMPLE PERSON' },
        { name: 'account', text: '########' },
        { name: 'time', text: '##:##' },
      ],
    };
    expect(resolve(transfer, TRANSFER_SMS, TWO_FIGURES_RECEIVED)).toMatchObject({
      ok: false,
      reading: { facts: { account: { kind: 'account_suffix', value: '0001' } } },
    });
  });

  it('gives a refund’s refused wording no direction: its words say both ways', () => {
    expect(resolve(REFUND_AS_CREDIT, REFUND_SMS, REFUND_RECEIVED)).toMatchObject({
      ok: false,
      reading: { direction: null },
    });
  });

  it('reads a refused wording of money in by its account, as the sure wording reads it', () => {
    const account = { kind: 'account_suffix', value: '0001' };
    const asPurchase = { ...CREDIT_ANSWER, kind: 'card_purchase' };
    expect([
      resolve(CREDIT_ANSWER, CREDIT_SMS, CREDIT_RECEIVED),
      resolve(asPurchase, CREDIT_SMS, CREDIT_RECEIVED),
    ]).toMatchObject([
      { ok: true, parsed: { account } },
      { ok: false, reading: { facts: { account } } },
    ]);
  });

  it('never carries a kind the bank’s words do not name: a purchase the model called a withdrawal', () => {
    const asAtm = { ...PURCHASE_ANSWER, kind: 'atm_withdrawal' };
    expect(resolve(asAtm, PURCHASE_SMS, PURCHASE_RECEIVED)).toMatchObject({
      ok: false,
      failure: 'unsure',
      reading: { smsKind: null },
    });
  });

  it('carries no kind for a refused wording of money in or out: the answer gives the direction', () => {
    expect(resolve(PURCHASE_AS_CREDIT, PURCHASE_SMS, PURCHASE_RECEIVED)).toMatchObject({
      reading: { smsKind: null },
    });
  });

  it('learns a bound sender’s wording that names no account: the binding says which', () => {
    const noAccount = {
      ...WITHDRAWAL_ANSWER,
      slots: WITHDRAWAL_ANSWER.slots.filter((x) => x.name !== 'account'),
    };
    const bound = { ...ctx(WITHDRAWAL_RECEIVED), bound: true };
    const unbound = resolveSmsTemplate(
      noAccount,
      { masked: masked(WITHDRAWAL_SMS), text: WITHDRAWAL_SMS },
      ctx(WITHDRAWAL_RECEIVED),
    );
    const read = resolveSmsTemplate(
      noAccount,
      { masked: masked(WITHDRAWAL_SMS), text: WITHDRAWAL_SMS },
      bound,
    );
    expect(unbound.ok).toBe(false);
    expect(read).toMatchObject({ ok: true, parsed: { type: 'atm_withdrawal', account: NO_ACCOUNT } });
  });
});

describe('two money figures, however they are printed, and no balance marked (D-132)', () => {
  it.each([
    ['neither with a thousands separator', TWO_FIGURES_DECIMAL, '#####.##'],
    ['neither with cents', TWO_FIGURES_WHOLE, '##,###'],
  ])(
    'refuses a wording that reads the balance as the amount, %s, and asks nothing',
    (_name, text, balance) => {
      const result = resolve(balanceAsAmount(balance), text, TWO_FIGURES_RECEIVED);
      expect(result).toMatchObject({ ok: false, failure: 'unsure' });
      expect(result).not.toHaveProperty('reading');
    },
  );

  it.each([
    ['neither with a thousands separator', TWO_FIGURES_DECIMAL, '####.##', '#####.##'],
    ['neither with cents', TWO_FIGURES_WHOLE, '#,###', '##,###'],
  ])('saves it when the balance is marked, %s', (_name, text, amount, balance) => {
    const marked = {
      is_transaction: true,
      kind: 'card_purchase',
      slots: [
        { name: 'currency', text: 'LKR' },
        { name: 'amount', text: amount },
        { name: 'account', text: '########' },
        { name: 'merchant', text: 'SAMPLE CAFE' },
        { name: 'date', text: '##/##/##' },
        { name: 'balance', text: `LKR ${balance}` },
      ],
    };
    expect(resolve(marked, text, TWO_FIGURES_RECEIVED)).toMatchObject({
      ok: true,
      parsed: { amount: { minor: 250_000, currency: 'LKR' } },
    });
  });
});

/** Three free-text slots with only a comma between them: the most a template may have. */
const THREE_FREE: readonly SmsPart[] = [
  { lit: 'Paid LKR ' },
  { slot: 'amount' },
  { lit: ' to ' },
  { slot: 'merchant' },
  { lit: ',' },
  { slot: 'other' },
  { lit: ',' },
  { slot: 'other' },
  { lit: ' from A/C ' },
  { slot: 'account' },
  { lit: '.' },
];

/** A purchase through THREE_FREE whose merchant is `merchant`. */
function paidTo(merchant: string): string {
  return `Paid LKR 1.00 to ${merchant},REF,NOTE from A/C 0001.`;
}

/** A debit with a fee: three money figures, the amount, the fee and the balance. */
const FEE_SMS =
  'Lanka Sample Bank: LKR 1,250.00 debited from A/C XXXX0001 at SAMPLE CAFE on 14/11/26. Fee LKR 25.00. Avl Bal LKR 23,456.78';
/** A balance notice after a purchase: its one figure is the balance, never an amount. */
const BALANCE_ONLY_SMS =
  'Lanka Sample Bank: your card ending #4321 was used at SAMPLE CAFE on 14/11/26. Avl Bal LKR 23,456.78';
/** A debit whose balance follows plain words ('leaving'), not a balance's own. */
const LEAVING_SMS =
  'Lanka Sample Bank: LKR 1,250.00 debited from A/C XXXX0001 at SAMPLE CAFE, leaving LKR 23,456.78.';
/** A debit that also prints a limit before its currency code: a figure left over. */
const LIMIT_SMS =
  'Lanka Sample Bank: LKR 1,250.00 debited from A/C XXXX0001 at SAMPLE CAFE on 14/11/26. Daily limit 5000 LKR.';
/** A date, and a time, printed right before the amount's currency ('14/11/26 LKR', '10.15 LKR'). */
const DATE_BEFORE_CURRENCY_SMS =
  'Lanka Sample Bank: on 14/11/26 LKR 1,250.00 debited from A/C XXXX0001 at SAMPLE CAFE.';
const TIME_BEFORE_CURRENCY_SMS =
  'Lanka Sample Bank: on 14/11/26 at 10.15 LKR 1,250.00 debited from A/C XXXX0001 at SAMPLE CAFE.';
/** A credit to an account printed with its currency ('LKR 0012345'): the account is no money figure. */
const CURRENCY_ACCOUNT_SMS = 'Lanka Sample Bank: LKR 2,500.00 credited to LKR 0012345 on 14/11/26.';

describe('the amount and the balance, the right way round (D-132)', () => {
  it('refuses a wording that marks the balance before the amount: the two swapped', () => {
    const swapped = {
      is_transaction: true,
      kind: 'card_purchase',
      slots: [
        { name: 'account', text: '#####' },
        { name: 'balance', text: '#,###.##' },
        { name: 'merchant', text: 'SAMPLE CAFE COLOMBO' },
        { name: 'date', text: '##/##/##' },
        { name: 'time', text: '##:## PM' },
        { name: 'amount', text: '##,###.##' },
      ],
    };
    const result = resolve(swapped, PURCHASE_SMS, PURCHASE_RECEIVED);
    expect(result).toMatchObject({ ok: false, failure: 'unsure' });
    expect(result).not.toHaveProperty('reading');
  });

  it('refuses the two swapped when no balance words come before the amount: the order alone says so', () => {
    const swapped = {
      is_transaction: true,
      kind: 'card_purchase',
      slots: [
        { name: 'balance', text: '#,###.##' },
        { name: 'account', text: '########' },
        { name: 'merchant', text: 'SAMPLE CAFE' },
        { name: 'amount', text: '##,###.##' },
      ],
    };
    expect(resolve(swapped, LEAVING_SMS, TWO_FIGURES_RECEIVED)).toMatchObject({
      ok: false,
      failure: 'unsure',
    });
  });

  it('refuses a fee marked as the amount beside a balance marked right: a figure is left over', () => {
    const feeAsAmount = {
      is_transaction: true,
      kind: 'card_purchase',
      slots: [
        { name: 'account', text: '########' },
        { name: 'merchant', text: 'SAMPLE CAFE' },
        { name: 'date', text: '##/##/##' },
        { name: 'amount', text: '##.##' },
        { name: 'balance', text: 'LKR ##,###.##' },
      ],
    };
    const result = resolve(feeAsAmount, FEE_SMS, TWO_FIGURES_RECEIVED);
    expect(result).toMatchObject({ ok: false, failure: 'unsure' });
    expect(result).not.toHaveProperty('reading');
  });

  it('refuses an amount whose words just before it name a balance', () => {
    const balanceRead = {
      is_transaction: true,
      kind: 'card_purchase',
      slots: [
        { name: 'account', text: '#####' },
        { name: 'merchant', text: 'SAMPLE CAFE' },
        { name: 'date', text: '##/##/##' },
        { name: 'amount', text: '##,###.##' },
      ],
    };
    expect(resolve(balanceRead, BALANCE_ONLY_SMS, TWO_FIGURES_RECEIVED)).toMatchObject({
      ok: false,
      failure: 'unsure',
    });
  });

  it('saves the right marking: the amount first, the balance after it, nothing left over', () => {
    expect(resolve(PURCHASE_ANSWER, PURCHASE_SMS, PURCHASE_RECEIVED)).toMatchObject({
      ok: true,
      parsed: { amount: { minor: 125_000, currency: 'LKR' } },
    });
  });

  it('refuses a figure left over that is printed before its currency code, without cents', () => {
    const marked = {
      is_transaction: true,
      kind: 'card_purchase',
      slots: [
        { name: 'amount', text: '#,###.##' },
        { name: 'account', text: '########' },
        { name: 'merchant', text: 'SAMPLE CAFE' },
        { name: 'date', text: '##/##/##' },
      ],
    };
    expect(resolve(marked, LIMIT_SMS, TWO_FIGURES_RECEIVED)).toMatchObject({ ok: false, failure: 'unsure' });
  });

  it.each([
    ['a date', DATE_BEFORE_CURRENCY_SMS, []],
    ['a time', TIME_BEFORE_CURRENCY_SMS, [{ name: 'time', text: '##.##' }]],
  ])('reads past %s printed before the currency: its digits are no money figure', (_name, text, extra) => {
    const marked = {
      is_transaction: true,
      kind: 'card_purchase',
      slots: [
        { name: 'date', text: '##/##/##' },
        ...extra,
        { name: 'amount', text: '#,###.##' },
        { name: 'account', text: '########' },
        { name: 'merchant', text: 'SAMPLE CAFE' },
      ],
    };
    expect(resolve(marked, text, TWO_FIGURES_RECEIVED)).toMatchObject({
      ok: true,
      parsed: { amount: { minor: 125_000, currency: 'LKR' } },
    });
  });

  it('never counts an account printed with its currency as a money figure', () => {
    const credit = {
      is_transaction: true,
      kind: 'account_credit',
      slots: [
        { name: 'amount', text: '#,###.##' },
        { name: 'account', text: '#######' },
        { name: 'date', text: '##/##/##' },
      ],
    };
    expect(resolve(credit, CURRENCY_ACCOUNT_SMS, TWO_FIGURES_RECEIVED)).toMatchObject({
      ok: true,
      parsed: { amount: { minor: 250_000, currency: 'LKR' } },
    });
  });
});

describe('the amount on the ask path: a refused wording never offers a guess as its amount (D-132)', () => {
  const swapped = [
    { name: 'account', text: '#####' },
    { name: 'balance', text: '#,###.##' },
    { name: 'merchant', text: 'SAMPLE CAFE COLOMBO' },
    { name: 'date', text: '##/##/##' },
    { name: 'time', text: '##:## PM' },
    { name: 'amount', text: '##,###.##' },
  ];

  it('offers no reading when the balance and the amount are swapped and the kind is wrong too', () => {
    const result = resolve(
      { is_transaction: true, kind: 'account_credit', slots: swapped },
      PURCHASE_SMS,
      PURCHASE_RECEIVED,
    );
    // The direction is what was refused; the amount is why nothing is asked, and the record says so.
    expect(result).toMatchObject({ ok: false, failure: 'unsure', unsureOf: 'amount' });
    expect(result).not.toHaveProperty('reading');
  });

  it('offers no reading when a fee is marked as the amount and the kind is wrong too', () => {
    const feeAsAmount = {
      is_transaction: true,
      kind: 'account_credit',
      slots: [
        { name: 'account', text: '########' },
        { name: 'merchant', text: 'SAMPLE CAFE' },
        { name: 'date', text: '##/##/##' },
        { name: 'amount', text: '##.##' },
        { name: 'balance', text: 'LKR ##,###.##' },
      ],
    };
    expect(resolve(feeAsAmount, FEE_SMS, TWO_FIGURES_RECEIVED)).not.toHaveProperty('reading');
  });

  it('still offers its reading when the amount is marked right and only the direction is refused', () => {
    expect(resolve(PURCHASE_AS_CREDIT, PURCHASE_SMS, PURCHASE_RECEIVED)).toMatchObject({
      ok: false,
      reading: { facts: { amount: { minor: 125_000, currency: 'LKR' } } },
    });
  });

  it('reads an ATM answer on a transfer that names no withdrawal by the words: its account stays an account', () => {
    const atm = {
      is_transaction: true,
      kind: 'atm_withdrawal',
      slots: [
        { name: 'amount', text: '#,###.##' },
        { name: 'account', text: '########' },
        { name: 'time', text: '##:##' },
      ],
    };
    expect(resolve(atm, TRANSFER_SMS, TWO_FIGURES_RECEIVED)).toMatchObject({
      ok: false,
      reading: { facts: { account: { kind: 'account_suffix', value: '0001' } }, smsKind: null },
    });
  });
});

describe('free-text slots stay cheap to match', () => {
  it('refuses more than three free-text slots, and two pressed together with only a space', () => {
    const four = {
      ...PURCHASE_ANSWER,
      slots: [
        ...PURCHASE_ANSWER.slots.filter((x) => x.name !== 'balance'),
        { name: 'other', text: 'Dear Customer' },
        { name: 'other', text: 'Avl Bal' },
        { name: 'balance', text: 'LKR ##,###.##' },
      ],
    };
    expect(resolve(four, PURCHASE_SMS, PURCHASE_RECEIVED)).toMatchObject({ ok: false });
    const pressed = {
      ...PURCHASE_ANSWER,
      slots: [
        { name: 'other', text: 'Dear' },
        { name: 'other', text: 'Customer,' },
        ...PURCHASE_ANSWER.slots,
      ],
    };
    expect(resolve(pressed, PURCHASE_SMS, PURCHASE_RECEIVED)).toMatchObject({ ok: false });
  });

  it('gives up on a hostile 1000-character message against three free-text slots in well under a tenth of a second', () => {
    const head = 'Paid LKR 1.00 to ';
    const hostile = `${head}${','.repeat(1000 - head.length)}`;
    const started = performance.now();
    compileSms(THREE_FREE).exec(hostile);
    expect(performance.now() - started).toBeLessThan(100);
  });

  it('reads a free-text slot of at most 120 characters, the most an answer may mark', () => {
    const re = compileSms(THREE_FREE);
    expect([re.test(paidTo('S'.repeat(120))), re.test(paidTo('S'.repeat(121)))]).toStrictEqual([true, false]);
  });

  it('reads a long message that nearly matches in well under a tenth of a second', () => {
    const template = learned(PURCHASE_ANSWER, PURCHASE_SMS, PURCHASE_RECEIVED);
    const long = `Dear Customer, your card ending #4321 was used for LKR 1.00 at ${'SAMPLE '.repeat(130)}on`;
    const started = performance.now();
    applySmsTemplate(template, long, ctx(PURCHASE_AGAIN_RECEIVED));
    expect(performance.now() - started).toBeLessThan(100);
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
  ])(
    'refuses %s (a refusal that cut the wording also says what it read, to ask)',
    (_name, answer, detail) => {
      expect(resolve(answer, PURCHASE_SMS, PURCHASE_RECEIVED)).toMatchObject({
        ok: false,
        failure: 'invalid_template',
        detail,
      });
    },
  );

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
