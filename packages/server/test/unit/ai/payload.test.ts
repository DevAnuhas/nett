/**
 * What goes to OpenAI (docs/ai.md §4, ai/payload.ts, ai/scrub.ts): the scrubber case by case, the
 * amounts as major-unit strings, refs in place of ids (and a ref never sent mapping to nothing), and
 * a property test over random transactions: no field outside the request type, no run of five
 * digits in any descriptor, name or fact, and no account number from a transaction anywhere.
 */
import {
  array,
  assert,
  constantFrom,
  integer,
  oneof,
  property,
  record,
  string,
  stringMatching,
  tuple,
} from 'fast-check';
import { COMBANK_SAMPLES } from '@nett/core/parsers/banks/combank/fixtures/sms.ts';
import { describe, expect, it } from 'vitest';
import { fromModelAmount, toModelAmount } from '../../../src/ai/amounts.ts';
import { EXPLAIN_SETTINGS } from '../../../src/ai/config.ts';
import { buildExplanationRequest, idOfRef, PAYMENT_REF } from '../../../src/ai/payload.ts';
import type { PayloadInput, PaymentFacts } from '../../../src/ai/payload.ts';
import {
  containsPrivateBankText,
  MAX_DESCRIPTOR,
  scrubDescriptor,
  scrubText,
} from '../../../src/ai/scrub.ts';

