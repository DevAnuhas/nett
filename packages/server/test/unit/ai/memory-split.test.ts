/**
 * A remembered split as an edit sends it (contracts-ai.ts RememberedSplitInput): the rule action's
 * split without its type, held to the same weights rule (non-negative integers, at least one above
 * zero, allocate's rule). Its ids are checked against the person's places at use (memory.ts).
 */
import { describe, expect, it } from 'vitest';
import { parseRememberedSplit, MAX_SPLIT_PEOPLE } from '../../../src/ai/memory-split.ts';
import { NettError } from '../../../src/errors.ts';

const CATEGORY = '22222222-2222-4222-8222-222222222222';
const AMA = '33333333-3333-4333-8333-333333333333';
const KAMAL = '44444444-4444-4444-8444-444444444444';

function split(over: Record<string, unknown> = {}): Record<string, unknown> {
  return { categoryId: CATEGORY, myWeight: 1, shares: [{ personId: AMA, weight: 1 }], ...over };
}

function refusal(input: unknown): string {
  try {
    parseRememberedSplit(input);
  } catch (error) {
    if (error instanceof NettError && error.code === 'invalid_input') return error.message;
    throw error;
  }
  throw new Error('expected invalid_input');
}

describe('parseRememberedSplit', () => {
  it('keeps a well-formed split, ids lower-cased, unknown keys dropped', () => {
    expect(
      parseRememberedSplit({
        type: 'split',
        categoryId: CATEGORY.toUpperCase(),
        myWeight: 1,
        shares: [
          { personId: AMA.toUpperCase(), weight: 1, name: 'ignored' },
          { personId: KAMAL, weight: 2 },
        ],
      }),
    ).toStrictEqual({
      categoryId: CATEGORY,
      myWeight: 1,
      shares: [
        { personId: AMA, weight: 1 },
        { personId: KAMAL, weight: 2 },
      ],
    });
  });

  it('allows a zero weight while another weight is above zero', () => {
    expect(parseRememberedSplit(split({ myWeight: 0 }))).toMatchObject({ myWeight: 0 });
    expect(parseRememberedSplit(split({ shares: [{ personId: AMA, weight: 0 }] })).shares).toStrictEqual([
      { personId: AMA, weight: 0 },
    ]);
  });

  it('refuses anything but an object', () => {
    for (const input of [null, undefined, 'split', 3, [split()]]) {
      expect(refusal(input)).toMatch(/split/iu);
    }
  });

  it('refuses a category id that is not an id', () => {
    expect(refusal(split({ categoryId: 'groceries' }))).toMatch(/category/iu);
    expect(refusal(split({ categoryId: undefined }))).toMatch(/category/iu);
  });

  it('refuses weights that are not whole numbers from 0 to 1,000', () => {
    for (const myWeight of [-1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, '1', null, 1001]) {
      expect(refusal(split({ myWeight }))).toMatch(/weight/iu);
    }
    for (const weight of [-1, 0.5, '2', 1001]) {
      expect(refusal(split({ shares: [{ personId: AMA, weight }] }))).toMatch(/weight/iu);
    }
  });

  it('refuses a split where every weight is zero', () => {
    expect(refusal(split({ myWeight: 0, shares: [{ personId: AMA, weight: 0 }] }))).toMatch(/above zero/iu);
  });

  it(`refuses no people, more than ${MAX_SPLIT_PEOPLE}, or one person twice`, () => {
    expect(refusal(split({ shares: [] }))).toMatch(/people/iu);
    expect(refusal(split({ shares: 'Ama' }))).toMatch(/people/iu);
    const many = Array.from({ length: MAX_SPLIT_PEOPLE + 1 }, () => ({
      personId: crypto.randomUUID(),
      weight: 1,
    }));
    expect(refusal(split({ shares: many }))).toMatch(/people/iu);
    expect(
      refusal(
        split({
          shares: [
            { personId: AMA, weight: 1 },
            { personId: AMA.toUpperCase(), weight: 1 },
          ],
        }),
      ),
    ).toMatch(/twice/iu);
  });

  it('refuses a share without a person id', () => {
    expect(refusal(split({ shares: [{ weight: 1 }] }))).toMatch(/person/iu);
    expect(refusal(split({ shares: [null] }))).toMatch(/person/iu);
    expect(refusal(split({ shares: [{ personId: 'Ama', weight: 1 }] }))).toMatch(/person/iu);
  });
});
