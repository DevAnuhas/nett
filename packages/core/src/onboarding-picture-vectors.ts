/**
 * The vectors that pin `parsePicture` (onboarding.ts, docs/onboarding.md §2, D-194, D-195): what a
 * device sends, and the picture or the exact problem list it gives, worked out by hand.
 * `scripts/export-onboarding-vectors.ts` writes them to `packages/core/fixtures/onboarding-picture.json`,
 * which the iPhone app's Swift port runs with its own copy of the catalog: the web, the server and
 * the iPhone must refuse the same pictures with the same problems. Every input is JSON data, so it
 * reaches Swift as written: a lone surrogate cannot travel in JSON and is tested in TypeScript only.
 */
import type { OnboardingPicture, PictureCheck, PictureProblem, PictureProblemCode } from './onboarding.ts';

export interface PictureVector {
  why: string;
  /** What a device sends: JSON data. */
  input: unknown;
  expected: PictureCheck;
}

type Json = Record<string, unknown>;

const LARGEST = 10_000_000_000; // Rs 100,000,000.00
const lkr = (minor: number): { minor: number; currency: 'LKR' } => ({ minor, currency: 'LKR' });

/** The picture most vectors start from: valid, and returned exactly as sent. */
function usual(): OnboardingPicture {
  return {
    version: 1,
    institutions: ['boc', 'frimi'],
    payday: 25,
    salary: lkr(15_000_000),
    monthly: [
      { kind: 'rent', label: 'Rent', amount: lkr(4_500_000) },
      { kind: 'bills', label: 'Electricity', amount: lkr(650_000) },
      { kind: 'savings', label: 'Savings', percentBp: 1000 },
    ],
  };
}

/** The usual picture with some keys replaced, as a device might send it. */
function usualWith(changes: Json): Json {
  return { ...usual(), ...changes };
}

/** The usual picture with its first monthly item replaced. */
function firstItem(item: unknown): Json {
  return usualWith({ monthly: [item, ...usual().monthly.slice(1)] });
}

/** The usual picture with its first monthly item, rent, labelled `label`. */
function rentLabelled(label: string): Json {
  return firstItem({ kind: 'rent', label, amount: lkr(4_500_000) });
}

/** The usual picture with its savings item replaced. */
function savingsItem(item: unknown): Json {
  return usualWith({ monthly: [...usual().monthly.slice(0, 2), item] });
}

const accepted = (picture: OnboardingPicture): PictureCheck => ({ ok: true, picture });
const refused = (...problems: (readonly [string, PictureProblemCode])[]): PictureCheck => ({
  ok: false,
  problems: problems.map(([path, code]): PictureProblem => ({ path, code })),
});

/** The usual picture as parsePicture returns it, with its first monthly item, rent, labelled `label`. */
function acceptedRent(label: string): PictureCheck {
  const picture = usual();
  return accepted({
    ...picture,
    monthly: [{ kind: 'rent', label, amount: lkr(4_500_000) }, ...picture.monthly.slice(1)],
  });
}

/** Twenty-one catalog banks: one more than a picture may name. */
const TWENTY_ONE_BANKS = [
  'amana',
  'boc',
  'bochina',
  'cargills',
  'citi',
  'combank',
  'deutsche',
  'dfcc',
  'habib',
  'hnb',
  'hdfc',
  'hsbc',
  'indianbank',
  'iob',
  'mcb',
  'ndb',
  'nsb',
  'ntb',
  'pabc',
  'peoples',
  'psb',
];

/** The largest picture: twenty institutions, and the salary and twenty items at the largest amount. */
function largest(): OnboardingPicture {
  const kinds = ['rent', 'bills', 'loan', 'other'] as const;
  return {
    version: 1,
    institutions: [...TWENTY_ONE_BANKS.slice(0, 18), 'frimi', 'paypal'],
    payday: 31,
    salary: lkr(LARGEST),
    monthly: [
      ...Array.from({ length: 19 }, (_, i) => ({
        kind: kinds[i % kinds.length] ?? 'other',
        label: `Payment ${i + 1}`,
        amount: lkr(LARGEST),
      })),
      { kind: 'savings', label: 'Savings', amount: lkr(LARGEST) },
    ],
  };
}

