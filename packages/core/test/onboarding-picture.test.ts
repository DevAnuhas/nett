/**
 * `parsePicture` (docs/onboarding.md §2): the one check of what a person typed before sign-up, run by
 * both apps and the server. A picture is refused whole with every problem listed, never trimmed.
 */
import { describe, expect, it } from 'vitest';
import { INSTITUTIONS } from '../src/institutions.ts';
import {
  MAX_INSTITUTIONS,
  MAX_LABEL_LENGTH,
  MAX_MONTHLY_ITEMS,
  MAX_PICTURE_AMOUNT,
  MONTHLY_KINDS,
  ONBOARDING_PICTURE_VERSION,
  parsePicture,
  PICTURE_PROBLEMS,
} from '../src/onboarding.ts';
import type { CatalogRow, PictureProblem } from '../src/onboarding.ts';

type Json = Record<string, unknown>;

const lkr = (minor: unknown): Json => ({ minor, currency: 'LKR' });

/** A valid picture as a device sends it: plain JSON data, built fresh for every test. */
function validInput(): Json {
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

function changed(change: (picture: Json) => unknown): Json {
  const picture = validInput();
  change(picture);
  return picture;
}

/** A copy of `fields` without `key`. */
function without(fields: Json, key: string): Json {
  return Object.fromEntries(Object.entries(fields).filter(([k]) => k !== key));
}

function monthlyOf(picture: Json): unknown[] {
  const { monthly } = picture;
  if (!Array.isArray(monthly)) throw new TypeError('the test picture has no monthly list');
  return monthly;
}

function problemsOf(input: unknown, catalog: readonly CatalogRow[] = INSTITUTIONS): PictureProblem[] {
  const result = parsePicture(input, catalog);
  if (result.ok) throw new Error(`expected problems, got a picture: ${JSON.stringify(result.picture)}`);
  return result.problems;
}

function pictureOf(input: unknown): unknown {
  const result = parsePicture(input, INSTITUTIONS);
  if (!result.ok) throw new Error(`expected a picture, got: ${JSON.stringify(result.problems)}`);
  return result.picture;
}

/** The catalog's banks and wallets, in catalog order. */
function bankAndWalletCodes(): string[] {
  return INSTITUTIONS.filter((i) => i.kind === 'bank' || i.kind === 'wallet').map((i) => i.code);
}

describe('parsePicture: the limits it reads from', () => {
  it('pins the numbers onboarding.md §2 names', () => {
    expect({
      ONBOARDING_PICTURE_VERSION,
      MAX_INSTITUTIONS,
      MAX_MONTHLY_ITEMS,
      MAX_LABEL_LENGTH,
      MAX_PICTURE_AMOUNT,
      MONTHLY_KINDS,
    }).toStrictEqual({
      ONBOARDING_PICTURE_VERSION: 1,
      MAX_INSTITUTIONS: 20,
      MAX_MONTHLY_ITEMS: 20,
      MAX_LABEL_LENGTH: 40,
      MAX_PICTURE_AMOUNT: { minor: 10_000_000_000, currency: 'LKR' },
      MONTHLY_KINDS: ['rent', 'bills', 'loan', 'other', 'savings'],
    });
  });

  it('names every problem it can report once', () => {
    expect(new Set(PICTURE_PROBLEMS).size).toBe(PICTURE_PROBLEMS.length);
  });

  it('has enough banks and wallets in the catalog to fill the list', () => {
    expect(bankAndWalletCodes().length).toBeGreaterThanOrEqual(MAX_INSTITUTIONS);
  });
});

describe('parsePicture: a valid picture', () => {
  it('returns the picture it was given', () => {
    expect(pictureOf(validInput())).toStrictEqual(validInput());
  });

  it('accepts the smallest picture: no banks, no salary, nothing paid monthly', () => {
    const smallest = { version: 1, institutions: [], payday: 1, salary: null, monthly: [] };
    expect(pictureOf(smallest)).toStrictEqual(smallest);
  });

  it('accepts every limit exactly', () => {
    const atLimits = {
      version: 1,
      institutions: bankAndWalletCodes().slice(0, MAX_INSTITUTIONS),
      payday: 31,
      salary: lkr(10_000_000_000),
      monthly: [
        { kind: 'savings', label: 'S'.repeat(MAX_LABEL_LENGTH), amount: lkr(10_000_000_000) },
        ...Array.from({ length: MAX_MONTHLY_ITEMS - 1 }, (_, i) => ({
          kind: MONTHLY_KINDS[i % 4],
          label: `Item ${i + 1}`,
          amount: lkr(10_000_000_000),
        })),
      ],
    };
    expect(pictureOf(atLimits)).toStrictEqual(atLimits);
  });

  it('accepts every kind of monthly item, and kinds more than once', () => {
    const everyKind = changed((p) => {
      p.monthly = [
        { kind: 'rent', label: 'Rent', amount: lkr(1) },
        { kind: 'bills', label: 'Water', amount: lkr(2) },
        { kind: 'bills', label: 'Electricity', amount: lkr(3) },
        { kind: 'loan', label: 'Car loan', amount: lkr(4) },
        { kind: 'other', label: 'Gym', amount: lkr(5) },
        { kind: 'savings', label: 'Savings', amount: lkr(6) },
      ];
    });
    expect(pictureOf(everyKind)).toStrictEqual(everyKind);
  });

  it('accepts payday 1 and 31, and percents of 1 and 10000 basis points', () => {
    for (const payday of [1, 31]) {
      expect(pictureOf(changed((p) => (p.payday = payday)))).toHaveProperty('payday', payday);
    }
    for (const percentBp of [1, 10_000]) {
      const picture = changed((p) => (monthlyOf(p)[2] = { kind: 'savings', label: 'Savings', percentBp }));
      expect(pictureOf(picture)).toStrictEqual(picture);
    }
  });

  it('accepts a fixed savings amount equal to the salary', () => {
    const picture = changed(
      (p) => (monthlyOf(p)[2] = { kind: 'savings', label: 'All', amount: lkr(15_000_000) }),
    );
    expect(pictureOf(picture)).toStrictEqual(picture);
  });

  it('accepts a savings amount when there is no salary to compare it with', () => {
    const picture = changed((p) => {
      p.salary = null;
      monthlyOf(p)[2] = { kind: 'savings', label: 'Savings', amount: lkr(10_000_000_000) };
    });
    expect(pictureOf(picture)).toStrictEqual(picture);
  });

  it('returns a copy: changing the input afterwards changes nothing', () => {
    const institutions = ['boc', 'frimi'];
    const salary = lkr(15_000_000);
    const input = { ...validInput(), institutions, salary };
    const picture = pictureOf(input);
    institutions.push('hnb');
    salary.minor = 1;
    monthlyOf(input)[0] = { kind: 'other', label: 'Changed', amount: lkr(1) };
    expect(picture).toStrictEqual(validInput());
  });

  it('drops white space around a label, and keeps it inside', () => {
    const picture = changed(
      (p) => (monthlyOf(p)[0] = { kind: 'rent', label: ' \u00A0Flat  rent\n ', amount: lkr(1) }),
    );
    expect(pictureOf(picture)).toHaveProperty(['monthly', 0, 'label'], 'Flat  rent');
  });

  it('counts a label in characters (code points), not UTF-16 units', () => {
    const forty = '🏠'.repeat(MAX_LABEL_LENGTH);
    expect(forty).toHaveLength(80);
    const picture = changed((p) => (monthlyOf(p)[0] = { kind: 'rent', label: forty, amount: lkr(1) }));
    expect(pictureOf(picture)).toHaveProperty(['monthly', 0, 'label'], forty);
  });

  it('counts the label after the surrounding white space is dropped', () => {
    const label = `  ${'a'.repeat(MAX_LABEL_LENGTH)}  `;
    const picture = changed((p) => (monthlyOf(p)[0] = { kind: 'rent', label, amount: lkr(1) }));
    expect(pictureOf(picture)).toHaveProperty(['monthly', 0, 'label'], 'a'.repeat(MAX_LABEL_LENGTH));
  });

  it('keeps emoji joined by a zero-width joiner, which is not white space', () => {
    const label = '👩\u200D👩\u200D👧 Family';
    const picture = changed((p) => (monthlyOf(p)[0] = { kind: 'other', label, amount: lkr(1) }));
    expect(pictureOf(picture)).toHaveProperty(['monthly', 0, 'label'], label);
  });

  it('reads the institutions from the catalog it is given', () => {
    const catalog: CatalogRow[] = [{ code: 'samplebank', kind: 'bank' }];
    const picture = changed((p) => (p.institutions = ['samplebank']));
    const result = parsePicture(picture, catalog);
    expect(result).toStrictEqual({ ok: true, picture });
    expect(problemsOf(validInput(), catalog)).toStrictEqual([
      { path: 'institutions.0', code: 'not_bank_or_wallet' },
      { path: 'institutions.1', code: 'not_bank_or_wallet' },
    ]);
  });
});

describe('parsePicture: the picture as a whole', () => {
  it.each([
    ['null', null],
    ['undefined', undefined],
    ['a list', []],
    ['text', 'picture'],
    ['a number', 1],
    ['true', true],
    ['a date', new Date(0)],
    ['an object with another prototype', Object.create({ version: 1 }) as unknown],
  ])('refuses %s as the picture', (_, input) => {
    expect(problemsOf(input)).toStrictEqual([{ path: '', code: 'wrong_type' }]);
  });

  it('refuses a key the shape does not have, before the shape’s own problems', () => {
    const input = changed((p) => {
      p.extra = true;
      p.payday = 0;
    });
    expect(problemsOf(input)).toStrictEqual([
      { path: 'extra', code: 'unknown_key' },
      { path: 'payday', code: 'out_of_range' },
    ]);
  });

  it('refuses a __proto__ key that JSON made an own key', () => {
    const input: unknown = JSON.parse(
      `{"__proto__": {"admin": true}, ${JSON.stringify(validInput()).slice(1)}`,
    );
    expect(problemsOf(input)).toStrictEqual([{ path: '__proto__', code: 'unknown_key' }]);
  });

  it.each(['version', 'institutions', 'payday', 'salary', 'monthly'])(
    'refuses a picture without %s',
    (key) => {
      expect(problemsOf(without(validInput(), key))).toStrictEqual([{ path: key, code: 'missing' }]);
    },
  );

  it.each([2, 0, '1', null, 1.0000001])('refuses version %j', (version) => {
    expect(problemsOf(changed((p) => (p.version = version)))).toStrictEqual([
      { path: 'version', code: 'unsupported_version' },
    ]);
  });

  it('lists every problem at once, in the order of the shape', () => {
    const input = changed((p) => {
      p.version = 2;
      p.institutions = ['boc', 'visa', 'boc'];
      p.payday = 32;
      p.salary = { minor: 0, currency: 'USD' };
      p.monthly = [
        { kind: 'rent', label: '', amount: lkr(-1) },
        { kind: 'food', label: 'Food', amount: lkr(1) },
      ];
    });
    expect(problemsOf(input)).toStrictEqual([
      { path: 'version', code: 'unsupported_version' },
      { path: 'institutions.1', code: 'not_bank_or_wallet' },
      { path: 'institutions.2', code: 'repeated' },
      { path: 'payday', code: 'out_of_range' },
      { path: 'salary.minor', code: 'not_positive' },
      { path: 'salary.currency', code: 'not_lkr' },
      { path: 'monthly.0.label', code: 'empty' },
      { path: 'monthly.0.amount.minor', code: 'not_positive' },
      { path: 'monthly.1.kind', code: 'unknown_kind' },
    ]);
  });
});

describe('parsePicture: institutions', () => {
  it.each([
    ['text', 'boc'],
    ['an object', {}],
    ['null', null],
  ])('refuses %s as the list', (_, institutions) => {
    expect(problemsOf(changed((p) => (p.institutions = institutions)))).toStrictEqual([
      { path: 'institutions', code: 'wrong_type' },
    ]);
  });

  it('refuses more than 20, whole: never the first 20', () => {
    const institutions = bankAndWalletCodes().slice(0, MAX_INSTITUTIONS + 1);
    expect(institutions).toHaveLength(21);
    expect(problemsOf(changed((p) => (p.institutions = institutions)))).toStrictEqual([
      { path: 'institutions', code: 'too_many' },
    ]);
  });

  it('refuses a code that is not text', () => {
    expect(problemsOf(changed((p) => (p.institutions = ['boc', 7])))).toStrictEqual([
      { path: 'institutions.1', code: 'wrong_type' },
    ]);
  });

  it.each([
    ['a code the catalog lacks', 'samplebank'],
    ['a card network', 'visa'],
    ['a code in the wrong case', 'BOC'],
    ['a code with spaces', ' boc'],
    ['nothing', ''],
  ])('refuses %s', (_, code) => {
    expect(problemsOf(changed((p) => (p.institutions = [code])))).toStrictEqual([
      { path: 'institutions.0', code: 'not_bank_or_wallet' },
    ]);
  });

  it('accepts every bank and wallet in the catalog', () => {
    for (const code of bankAndWalletCodes()) {
      expect(
        parsePicture(
          changed((p) => (p.institutions = [code])),
          INSTITUTIONS,
        ).ok,
      ).toBe(true);
    }
  });

  it('refuses every repeat after the first', () => {
    expect(problemsOf(changed((p) => (p.institutions = ['frimi', 'boc', 'frimi', 'frimi'])))).toStrictEqual([
      { path: 'institutions.2', code: 'repeated' },
      { path: 'institutions.3', code: 'repeated' },
    ]);
  });
});

describe('parsePicture: payday', () => {
  it.each([0, 32, -1, -0, 100])('refuses day %j', (payday) => {
    expect(problemsOf(changed((p) => (p.payday = payday)))).toStrictEqual([
      { path: 'payday', code: 'out_of_range' },
    ]);
  });

  it.each([1.5, '25', null, Number.NaN, Number.POSITIVE_INFINITY, [25]])('refuses %j as a day', (payday) => {
    expect(problemsOf(changed((p) => (p.payday = payday)))).toStrictEqual([
      { path: 'payday', code: 'wrong_type' },
    ]);
  });
});

/** Every amount in the picture follows one rule: the salary's and each monthly item's. */
describe.each([
  ['salary', (p: Json, amount: unknown) => (p.salary = amount), 'salary'],
  [
    'a monthly amount',
    (p: Json, amount: unknown) => (monthlyOf(p)[0] = { kind: 'rent', label: 'Rent', amount }),
    'monthly.0.amount',
  ],
])('parsePicture: %s', (_, put, at) => {
  const problems = (amount: unknown) => problemsOf(changed((p) => put(p, amount)));

  it('accepts the largest amount, Rs 100,000,000.00', () => {
    expect(
      parsePicture(
        changed((p) => put(p, lkr(10_000_000_000))),
        INSTITUTIONS,
      ).ok,
    ).toBe(true);
  });

  it('accepts the smallest amount, one cent', () => {
    expect(
      parsePicture(
        changed((p) => put(p, lkr(1))),
        INSTITUTIONS,
      ).ok,
    ).toBe(true);
  });

  it.each([10_000_000_001, 1e20, Number.MAX_SAFE_INTEGER])('refuses %j as too large', (minor) => {
    expect(problems(lkr(minor))).toStrictEqual([{ path: `${at}.minor`, code: 'too_large' }]);
  });

  it.each([0, -0, -1, -10_000_000_000, -1e20])('refuses %j as not positive', (minor) => {
    expect(problems(lkr(minor))).toStrictEqual([{ path: `${at}.minor`, code: 'not_positive' }]);
  });

  it.each([1.5, '100', null, Number.NaN, Number.POSITIVE_INFINITY])('refuses %j as minor units', (minor) => {
    expect(problems(lkr(minor))).toStrictEqual([{ path: `${at}.minor`, code: 'wrong_type' }]);
  });

  it.each(['USD', 'lkr', '', null, 144])('refuses currency %j', (currency) => {
    expect(problems({ minor: 100, currency })).toStrictEqual([{ path: `${at}.currency`, code: 'not_lkr' }]);
  });

  it('refuses an amount without minor units or a currency', () => {
    expect(problems({ currency: 'LKR' })).toStrictEqual([{ path: `${at}.minor`, code: 'missing' }]);
    expect(problems({ minor: 100 })).toStrictEqual([{ path: `${at}.currency`, code: 'missing' }]);
  });

  it('refuses a key an amount does not have', () => {
    expect(problems({ minor: 100, currency: 'LKR', major: 1 })).toStrictEqual([
      { path: `${at}.major`, code: 'unknown_key' },
    ]);
  });

  it.each([
    ['a number', 100],
    ['text', '1,000.00'],
    ['a list', [100, 'LKR']],
  ])('refuses %s as an amount', (_shape, amount) => {
    expect(problems(amount)).toStrictEqual([{ path: at, code: 'wrong_type' }]);
  });
});

describe('parsePicture: monthly items', () => {
  it.each([
    ['text', 'rent'],
    ['an object', {}],
    ['null', null],
  ])('refuses %s as the list', (_, monthly) => {
    expect(problemsOf(changed((p) => (p.monthly = monthly)))).toStrictEqual([
      { path: 'monthly', code: 'wrong_type' },
    ]);
  });

  it('refuses more than 20, whole: never the first 20', () => {
    const monthly = Array.from({ length: MAX_MONTHLY_ITEMS + 1 }, () => ({
      kind: 'bills',
      label: 'Bill',
      amount: lkr(100),
    }));
    expect(problemsOf(changed((p) => (p.monthly = monthly)))).toStrictEqual([
      { path: 'monthly', code: 'too_many' },
    ]);
  });

  it('refuses no amount at all on a payment: only a salary may be null', () => {
    expect(
      problemsOf(changed((p) => (monthlyOf(p)[0] = { kind: 'rent', label: 'Rent', amount: null }))),
    ).toStrictEqual([{ path: 'monthly.0.amount', code: 'wrong_type' }]);
  });

  it.each([
    ['null', null],
    ['text', 'Rent'],
    ['a list', []],
  ])('refuses %s as an item', (_, item) => {
    expect(problemsOf(changed((p) => (monthlyOf(p)[1] = item)))).toStrictEqual([
      { path: 'monthly.1', code: 'wrong_type' },
    ]);
  });

  it.each(['kind', 'label', 'amount'])('refuses an item without its %s', (key) => {
    const item = without({ kind: 'rent', label: 'Rent', amount: lkr(1) }, key);
    expect(problemsOf(changed((p) => (monthlyOf(p)[0] = item)))).toStrictEqual([
      { path: `monthly.0.${key}`, code: 'missing' },
    ]);
  });

  it.each(['food', 'Rent', '', 3, null])('refuses kind %j', (kind) => {
    expect(
      problemsOf(changed((p) => (monthlyOf(p)[0] = { kind, label: 'Rent', amount: lkr(1) }))),
    ).toStrictEqual([{ path: 'monthly.0.kind', code: 'unknown_kind' }]);
  });

  it('still checks the label and amount of an item of unknown kind', () => {
    const input = changed((p) => (monthlyOf(p)[0] = { kind: 'food', label: '', amount: lkr(0), note: 'x' }));
    expect(problemsOf(input)).toStrictEqual([
      { path: 'monthly.0.note', code: 'unknown_key' },
      { path: 'monthly.0.kind', code: 'unknown_kind' },
      { path: 'monthly.0.label', code: 'empty' },
      { path: 'monthly.0.amount.minor', code: 'not_positive' },
    ]);
  });

  it('refuses a percent on anything but savings', () => {
    for (const kind of ['rent', 'bills', 'loan', 'other']) {
      const input = changed((p) => (monthlyOf(p)[0] = { kind, label: 'Rent', percentBp: 1000 }));
      expect(problemsOf(input)).toStrictEqual([
        { path: 'monthly.0.percentBp', code: 'unknown_key' },
        { path: 'monthly.0.amount', code: 'missing' },
      ]);
    }
  });

  it.each([
    ['an amount and a percent', { amount: lkr(100), percentBp: 1000 }],
    ['neither an amount nor a percent', {}],
  ])('refuses savings with %s', (_, value) => {
    const input = changed((p) => (monthlyOf(p)[2] = { kind: 'savings', label: 'Savings', ...value }));
    expect(problemsOf(input)).toStrictEqual([{ path: 'monthly.2', code: 'amount_or_percent' }]);
  });

  it.each([0, 10_001, -1, 1_000_000])('refuses a percent of %j basis points', (percentBp) => {
    const input = changed((p) => (monthlyOf(p)[2] = { kind: 'savings', label: 'Savings', percentBp }));
    expect(problemsOf(input)).toStrictEqual([{ path: 'monthly.2.percentBp', code: 'out_of_range' }]);
  });

  it.each([12.5, '1000', null, Number.NaN])('refuses %j as basis points', (percentBp) => {
    const input = changed((p) => (monthlyOf(p)[2] = { kind: 'savings', label: 'Savings', percentBp }));
    expect(problemsOf(input)).toStrictEqual([{ path: 'monthly.2.percentBp', code: 'wrong_type' }]);
  });

  it('refuses every savings item after the first', () => {
    const input = changed((p) => {
      monthlyOf(p).push(
        { kind: 'savings', label: 'More savings', amount: lkr(100) },
        { kind: 'savings', label: 'Even more', percentBp: 100 },
      );
    });
    expect(problemsOf(input)).toStrictEqual([
      { path: 'monthly.3', code: 'second_savings' },
      { path: 'monthly.4', code: 'second_savings' },
    ]);
  });

  it('refuses a fixed savings amount above the salary', () => {
    const input = changed(
      (p) => (monthlyOf(p)[2] = { kind: 'savings', label: 'Savings', amount: lkr(15_000_001) }),
    );
    expect(problemsOf(input)).toStrictEqual([{ path: 'monthly.2.amount', code: 'savings_above_salary' }]);
  });

  it('compares savings with the salary only when both are valid', () => {
    const badSalary = changed((p) => {
      p.salary = { minor: 100, currency: 'USD' };
      monthlyOf(p)[2] = { kind: 'savings', label: 'Savings', amount: lkr(200) };
    });
    expect(problemsOf(badSalary)).toStrictEqual([{ path: 'salary.currency', code: 'not_lkr' }]);
    const badSavings = changed(
      (p) => (monthlyOf(p)[2] = { kind: 'savings', label: 'Savings', amount: lkr(1e20) }),
    );
    expect(problemsOf(badSavings)).toStrictEqual([{ path: 'monthly.2.amount.minor', code: 'too_large' }]);
  });

  it('reports a salary with an unknown key once, as that key, never as the savings’ problem too', () => {
    const input = changed((p) => {
      p.salary = { minor: 100, currency: 'LKR', note: 'take-home' };
      monthlyOf(p)[2] = { kind: 'savings', label: 'Savings', amount: lkr(200) };
    });
    expect(problemsOf(input)).toStrictEqual([{ path: 'salary.note', code: 'unknown_key' }]);
  });

  it('reports a savings amount with an unknown key once, as that key', () => {
    const input = changed(
      (p) =>
        (monthlyOf(p)[2] = {
          kind: 'savings',
          label: 'Savings',
          amount: { minor: 20_000_000, currency: 'LKR', note: 'x' },
        }),
    );
    expect(problemsOf(input)).toStrictEqual([{ path: 'monthly.2.amount.note', code: 'unknown_key' }]);
  });

  it('reports a savings item with an unknown key once, as that key', () => {
    const input = changed(
      (p) => (monthlyOf(p)[2] = { kind: 'savings', label: 'Savings', amount: lkr(20_000_000), note: 'x' }),
    );
    expect(problemsOf(input)).toStrictEqual([{ path: 'monthly.2.note', code: 'unknown_key' }]);
  });

  it('allows payments that add up to more than the salary: the estimate shows 0', () => {
    const input = changed((p) => {
      monthlyOf(p)[0] = { kind: 'rent', label: 'Rent', amount: lkr(10_000_000_000) };
      monthlyOf(p)[1] = { kind: 'loan', label: 'Loan', amount: lkr(10_000_000_000) };
    });
    expect(parsePicture(input, INSTITUTIONS).ok).toBe(true);
  });
});

/** The problems with a picture whose first monthly item carries this label. */
function labelProblems(label: unknown): PictureProblem[] {
  return problemsOf(changed((p) => (monthlyOf(p)[0] = { kind: 'rent', label, amount: lkr(1) })));
}

describe('parsePicture: labels', () => {
  it.each([
    ['nothing', ''],
    ['only spaces', '   '],
    ['only a tab and a newline', '\t\n'],
    ['only no-break and ideographic spaces', '\u00A0\u3000\u2028'],
  ])('refuses %s as empty', (_, label) => {
    expect(labelProblems(label)).toStrictEqual([{ path: 'monthly.0.label', code: 'empty' }]);
  });

  it('refuses 41 characters', () => {
    expect(labelProblems('a'.repeat(MAX_LABEL_LENGTH + 1))).toStrictEqual([
      { path: 'monthly.0.label', code: 'too_long' },
    ]);
    expect(labelProblems('🏠'.repeat(MAX_LABEL_LENGTH + 1))).toStrictEqual([
      { path: 'monthly.0.label', code: 'too_long' },
    ]);
  });

  it.each([
    ['a tab inside', 'Rent\tflat'],
    ['a newline inside', 'Rent\nflat'],
    ['a NUL', 'Rent\u0000'],
    ['a C1 control', 'Rent\u0085flat'],
    ['DEL', 'Rent\u007F'],
    ['a line separator inside', 'Flat\u2028rent'],
    ['a paragraph separator inside', 'Flat\u2029rent'],
    ['a left-to-right embedding', '\u202ARent'],
    ['a right-to-left embedding', 'Rent\u202B'],
    ['a pop directional formatting', 'Re\u202Cnt'],
    ['a left-to-right override', '\u202DRent'],
    ['a right-to-left override, which shows text reversed', '\u202ERent'],
    ['a left-to-right isolate', '\u2066Rent'],
    ['a right-to-left isolate', 'Rent\u2067'],
    ['a first strong isolate', 'Re\u2068nt'],
    ['a pop directional isolate', 'Rent\u2069'],
    ['a lone high surrogate', 'Rent \uD83C'],
    ['a lone low surrogate', '\uDFE0 Rent'],
  ])('refuses %s', (_, label) => {
    expect(labelProblems(label)).toStrictEqual([{ path: 'monthly.0.label', code: 'bad_character' }]);
  });

  it('trims by UTF-16 unit safely: no White_Space character lies outside the Basic Multilingual Plane', () => {
    // U+10000 (65,536) to U+10FFFF (1,114,111): every code point that takes two UTF-16 units.
    const astral = Array.from({ length: 1_114_111 - 65_535 }, (_, i) => String.fromCodePoint(65_536 + i));
    expect(astral.filter((c) => /^\p{White_Space}$/u.test(c))).toStrictEqual([]);
  });

  it('reads a label padded with a long run of white space in linear time', () => {
    // A trim regex such as /\s+$/ backtracks quadratically on this and would not finish.
    const padded = ' '.repeat(200_000);
    expect(labelProblems(`${padded}Rent${padded}x`)).toStrictEqual([
      { path: 'monthly.0.label', code: 'too_long' },
    ]);
    const picture = changed(
      (p) => (monthlyOf(p)[0] = { kind: 'rent', label: `${padded}Rent${padded}`, amount: lkr(1) }),
    );
    expect(pictureOf(picture)).toHaveProperty(['monthly', 0, 'label'], 'Rent');
  });

  it.each([
    ['a number', 5],
    ['null', null],
    ['a list', ['Rent']],
  ])('refuses %s as a label', (_, label) => {
    expect(labelProblems(label)).toStrictEqual([{ path: 'monthly.0.label', code: 'wrong_type' }]);
  });
});
