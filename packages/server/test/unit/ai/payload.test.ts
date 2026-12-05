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
import { describe, expect, it } from 'vitest';
import { fromModelAmount, toModelAmount } from '../../../src/ai/amounts.ts';
import { EXPLAIN_SETTINGS } from '../../../src/ai/config.ts';
import { buildExplanationRequest, idOfRef, PAYMENT_REF } from '../../../src/ai/payload.ts';
import type { PayloadInput, PaymentFacts } from '../../../src/ai/payload.ts';
import { MAX_DESCRIPTOR, scrubDescriptor, scrubText } from '../../../src/ai/scrub.ts';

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

/** The code point of zero in the scripts a bank or merchant may print digits in (each runs 0-9). */
/** ASCII, Sinhala lith, Tamil and full-width zeros (U+0030, U+0DE6, U+0BE6, U+FF10). */
const DIGIT_ZEROS = [48, 3558, 3046, 65_296] as const;

/** The text with its ASCII digits written in the script whose zero is `zero` (one of DIGIT_ZEROS). */
function inScript(text: string, zero: number): string {
  return text.replaceAll(/[0-9]/gu, (d) => String.fromCodePoint(zero + Number(d)));
}

const separatorArb = constantFrom(' ', '-', '.', '/', '_');
const group4 = stringMatching(/^\d{4}$/u);

/** An account number, card number or phone number a bank could print in a descriptor. */
const asciiSecretArb = oneof(
  stringMatching(/^\d{8,16}$/u),
  stringMatching(/^\*{4}\d{4}$/u),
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
  return secret.match(/\p{Nd}{4,}/gu) ?? [];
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
