import { describe, expect, it } from 'vitest';
import { MAX_BODY_DEPTH, lowerCaseIds } from '../../src/ids.ts';

const ID = '5f0c1a2b-3c4d-4e5f-8a9b-0c1d2e3f4a5b';
const UP = ID.toUpperCase();

describe('lowerCaseIds (review-20: an upper-case UUID from Swift finds the same row)', () => {
  it('lower-cases UUIDs under id keys, nested and in arrays', () => {
    expect(
      lowerCaseIds({
        categoryId: UP,
        id: UP,
        transactionIds: [UP, UP],
        answer: { custom: { type: 'split', categoryId: UP, shares: [{ personId: UP, weight: 1 }] } },
        caps: [{ categoryId: UP, limitMinor: 100 }],
      }),
    ).toStrictEqual({
      categoryId: ID,
      id: ID,
      transactionIds: [ID, ID],
      answer: { custom: { type: 'split', categoryId: ID, shares: [{ personId: ID, weight: 1 }] } },
      caps: [{ categoryId: ID, limitMinor: 100 }],
    });
  });

  it('never touches free text, other keys or values that are not UUIDs', () => {
    const body = {
      note: UP,
      description: `Paid ${UP}`,
      groupKey: 'm:debit:SAMPLE CAFE',
      accountId: 'not-a-uuid',
      amount: { minor: 1200, currency: 'LKR' },
      saveAsRule: true,
      paid: null,
    };
    expect(lowerCaseIds(body)).toStrictEqual(body);
  });
});

/** `depth` arrays nested inside each other. */
function nested(depth: number): unknown {
  return JSON.parse(`${'['.repeat(depth)}${']'.repeat(depth)}`);
}

describe('lowerCaseIds depth (review-21: a deep body is input, never a stack overflow)', () => {
  it('reads a body nested up to the limit and refuses one deeper as invalid input', () => {
    expect(lowerCaseIds({ list: nested(MAX_BODY_DEPTH - 1) })).toStrictEqual({
      list: nested(MAX_BODY_DEPTH - 1),
    });
    expect(() => lowerCaseIds({ list: nested(MAX_BODY_DEPTH) })).toThrow(
      expect.objectContaining({ code: 'invalid_input', message: 'The body is nested too deeply.' }),
    );
    expect(() => lowerCaseIds({ list: nested(30_000) })).toThrow(
      expect.objectContaining({ code: 'invalid_input' }),
    );
  });
});