/**
 * Characters that would make a label more than one line, or read differently from what it holds
 * (D-195): the line and paragraph separators (the first two: White_Space, so dropped at either end),
 * every bidirectional control, and the invisible zero-width space, word joiner and byte order mark.
 */
export const LABEL_BREAKERS: readonly (readonly [string, string])[] = [
  ['a line separator', '\u2028'],
  ['a paragraph separator', '\u2029'],
  ['an Arabic letter mark', '\u061C'],
  ['a left-to-right mark', '\u200E'],
  ['a right-to-left mark', '\u200F'],
  ['a left-to-right embedding', '\u202A'],
  ['a right-to-left embedding', '\u202B'],
  ['a pop directional formatting', '\u202C'],
  ['a left-to-right override', '\u202D'],
  ['a right-to-left override', '\u202E'],
  ['a left-to-right isolate', '\u2066'],
  ['a right-to-left isolate', '\u2067'],
  ['a first strong isolate', '\u2068'],
  ['a pop directional isolate', '\u2069'],
  ['a zero-width space', '\u200B'],
  ['a word joiner', '\u2060'],
  ['a byte order mark (zero-width no-break space)', '\uFEFF'],
];

/** Sri Lanka, in Sinhala: the zero-width joiner after the virama makes the rakaransaya, and stays. */
const SRI_LANKA_SINHALA = '\u0DC1\u0DCA\u200D\u0DBB\u0DD3 \u0DBD\u0D82\u0D9A\u0DCF';
/** "I want", in Persian: the zero-width non-joiner keeps the prefix apart, and stays. */
const I_WANT_PERSIAN = '\u0645\u06CC\u200C\u062E\u0648\u0627\u0647\u0645';

const codeOf = (char: string): string =>
  `U+${(char.codePointAt(0) ?? 0).toString(16).toUpperCase().padStart(4, '0')}`;

const ACUTE = '\u0301'; // a combining acute accent: its own code point
const FAMILY = '\u{1F469}\u200D\u{1F469}\u200D\u{1F467}'; // woman, ZWJ, woman, ZWJ, girl: 5 code points

