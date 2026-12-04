/** The contract fixtures' own machinery: placeholders, normalising and the shape comparison. */
import { describe, expect, it } from 'vitest';
import { FIXED_INSTANT, normalize, resolve, shapeDiff, shapeOf } from '../db/contract-kit.ts';

const A = '5f0c1a2b-3c4d-4e5f-8a9b-0c1d2e3f4a5b';
const B = '0b9f2c1e-4d5a-4f6b-8c7d-9e0f1a2b3c4d';
const money = (minor: number) => ({ minor, currency: 'LKR', formatted: `Rs ${minor}` });

function diff(expected: unknown, actual: unknown): string[] {
  return shapeDiff(shapeOf(expected), shapeOf(actual));
}

describe('resolve', () => {
  it('fills placeholders in paths and nested body strings', () => {
    expect(
      resolve({ path: '/v1/accounts/<account:combank>', ids: ['<x>'] }, { 'account:combank': A, x: B }),
    ).toStrictEqual({
      path: `/v1/accounts/${A}`,
      ids: [B],
    });
  });

  it('refuses a placeholder with no value', () => {
    expect(() => resolve('/v1/rules/<rule:missing>/undo', {})).toThrow('<rule:missing>');
  });
});

describe('normalize', () => {
  it('names known ids, numbers the rest by first appearance, also inside strings', () => {
    expect(
      normalize({ id: A, other: B, again: B, key: `d:debit:${B}:x` }, { 'account:combank': A }),
    ).toStrictEqual({
      id: '<account:combank>',
      other: '<id:1>',
      again: '<id:1>',
      key: 'd:debit:<id:1>:x',
    });
  });

  it('names a known paging cursor where it is the whole string, so the next page can refer to it', () => {
    const cursor = 'eyJkIjoiMjAyNi0xMS0xNyJ9';
    expect(
      normalize(
        { nextCursor: cursor, other: 'eyJvdGhlciJ9', text: `before ${cursor}` },
        { 'cursor:transactions': cursor },
      ),
    ).toStrictEqual({
      nextCursor: '<cursor:transactions>',
      other: 'eyJvdGhlciJ9',
      text: `before ${cursor}`,
    });
  });

  it('names only cursors that way, never other non-id refs (an option id "a" stays "a")', () => {
    expect(
      normalize(
        { bestOptionId: 'a', key: 'm:debit:SAMPLE CAFE' },
        { 'option:single': 'a', 'group:cafe': 'm:debit:SAMPLE CAFE' },
      ),
    ).toStrictEqual({
      bestOptionId: 'a',
      key: 'm:debit:SAMPLE CAFE',
    });
  });

  it('replaces instants, secrets, the test email and signed URLs; keeps dates', () => {
    expect(
      normalize(
        {
          at: '2026-12-03T19:40:13.137Z',
          day: '2026-11-30',
          token: 'nett_dev_AbC123xyz',
          email: 'app-contract-1234abcd@nett.test',
          url: 'memory://u/receipts/x.jpg?expires=300',
        },
        {},
      ),
    ).toStrictEqual({
      at: FIXED_INSTANT,
      day: '2026-11-30',
      token: 'nett_dev_<token>',
      email: 'sample@nett.test',
      url: 'https://storage.example.test/<signed-url>',
    });
  });
});

describe('shapeDiff', () => {
  it('passes the same shape with different values', () => {
    expect(diff({ a: 1, b: 'x', c: [money(1)] }, { a: 2, b: 'y', c: [money(5), money(6)] })).toStrictEqual(
      [],
    );
  });

  it('reports a missing key, a new key and a changed type', () => {
    expect(diff({ a: 1, b: 'x' }, { a: '1', c: true })).toStrictEqual([
      'body.b: missing',
      'body.a: expected number, got string',
      'body.c: not in the fixture',
    ]);
  });

  it('keeps Money a Money', () => {
    expect(diff({ total: money(1) }, { total: { minor: 1, currency: 'LKR' } })).toStrictEqual([
      'body.total: expected money, got object',
    ]);
  });

  it('lets null match anything, either way', () => {
    expect(diff({ a: null, b: { c: 1 } }, { a: { c: 1 }, b: null })).toStrictEqual([]);
  });

  it('merges array elements, so order and optional keys do not matter, and an empty array matches', () => {
    const options = [{ id: 'a', hint: 'h' }, { id: 'b' }];
    expect(diff({ options }, { options: [{ id: 'b' }, { id: 'a', hint: 'h' }] })).toStrictEqual([]);
    expect(diff({ options }, { options: [] })).toStrictEqual([]);
    expect(diff({ options }, { options: [{ id: 'a', label: 'x' }] })).toStrictEqual([
      'body.options[].hint: missing',
      'body.options[].label: not in the fixture',
    ]);
  });
});