describe('the descriptor scrubber', () => {
  it.each([
    ['CEFT 1234567890 SAMPLE AMA', 'CEFT # SAMPLE AMA'],
    ['POS ****1234 SAMPLE CAFE', 'POS # SAMPLE CAFE'],
    ['CARD 4111 **** **** 1111', 'CARD #'],
    ['XXXX-XXXX-XXXX-9876 SAMPLE STORE', '# SAMPLE STORE'],
    ['SAMPLE MOBILE +94 77 123 4567', 'SAMPLE MOBILE #'],
    ['TOP UP 077-1234567', 'TOP UP #'],
    ['REF 98765 SAMPLE HOSTING', 'REF # SAMPLE HOSTING'],
    ['SAMPLE CAFE COLOMBO 03', 'SAMPLE CAFE COLOMBO 03'],
    ['XXL SAMPLE FASHION 1234', 'XXL SAMPLE FASHION 1234'],
    ['STORE 02 XXL FASHION', 'STORE 02 XXL FASHION'],
    ['STORE 02 X Xpress', 'STORE 02 X Xpress'],
    ['SAMPLE MAXX 02', 'SAMPLE MAXX 02'],
    ['SAMPLE MAXX - 1234', 'SAMPLE MAXX - 1234'],
    ['SAMPLE MAXXXX 02', 'SAMPLE MAXXXX 02'],
    ['SAMPLE MAXXXX 02/12', 'SAMPLE MAXXXX 02/12'],
    ['SAMPLE MAXXXX-5678', 'SAMPLE MAXXXX-5678'],
    ['SAMPLE 2026XXL FASHION', 'SAMPLE 2026XXL FASHION'],
    ['CARD 4111XX XPRESS MARKET', 'CARD # XPRESS MARKET'],
    ['CARD 4111XX XXL MARKET', 'CARD # XXL MARKET'],
    ['CARD BRANCH 02 XXL MARKET', 'CARD BRANCH 02 XXL MARKET'],
    ['CARD 02 XXL MARKET', 'CARD 02 XXL MARKET'],
    ['VISA 2 × POINTS ON GROCERIES', 'VISA 2 × POINTS ON GROCERIES'],
    ['VISA × 2 POINTS ON GROCERIES', 'VISA × 2 POINTS ON GROCERIES'],
    ['VISA × 250 POINTS ON GROCERIES', 'VISA × 250 POINTS ON GROCERIES'],
    ['CEFT TO SAMPLE NAME 02', 'CEFT TO SAMPLE NAME 02'],
    ['Card: 5678', 'Card: #'],
    ['Available balance: Rs. 1,200.00', 'Available balance: #'],
    ['Balance: Rs. 1,200.00', 'Balance: #'],
    ['Available balance:\u200E Rs. 1,200.00', 'Available balance: #'],
    ['Available bal\uFEFFance: Rs. 1,200.00', 'Available balance: #'],
    ['Available balance\u0085: Rs. 1,200.00', 'Available balance : #'],
    ['Ca\uFEFFrd: 5678', 'Card: #'],
    ['\u007F5678', '#'],
    ['\u0085Ｘ５６７\u007F', '#'],
    ['\u001F#567\u200E', '#'],
    ['[X567]', '#'],
    ['"X567"', '#'],
    ["'X567'", '#'],
    ['"5678"', '#'],
    ['`5678`', '#'],
    ['< X567 >', '#'],
    ['[SAMPLE 1234]', '[SAMPLE 1234]'],
    [' (「Ｘ５６７」) ', '#'],
    ['\u200E«5678»\u0085', '#'],
    ['CARD\u200E: 5678', 'CARD: #'],
    ['කා\u200Dමර Card\u034F: 5678', 'කා\u200Dමර Card: #'],
    [COMBANK_SAMPLES.declined.replace('amount was', 'amount\nwas'), '#'],
    [`My sample payment. ${COMBANK_SAMPLES.declined}`, '#'],
    [`My sample payment. ${COMBANK_SAMPLES.credit}`, '#'],
    ['SAMPLE AC/DC 5678', 'SAMPLE AC/DC 5678'],
    ['CARD 4111X X Xpress MARKET', 'CARD # Xpress MARKET'],
    ['SAMPLE CARDX STORE', 'SAMPLE CARDX STORE'],
    ['SAMPLE CREDITCARDXPRESS', 'SAMPLE CREDITCARDXPRESS'],
    ['සාම්පල් කඩේ 0112345678', 'සාම්පල් කඩේ #'],
    ['மாதிரி கடை  ****5678', 'மாதிரி கடை #'],
    ['SAMPLE\u0000SHOP\n12', 'SAMPLE SHOP 12'],
  ])('%s → %s', (input, expected) => {
    expect(scrubDescriptor(input)).toBe(expected);
  });

  it('keeps every script as written and cuts to its cap', () => {
    const long = 'සා'.repeat(200);
    expect(scrubDescriptor(long).length).toBeLessThanOrEqual(MAX_DESCRIPTOR);
    expect(scrubText('Kamal 0771234567', 80)).toBe('Kamal #');
  });

  it('never leaves a run of five digits, whatever the text', () => {
    assert(
      property(string({ maxLength: 300 }), (text) => {
        expect(scrubDescriptor(text)).not.toMatch(/\d{5}/u);
      }),
    );
  });

  it.each([
    ['BANK 0012\u034F3456\u034F7890', ['0012', '3456', '7890']],
    ['CARD ****（１２３４）', ['1234']],
    ['CARD X\u200BX\u200BX\u200BX1234', ['1234']],
    ['CARD 1234[＊＊＊＊]', ['1234']],
    ['BANK 0012\u00853456\u00857890', ['0012', '3456', '7890']],
    ['CARD 1234 * * * * 5678', ['1234', '5678']],
    ['CARD **** «1234»', ['1234']],
    ['CARD ending #1234', ['1234']],
    ['CARD ●●●● 1234', ['1234']],
    ['A/CXXXX-5678', ['5678']],
    ['A/Cxxxx567', ['567']],
    ['A/Cx567', ['567']],
    ['A/C*567', ['567']],
    ['AC X567', ['567']],
    ['CEFT TO *567', ['567']],
    ['CEFT TO X567', ['567']],
    ['CEFT TO 5678', ['5678']],
    ['CEFT TO 5678 SAMPLE PAYEE', ['5678']],
    ['CEFT FROM Ｘ５６７', ['567']],
    ['SLIPS TO *567', ['567']],
    ['*567', ['567']],
    ['X567', ['567']],
    ['5678', ['5678']],
    ['A/C 5678', ['5678']],
    ['Ａ／Ｃ　＊５６７', ['567']],
    ['A/C 56 78', ['56', '78']],
    ['ACCOUNT NO: 5678', ['5678']],
    ['CARDXXXX-56', ['56']],
    ['card ending with #567', ['567']],
    ['CARD 123xxSAMPLE', ['123']],
    ['ACCTXXXX–XXXX–5678', ['5678']],
    ['ACCOUNT NUMBERXXXX-5678', ['5678']],
    ['CARD NOXXXX-5678', ['5678']],
    ['DEBIT_CARDXXXX-5678', ['5678']],
    ['CARDNOXX5678', ['5678']],
    ['ACCOUNTNOXX5678', ['5678']],
    ['DEBITCARDXX5678', ['5678']],
    ['MASTERCARDxxxx5678', ['5678']],
    ['MASTER CARD NOＸＸ５６７８', ['5678']],
    ['VISAxx5678', ['5678']],
    ['VISACARDNOxx5678', ['5678']],
    ['CARD ■■■■ 5678', ['5678']],
    ['CARD 4111XXXXSAMPLE', ['4111']],
    ['CARD 4111XXSAMPLE', ['4111']],
    ['CARD 4111XX5678SAMPLE', ['4111', '5678']],
    ['CARD ４１１１ＸＸＸＸSAMPLE', ['4111']],
    ['CREDIT_CARD_NUMBERX\u034FX-５６７８', ['5678']],
    ['A/C NO: 5678', ['5678']],
    ['CARD ending 1234', ['1234']],
    ['CARD ending with 1234', ['1234']],
    ['CARD ending: 1234', ['1234']],
    ['card ends in 12\u200B34', ['12', '34']],
  ] as const)('scrubs numbers with invisible joiners or bracketed masks (%s)', (input, groups) => {
    const scrubbed = scrubDescriptor(input);
    for (const group of groups) expect(scrubbed).not.toContain(group);
    expect(scrubbed).toContain('#');
  });
});