export const PICTURE_VECTORS: readonly PictureVector[] = [
  // Accepted.
  { why: 'a full picture comes back as it was sent', input: usual(), expected: accepted(usual()) },
  {
    why: 'the smallest picture: no banks, no salary, nothing paid monthly',
    input: { version: 1, institutions: [], payday: 1, salary: null, monthly: [] },
    expected: accepted({ version: 1, institutions: [], payday: 1, salary: null, monthly: [] }),
  },
  {
    why: 'banks and every wallet in the catalog',
    input: usualWith({ institutions: ['frimi', 'genie', 'paypal', 'combank'] }),
    expected: accepted({ ...usual(), institutions: ['frimi', 'genie', 'paypal', 'combank'] }),
  },
  {
    why: 'the largest picture: twenty institutions, the salary and twenty items at Rs 100,000,000.00 each',
    input: largest(),
    expected: accepted(largest()),
  },
  {
    why: 'savings as a fixed amount equal to the salary',
    input: savingsItem({ kind: 'savings', label: 'Savings', amount: lkr(15_000_000) }),
    expected: accepted({
      ...usual(),
      monthly: [
        ...usual().monthly.slice(0, 2),
        { kind: 'savings', label: 'Savings', amount: lkr(15_000_000) },
      ],
    }),
  },
  {
    why: 'savings at 100 %',
    input: savingsItem({ kind: 'savings', label: 'Savings', percentBp: 10_000 }),
    expected: accepted({
      ...usual(),
      monthly: [...usual().monthly.slice(0, 2), { kind: 'savings', label: 'Savings', percentBp: 10_000 }],
    }),
  },
  {
    why: 'savings at 0.01 %',
    input: savingsItem({ kind: 'savings', label: 'Savings', percentBp: 1 }),
    expected: accepted({
      ...usual(),
      monthly: [...usual().monthly.slice(0, 2), { kind: 'savings', label: 'Savings', percentBp: 1 }],
    }),
  },
  {
    why: 'a savings amount with no salary to compare it with',
    input: usualWith({
      salary: null,
      monthly: [{ kind: 'savings', label: 'Savings', amount: lkr(LARGEST) }],
    }),
    expected: accepted({
      ...usual(),
      salary: null,
      monthly: [{ kind: 'savings', label: 'Savings', amount: lkr(LARGEST) }],
    }),
  },
  {
    why: 'white space around a label is dropped, white space inside it is kept',
    input: rentLabelled('\u00A0 Flat  rent\t\u3000'),
    expected: acceptedRent('Flat  rent'),
  },
  {
    why: 'a line separator at the end of a label is white space, so it is dropped',
    input: rentLabelled('Rent\u2028'),
    expected: acceptedRent('Rent'),
  },
  {
    why: 'a label of 40 letters',
    input: rentLabelled('R'.repeat(40)),
    expected: acceptedRent('R'.repeat(40)),
  },
  {
    why: 'a label of 40 emoji: 40 code points, 80 UTF-16 units',
    input: rentLabelled('\u{1F3E0}'.repeat(40)),
    expected: acceptedRent('\u{1F3E0}'.repeat(40)),
  },
  {
    why: 'a label of 20 accented letters, each a letter and a combining mark: 40 code points',
    input: rentLabelled(`e${ACUTE}`.repeat(20)),
    expected: acceptedRent(`e${ACUTE}`.repeat(20)),
  },
  {
    why: 'a label of 8 family emoji, each 5 code points joined by zero-width joiners: 40 code points',
    input: rentLabelled(FAMILY.repeat(8)),
    expected: acceptedRent(FAMILY.repeat(8)),
  },
  {
    why: 'a Sinhala label keeps its zero-width joiner',
    input: rentLabelled(SRI_LANKA_SINHALA),
    expected: acceptedRent(SRI_LANKA_SINHALA),
  },
  {
    why: 'a Persian label keeps its zero-width non-joiner',
    input: rentLabelled(I_WANT_PERSIAN),
    expected: acceptedRent(I_WANT_PERSIAN),
  },
  {
    why: 'a combining mark after a space keeps the space: a label is trimmed by code point, never by Character',
    input: rentLabelled('Rent \u0301'),
    expected: acceptedRent('Rent \u0301'),
  },
  // Refused: the picture as a whole.
  { why: 'a list is not a picture', input: [usual()], expected: refused(['', 'wrong_type']) },
  { why: 'null is not a picture', input: null, expected: refused(['', 'wrong_type']) },
  {
    why: 'a key the shape does not have, at the top',
    input: usualWith({ name: 'Sample' }),
    expected: refused(['name', 'unknown_key']),
  },
  {
    why: 'keys the shape does not have, in the salary, an item and an amount, each reported where it is',
    input: usualWith({
      salary: { minor: 15_000_000, currency: 'LKR', note: 'take-home' },
      monthly: [
        { kind: 'rent', label: 'Rent', amount: lkr(4_500_000), dueDay: 1 },
        { kind: 'bills', label: 'Electricity', amount: { minor: 650_000, currency: 'LKR', major: 6500 } },
      ],
    }),
    expected: refused(
      ['salary.note', 'unknown_key'],
      ['monthly.0.dueDay', 'unknown_key'],
      ['monthly.1.amount.major', 'unknown_key'],
    ),
  },
  {
    why: 'several unknown keys in one object are listed in code-point order, never in the order sent',
    // JavaScript keeps integer-like keys first ('9', '10'); UTF-16 order would put the house (U+1F3E0)
    // before the fullwidth A (U+FF21). Code points: '10' < '9' < 'Beta' < 'alpha' < 'zeta' < U+FF21 < U+1F3E0.
    input: usualWith({ zeta: 1, '\u{1F3E0}': 2, alpha: 3, '\uFF21': 4, Beta: 5, '10': 6, '9': 7 }),
    expected: refused(
      ['10', 'unknown_key'],
      ['9', 'unknown_key'],
      ['Beta', 'unknown_key'],
      ['alpha', 'unknown_key'],
      ['zeta', 'unknown_key'],
      ['\uFF21', 'unknown_key'],
      ['\u{1F3E0}', 'unknown_key'],
    ),
  },
  {
    why: 'a picture without a payday',
    input: { version: 1, institutions: [], salary: null, monthly: [] },
    expected: refused(['payday', 'missing']),
  },
  {
    why: 'a picture without a salary key: no salary is null, never absent',
    input: { version: 1, institutions: [], payday: 1, monthly: [] },
    expected: refused(['salary', 'missing']),
  },
  {
    why: 'version 2 is refused',
    input: usualWith({ version: 2 }),
    expected: refused(['version', 'unsupported_version']),
  },
  {
    why: 'every problem at once, in the order of the shape',
    input: {
      version: 2,
      institutions: ['boc', 'visa', 'boc'],
      payday: 32,
      salary: { minor: 0, currency: 'USD' },
      monthly: [
        { kind: 'rent', label: '', amount: lkr(-1) },
        { kind: 'food', label: 'Food', amount: lkr(1) },
      ],
    },
    expected: refused(
      ['version', 'unsupported_version'],
      ['institutions.1', 'not_bank_or_wallet'],
      ['institutions.2', 'repeated'],
      ['payday', 'out_of_range'],
      ['salary.minor', 'not_positive'],
      ['salary.currency', 'not_lkr'],
      ['monthly.0.label', 'empty'],
      ['monthly.0.amount.minor', 'not_positive'],
      ['monthly.1.kind', 'unknown_kind'],
    ),
  },
  // Refused: institutions.
  {
    why: 'twenty-one institutions are refused whole, never cut to twenty',
    input: usualWith({ institutions: TWENTY_ONE_BANKS }),
    expected: refused(['institutions', 'too_many']),
  },
  {
    why: 'an institution named twice',
    input: usualWith({ institutions: ['boc', 'frimi', 'boc'] }),
    expected: refused(['institutions.2', 'repeated']),
  },
  {
    why: 'a card network is in the catalog but is not a bank or a wallet',
    input: usualWith({ institutions: ['visa'] }),
    expected: refused(['institutions.0', 'not_bank_or_wallet']),
  },
  {
    why: 'a code the catalog does not have',
    input: usualWith({ institutions: ['samplebank'] }),
    expected: refused(['institutions.0', 'not_bank_or_wallet']),
  },
  {
    why: 'a code in the wrong letter case',
    input: usualWith({ institutions: ['BOC'] }),
    expected: refused(['institutions.0', 'not_bank_or_wallet']),
  },
  {
    why: 'a code that is not text',
    input: usualWith({ institutions: [7] }),
    expected: refused(['institutions.0', 'wrong_type']),
  },
  // Refused: payday.
  { why: 'payday 0', input: usualWith({ payday: 0 }), expected: refused(['payday', 'out_of_range']) },
  { why: 'payday 32', input: usualWith({ payday: 32 }), expected: refused(['payday', 'out_of_range']) },
  {
    why: 'a payday written as text',
    input: usualWith({ payday: '25' }),
    expected: refused(['payday', 'wrong_type']),
  },
  // JSON's true is no number, though Swift's JSONSerialization reads it as 1 (`true as? Int`).
  {
    why: 'version true is not version 1',
    input: usualWith({ version: true }),
    expected: refused(['version', 'unsupported_version']),
  },
  {
    why: 'a payday of true is not a number',
    input: usualWith({ payday: true }),
    expected: refused(['payday', 'wrong_type']),
  },
  {
    why: 'minor units of true are not a number',
    input: usualWith({ salary: { minor: true, currency: 'LKR' } }),
    expected: refused(['salary.minor', 'wrong_type']),
  },
  {
    why: 'a percent of true is not a number',
    input: savingsItem({ kind: 'savings', label: 'Savings', percentBp: true }),
    expected: refused(['monthly.2.percentBp', 'wrong_type']),
  },
  {
    why: 'a payday with a fraction',
    input: usualWith({ payday: 25.5 }),
    expected: refused(['payday', 'wrong_type']),
  },
  // Refused: amounts.
  {
    why: 'a salary in another currency',
    input: usualWith({ salary: { minor: 15_000_000, currency: 'USD' } }),
    expected: refused(['salary.currency', 'not_lkr']),
  },
  {
    why: 'a salary of nothing',
    input: usualWith({ salary: lkr(0) }),
    expected: refused(['salary.minor', 'not_positive']),
  },
  {
    why: 'one cent over the largest amount',
    input: usualWith({ salary: lkr(LARGEST + 1) }),
    expected: refused(['salary.minor', 'too_large']),
  },
  {
    why: 'minor units with a fraction',
    input: usualWith({ salary: lkr(1.5) }),
    expected: refused(['salary.minor', 'wrong_type']),
  },
  {
    why: 'an amount written as a bare number',
    input: firstItem({ kind: 'rent', label: 'Rent', amount: 4_500_000 }),
    expected: refused(['monthly.0.amount', 'wrong_type']),
  },
  // Refused: monthly items.
  {
    why: 'twenty-one monthly items are refused whole, never cut to twenty',
    input: usualWith({
      monthly: Array.from({ length: 21 }, (_, i) => ({
        kind: 'bills',
        label: `Bill ${i + 1}`,
        amount: lkr(100),
      })),
    }),
    expected: refused(['monthly', 'too_many']),
  },
  {
    why: 'an item that is not an object',
    input: firstItem('Rent'),
    expected: refused(['monthly.0', 'wrong_type']),
  },
  {
    why: 'a kind that does not exist',
    input: firstItem({ kind: 'food', label: 'Food', amount: lkr(100) }),
    expected: refused(['monthly.0.kind', 'unknown_kind']),
  },
  {
    why: 'an item without a label',
    input: firstItem({ kind: 'rent', amount: lkr(4_500_000) }),
    expected: refused(['monthly.0.label', 'missing']),
  },
  {
    why: 'a percent on a payment: only savings may be a percent',
    input: firstItem({ kind: 'rent', label: 'Rent', percentBp: 1000 }),
    expected: refused(['monthly.0.percentBp', 'unknown_key'], ['monthly.0.amount', 'missing']),
  },
  {
    why: 'savings with both an amount and a percent',
    input: savingsItem({ kind: 'savings', label: 'Savings', amount: lkr(100), percentBp: 1000 }),
    expected: refused(['monthly.2', 'amount_or_percent']),
  },
  {
    why: 'savings with neither an amount nor a percent',
    input: savingsItem({ kind: 'savings', label: 'Savings' }),
    expected: refused(['monthly.2', 'amount_or_percent']),
  },
  {
    why: 'a percent of 0',
    input: savingsItem({ kind: 'savings', label: 'Savings', percentBp: 0 }),
    expected: refused(['monthly.2.percentBp', 'out_of_range']),
  },
  {
    why: 'a percent over 100 %',
    input: savingsItem({ kind: 'savings', label: 'Savings', percentBp: 10_001 }),
    expected: refused(['monthly.2.percentBp', 'out_of_range']),
  },
  {
    why: 'two savings items',
    input: usualWith({
      monthly: [...usual().monthly, { kind: 'savings', label: 'More savings', amount: lkr(100) }],
    }),
    expected: refused(['monthly.3', 'second_savings']),
  },
  {
    why: 'a fixed savings amount above the salary',
    input: savingsItem({ kind: 'savings', label: 'Savings', amount: lkr(15_000_001) }),
    expected: refused(['monthly.2.amount', 'savings_above_salary']),
  },
  {
    why: 'a salary with an unknown key is reported once, as that key, never as the savings’ problem too',
    input: usualWith({
      salary: { minor: 100, currency: 'LKR', note: 'take-home' },
      monthly: [{ kind: 'savings', label: 'Savings', amount: lkr(200) }],
    }),
    expected: refused(['salary.note', 'unknown_key']),
  },
  {
    why: 'a savings amount with an unknown key is reported once, never as above the salary too',
    input: savingsItem({
      kind: 'savings',
      label: 'Savings',
      amount: { minor: 20_000_000, currency: 'LKR', note: 'x' },
    }),
    expected: refused(['monthly.2.amount.note', 'unknown_key']),
  },
  {
    why: 'a savings item with an unknown key is reported once, never as above the salary too',
    input: savingsItem({ kind: 'savings', label: 'Savings', amount: lkr(20_000_000), dueDay: 1 }),
    expected: refused(['monthly.2.dueDay', 'unknown_key']),
  },
  // Refused: labels.
  {
    why: 'a label of nothing but spaces',
    input: rentLabelled('   '),
    expected: refused(['monthly.0.label', 'empty']),
  },
  {
    why: 'a label of 41 letters',
    input: rentLabelled('R'.repeat(41)),
    expected: refused(['monthly.0.label', 'too_long']),
  },
  {
    why: 'a label of 41 emoji',
    input: rentLabelled('\u{1F3E0}'.repeat(41)),
    expected: refused(['monthly.0.label', 'too_long']),
  },
  {
    why: '20 accented letters and one more letter: 21 symbols on screen, 41 code points',
    input: rentLabelled(`${`e${ACUTE}`.repeat(20)}e`),
    expected: refused(['monthly.0.label', 'too_long']),
  },
  {
    why: '8 family emoji and a letter: 9 symbols on screen, 41 code points',
    input: rentLabelled(`${FAMILY.repeat(8)}a`),
    expected: refused(['monthly.0.label', 'too_long']),
  },
  {
    why: 'a tab inside a label',
    input: rentLabelled('Flat\trent'),
    expected: refused(['monthly.0.label', 'bad_character']),
  },
  // A separator at either end is white space and is dropped; inside it breaks the line. Every other
  // breaker is no white space, so it is refused at the start too.
  ...LABEL_BREAKERS.map(([name, char]) => ({
    why: `${name} (${codeOf(char)}) inside a label`,
    input: rentLabelled(`Flat${char}rent`),
    expected: refused(['monthly.0.label', 'bad_character']),
  })),
  ...LABEL_BREAKERS.slice(2).map(([name, char]) => ({
    why: `${name} (${codeOf(char)}) at the start of a label`,
    input: rentLabelled(`${char}Rent`),
    expected: refused(['monthly.0.label', 'bad_character']),
  })),
  // Neither is White_Space, so neither is trimmed, though Swift's CharacterSet.whitespacesAndNewlines
  // would drop the first: the port trims by isWhitespace (D-195), and both are refused.
  {
    why: 'a zero-width space at the end of a label',
    input: rentLabelled('Rent\u200B'),
    expected: refused(['monthly.0.label', 'bad_character']),
  },
  {
    why: 'a byte order mark at the end of a label',
    input: rentLabelled('Rent\uFEFF'),
    expected: refused(['monthly.0.label', 'bad_character']),
  },
  {
    why: 'a label of nothing but a zero-width space is refused',
    input: rentLabelled('\u200B'),
    expected: refused(['monthly.0.label', 'bad_character']),
  },
  {
    why: 'a delete (U+007F) at the end of a label',
    input: rentLabelled('Rent\u007F'),
    expected: refused(['monthly.0.label', 'bad_character']),
  },
  {
    why: 'a next line (U+0085, a C1 control) inside a label',
    input: rentLabelled('Flat\u0085rent'),
    expected: refused(['monthly.0.label', 'bad_character']),
  },
  {
    why: 'a NUL inside a label, which Postgres cannot store',
    input: rentLabelled('Rent\u0000'),
    expected: refused(['monthly.0.label', 'bad_character']),
  },
];
