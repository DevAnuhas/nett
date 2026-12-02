import {
  anything,
  assert,
  constantFrom,
  dictionary,
  integer,
  letrec,
  oneof,
  property,
  record,
  string,
} from 'fast-check';
import { describe, expect, it } from 'vitest';
import { formatMoney } from '@nett/core/money.ts';
import { withFormattedMoney } from '../../src/format.ts';

const money = record({
  minor: integer({ min: -9_000_000_000_000, max: 9_000_000_000_000 }),
  currency: constantFrom('LKR', 'USD', 'EUR', 'JPY'),
});

/** JSON-like trees with Money values sprinkled in. */
const tree = letrec((tie) => ({
  node: oneof(
    { depthSize: 'small' },
    money,
    string(),
    integer(),
    constantFrom(null, true, false),
    tie('array'),
    tie('object'),
  ),
  array: tie('node').map((n) => [n, n]),
  object: dictionary(string({ minLength: 1, maxLength: 8 }), tie('node'), { maxKeys: 4 }),
})).node;

function moneyValues(value: unknown, out: Record<string, unknown>[] = []): Record<string, unknown>[] {
  if (Array.isArray(value)) {
    for (const item of value) moneyValues(item, out);
  } else if (typeof value === 'object' && value !== null) {
    const entries = Object.fromEntries(Object.entries(value));
    if (typeof entries.formatted === 'string' && typeof entries.minor === 'number') out.push(entries);
    for (const child of Object.values(entries)) moneyValues(child, out);
  }
  return out;
}

describe('withFormattedMoney', () => {
  it('formats a Money anywhere in the tree', () => {
    expect(
      withFormattedMoney({
        accounts: [{ name: 'ComBank', balances: [{ minor: 125_000, currency: 'LKR' }] }],
        overBy: { minor: -350, currency: 'USD' },
        nothing: null,
      }),
    ).toStrictEqual({
      accounts: [
        { name: 'ComBank', balances: [{ minor: 125_000, currency: 'LKR', formatted: 'Rs 1,250.00' }] },
      ],
      overBy: { minor: -350, currency: 'USD', formatted: '−$3.50' },
      nothing: null,
    });
  });

  it('leaves look-alikes alone', () => {
    const lookAlikes = [
      { minor: 1.5, currency: 'LKR' },
      { minor: 100, currency: 'lkr' },
      { minor: 100, currency: 'LKR', extra: 1 },
      { minor: '100', currency: 'LKR' },
    ];
    expect(withFormattedMoney(lookAlikes)).toStrictEqual(lookAlikes);
  });

  it('turns dates into ISO strings and drops undefined', () => {
    expect(withFormattedMoney({ at: new Date('2026-11-17T09:00:00Z'), gone: undefined })).toStrictEqual({
      at: '2026-11-17T09:00:00.000Z',
    });
  });

  it('is idempotent and survives a JSON round trip', () => {
    assert(
      property(tree, (value) => {
        const once = withFormattedMoney(value);
        expect(withFormattedMoney(once)).toStrictEqual(once);
        const text = JSON.stringify(once);
        expect(JSON.parse(text)).toStrictEqual(once);
      }),
    );
  });

  it('formats every Money exactly as formatMoney does', () => {
    assert(
      property(tree, (value) => {
        for (const m of moneyValues(withFormattedMoney(value))) {
          expect(m.formatted).toBe(formatMoney({ minor: Number(m.minor), currency: String(m.currency) }));
        }
      }),
    );
  });

  it('never throws on arbitrary input', () => {
    assert(
      property(anything(), (value) => {
        expect(() => withFormattedMoney(value)).not.toThrow();
      }),
    );
  });
});