describe('fields at the model boundary', () => {
  it('redacts labelled fields interrupted by invisible formatting across the model payload', () => {
    const balance = 'Available balance:\u200E Rs. 1,200.00';
    const card = 'Card\u200E: 5678';
    const input = sampleInput();
    const { request } = buildExplanationRequest({
      ...input,
      payment: { ...input.payment, descriptor: balance },
      candidates: [payment('candidate-secret-card', card, 100_000)],
      people: [{ id: 'sample-person', name: card }],
      categories: [{ id: 'sample-category', name: balance }],
      facts: [balance],
      followUps: [{ question: card, answer: 'Use 1500 as my share' }],
    });
    expect(JSON.stringify(request)).not.toMatch(/5678|1,200\.00/u);
    expect(request.followUps).toStrictEqual([{ question: 'Card: #', answer: 'Use 1500 as my share' }]);
    expect(request.payment.amount).toBe('-4000.00');
  });

  it.each(['\u034F', '\u200B', '\u200E', '\u2060', '\uFEFF'])(
    'uses the same recognition for pasted fields and automatic text with %s',
    (invisible) => {
      const balance = `Available bal${invisible}ance: Rs. 1,200.00`;
      const card = `Ca${invisible}rd: 5678`;
      const input = sampleInput();
      const { request } = buildExplanationRequest({
        ...input,
        payment: { ...input.payment, descriptor: balance },
        people: [{ id: 'sample-person', name: `SAM${invisible}PLE OWNER MARKET` }],
        followUps: [{ question: card, answer: 'Use 1500 as my share' }],
        ownerName: 'Sample Owner',
      });
      expect([containsPrivateBankText(balance), containsPrivateBankText(card)]).toStrictEqual([true, true]);
      expect(request.payment.descriptor).toBe('Available balance: #');
      expect(request.people[0]?.name).toBe('# MARKET');
      expect(request.followUps).toStrictEqual([{ question: 'Card: #', answer: 'Use 1500 as my share' }]);
    },
  );

  it.each([
    ['SAMPLE123456 MARKET', '# MARKET'],
    ['SAM\u200EPLE123456 MARKET', '# MARKET'],
    ['SAMPLE 1234 MARKET', '# 1234 MARKET'],
  ])('checks owner-name words after number redaction in %s', (descriptor, expected) => {
    const input = sampleInput();
    const { request } = buildExplanationRequest({
      ...input,
      ownerName: 'Sample Owner',
      payment: { ...input.payment, descriptor },
      people: [{ id: 'sample-person', name: descriptor }],
      followUps: [{ question: descriptor, answer: 'Use 1500 as my share' }],
    });
    expect(request.payment.descriptor).toBe(expected);
    expect(request.people[0]?.name).toBe(expected);
    expect(request.followUps).toStrictEqual([{ question: expected, answer: 'Use 1500 as my share' }]);
  });
});

describe('amounts across the boundary', () => {
  it.each([
    [-400_000, 'LKR', '-4000.00'],
    [123_456_789, 'LKR', '1234567.89'],
    [5, 'LKR', '0.05'],
    [1500, 'JPY', '1500'],
    [-1234, 'KWD', '-1.234'],
  ])('writes %i %s as %s: signed major units, the minor digits, no grouping', (minor, currency, text) => {
    expect(toModelAmount(minor, currency)).toBe(text);
  });

  it.each([
    ['1000.00', 100_000],
    ['1000', 100_000],
    ['0.1', 10],
  ])('reads %s back as %i', (text, minor) => {
    expect(fromModelAmount(text, 'LKR')).toBe(minor);
  });

  it.each(['1000.005', '-1000.00', '1,000.00', 'Rs 1000', '1e3', ''])('refuses %s', (text) => {
    expect(fromModelAmount(text, 'LKR')).toBeNull();
  });

  it('round-trips any amount', () => {
    assert(
      property(integer({ min: 0, max: 9_999_999_999_999 }), (minor) => {
        expect(fromModelAmount(toModelAmount(minor, 'LKR'), 'LKR')).toBe(minor);
      }),
    );
  });
});

function payment(id: string, descriptor: string, amountMinor: number, date = '2026-11-28'): PaymentFacts {
  return { transactionId: id, descriptor, amountMinor, date };
}

function sampleInput(): PayloadInput {
  return {
    words: 'Ama and Kamal sent 1,000 each, Nimal gave cash',
    followUps: [],
    currency: 'LKR',
    payment: payment('id-bill', 'SAMPLE HOSTING', -400_000),
    candidates: [payment('id-ama', 'CEFT 1234567890 AMA', 100_000, '2026-11-27')],
    people: [
      { id: 'id-p-ama', name: 'Ama' },
      { id: 'id-p-kamal', name: 'Kamal' },
    ],
    categories: [{ id: 'id-c-subs', name: 'Subscriptions' }],
    facts: ['Server bills are split equally with Ama and Kamal.'],
    ownerName: null,
  };
}

describe('the owner’s own name', () => {
  it('is taken out of every descriptor, whole words of 3 letters or more, whatever the case', () => {
    const { request } = buildExplanationRequest({
      ...sampleInput(),
      ownerName: 'Sample Owner Perera',
      payment: payment('id-bill', 'TRANSFER FROM SAMPLE O PERERA', -400_000),
      candidates: [
        payment('id-a', 'CEFT perera to AMA', 100_000, '2026-11-27'),
        payment('id-b', 'PEREIRA OWNERSHIP', 100_000, '2026-11-26'),
      ],
    });
    expect(request.payment.descriptor).toBe('TRANSFER FROM # O #');
    expect(request.candidates.map((c) => c.descriptor)).toStrictEqual(['CEFT # to AMA', 'PEREIRA OWNERSHIP']);
    expect(JSON.stringify(request)).not.toMatch(/perera/iu);
  });

  it('changes nothing when the owner has no name', () => {
    const { request } = buildExplanationRequest(sampleInput());
    expect(request.payment.descriptor).toBe('SAMPLE HOSTING');
  });

  it('scrubs stored text and follow-up prompts while keeping the words the person submitted', () => {
    const label = 'Sample Owner 0012–3456–7890';
    const answer = 'I meant the second person.';
    const input = sampleInput();
    const { request } = buildExplanationRequest({
      ...input,
      ownerName: 'Sample Owner',
      people: [{ id: 'id-person', name: label }],
      categories: [{ id: 'id-category', name: label }],
      facts: [label],
      followUps: [{ question: label, answer }],
    });
    expect(request.people[0]?.name).toBe('#');
    expect(request.categories[0]?.name).toBe('#');
    expect(request.facts).toStrictEqual(['#']);
    expect(request.followUps).toStrictEqual([{ question: '#', answer }]);
    expect(request.explanation).toBe(input.words);
  });

  it('matches owner name words whose case conversion introduces a combining mark', () => {
    const { request } = buildExplanationRequest({
      ...sampleInput(),
      ownerName: 'İpek',
      people: [
        { id: 'id-person-a', name: 'İpek' },
        { id: 'id-person-b', name: 'i\u0307pek' },
        { id: 'id-person-c', name: 'İpekoğlu' },
      ],
    });
    expect(request.people.map((person) => person.name)).toStrictEqual(['#', '#', 'İpekoğlu']);
  });

  it('matches the two lower-case forms of Greek sigma in owner name words', () => {
    const { request } = buildExplanationRequest({
      ...sampleInput(),
      ownerName: 'ΝΙΚΟΣ',
      people: [{ id: 'id-person', name: 'Νικοσ' }],
    });
    expect(request.people[0]?.name).toBe('#');
  });
});

describe('the request and its refs', () => {
  it('names the payment and the window by refs, scrubbed, with signed major-unit amounts', () => {
    const { request } = buildExplanationRequest(sampleInput());
    expect(request.payment).toStrictEqual({
      ref: PAYMENT_REF,
      descriptor: 'SAMPLE HOSTING',
      amount: '-4000.00',
      date: '2026-11-28',
    });
    expect(request.candidates).toStrictEqual([
      { ref: 't2', descriptor: 'CEFT # AMA', amount: '1000.00', date: '2026-11-27' },
    ]);
    expect(request.country).toBe('LK');
  });

  it('names people and categories by refs and sends no id at all', () => {
    const { request } = buildExplanationRequest(sampleInput());
    expect(request.people).toStrictEqual([
      { ref: 'p1', name: 'Ama' },
      { ref: 'p2', name: 'Kamal' },
    ]);
    expect(request.categories).toStrictEqual([{ ref: 'c1', name: 'Subscriptions', description: null }]);
    expect(JSON.stringify(request)).not.toMatch(/id-/u);
  });

  it('maps each ref it sent back to its id on the server', () => {
    const { refs } = buildExplanationRequest(sampleInput());
    expect(idOfRef(refs.candidates, 't2')).toBe('id-ama');
    expect(idOfRef(refs.people, 'p2')).toBe('id-p-kamal');
    expect(idOfRef(refs.categories, 'c1')).toBe('id-c-subs');
  });

  it('maps a ref it never sent to nothing, whatever it looks like', () => {
    const { refs } = buildExplanationRequest(sampleInput());
    const foreign = ['t3', 'p3', 'c2', 't1', 'id-ama', '', 'P1'].map((ref) => idOfRef(refs.candidates, ref));
    expect(foreign.every((id) => id === null)).toBe(true);
    expect(idOfRef(refs.people, 't2')).toBeNull();
  });

  it('cuts the window and the facts to their bounds', () => {
    const many = Array.from({ length: 50 }, (_, i) => payment(`id-${i}`, `SAMPLE ${i}`, 1000 + i));
    const facts = Array.from({ length: 20 }, (_, i) => `Fact ${i}`);
    const { request, refs } = buildExplanationRequest({ ...sampleInput(), candidates: many, facts });
    expect(request.candidates).toHaveLength(EXPLAIN_SETTINGS.windowMax);
    expect(refs.candidates.size).toBe(EXPLAIN_SETTINGS.windowMax);
    expect(request.facts).toHaveLength(EXPLAIN_SETTINGS.maxFacts);
  });
});

const REQUEST_KEYS = [
  'explanation',
  'followUps',
  'payment',
  'candidates',
  'people',
  'categories',
  'facts',
  'country',
  'currency',
].toSorted();

/** ASCII, Sinhala lith, Tamil and full-width zeros (U+0030, U+0DE6, U+0BE6, U+FF10). */
const DIGIT_ZEROS = [48, 3558, 3046, 65_296] as const;

/** The text with its ASCII digits written in the script whose zero is `zero` (one of DIGIT_ZEROS). */
function inScript(text: string, zero: number): string {
  return text.replaceAll(/[0-9]/gu, (d) => String.fromCodePoint(zero + Number(d)));
}

const separatorArb = constantFrom(
  ' ',
  '\u00A0',
  '\u2009',
  '-',
  '\u2010',
  '\u2011',
  '\u2013',
  '\u2014',
  '\u2212',
  '\uFF0D',
  '\u00AD',
  '\u200B',
  '\u200E',
  '\u034F',
  '\u0085',
  '\u115F',
  '\u2060',
  ' - ',
  '.',
  '/',
  '_',
);
const group4 = stringMatching(/^\d{4}$/u);

/** An account number, card number or phone number a bank could print in a descriptor. */
const asciiSecretArb = oneof(
  stringMatching(/^\d{8,16}$/u),
  tuple(
    constantFrom('****', '＊＊＊＊', '∗∗∗∗', '●●●●', '#', 'X\u200BX\u200BX\u200BX'),
    group4,
    constantFrom(['', ''], ['(', ')'], [' [', ']']),
  ).map(([mask, digits, [open, close]]) => mask + open + digits + close),
  stringMatching(/^\+94 7\d \d{3} \d{4}$/u),
  stringMatching(/^07\d-\d{7}$/u),
  // A card number in groups, any separator.
  tuple(array(group4, { minLength: 2, maxLength: 4 }), separatorArb).map(([groups, sep]) => groups.join(sep)),
  // A masked card number in groups, any separator.
  tuple(group4, separatorArb, group4).map(([a, sep, b]) => `${a}${sep}XXXX${sep}XXXX${sep}${b}`),
);

/** The same, in any digit script. */
const secretArb = tuple(asciiSecretArb, constantFrom(...DIGIT_ZEROS)).map(([text, digits]) =>
  inScript(text, digits),
);

/** The secret's groups of 4 digits or more (any script): none may reach the model. */
function digitGroups(secret: string): string[] {
  return secret.normalize('NFKC').match(/\p{Nd}{4,}/gu) ?? [];
}

const wordArb = stringMatching(/^[A-Z]{2,10}$/u);

const txnArb = record({
  secret: secretArb,
  before: wordArb,
  after: wordArb,
  amountMinor: integer({ min: 1, max: 999_999_999 }),
});

describe('the payload, for any transaction (property)', () => {
  it('sends only the request’s fields, and no group of 4 digits from any account or card number', () => {
    assert(
      property(
        txnArb,
        array(txnArb, { maxLength: 40 }),
        array(secretArb, { maxLength: 5 }),
        (pay, cands, nameSecrets) => {
          const input: PayloadInput = {
            ...sampleInput(),
            payment: payment('id-pay', `${pay.before} ${pay.secret} ${pay.after}`, -pay.amountMinor),
            candidates: cands.map((c, i) =>
              payment(`id-c${i}`, `${c.before} ${c.secret} ${c.after}`, c.amountMinor),
            ),
            people: nameSecrets.map((s, i) => ({ id: `id-p${i}`, name: `Person ${s}` })),
          };
          const { request } = buildExplanationRequest(input);
          expect(Object.keys(request).toSorted()).toStrictEqual(REQUEST_KEYS);
          for (const p of [request.payment, ...request.candidates]) {
            expect(Object.keys(p).toSorted()).toStrictEqual(['amount', 'date', 'descriptor', 'ref']);
          }
          const texts = [
            request.payment.descriptor,
            ...request.candidates.map((c) => c.descriptor),
            ...request.people.map((p) => p.name),
            ...request.categories.map((c) => c.name),
            ...request.facts,
          ];
          for (const text of texts) expect(text).not.toMatch(/\p{Nd}{5}/u);
          // Amounts and dates are left out: they carry digits of their own.
          const groups = [pay.secret, ...cands.map((c) => c.secret), ...nameSecrets].flatMap((secret) =>
            digitGroups(secret),
          );
          const leaked = groups.filter((group) => texts.some((text) => text.includes(group)));
          expect(leaked).toStrictEqual([]);
        },
      ),
      { numRuns: 200 },
    );
  });
});
