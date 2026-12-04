import { describe, expect, it } from 'vitest';
import { countText } from '../src/count-text.ts';

const TRANSACTION = { one: 'transaction', many: 'transactions' };
const QUESTION = { one: 'question', many: 'questions' };
const RULE = { one: 'rule', many: 'rules' };
const PERSON = { one: 'person', many: 'people' };

describe('countText', () => {
  it.each([
    [1, '1 transaction'],
    [2, '2 transactions'],
    [999, '999 transactions'],
    [1000, '1,000 transactions'],
    [1204, '1,204 transactions'],
    [1240, '1,240 transactions'],
    [1_234_567, '1,234,567 transactions'],
  ])('says %i as %j', (n, text) => {
    expect(countText([{ noun: TRANSACTION, n }])).toBe(text);
  });

  it('says nothing when nothing would go', () => {
    expect(countText([{ noun: TRANSACTION, n: 0 }])).toBeNull();
    expect(countText([])).toBeNull();
  });

  it('joins the things of a line in their order, with irregular plurals', () => {
    expect(
      countText([
        { noun: QUESTION, n: 4 },
        { noun: RULE, n: 3 },
        { noun: PERSON, n: 2 },
      ]),
    ).toBe('4 questions, 3 rules, 2 people');
    expect(countText([{ noun: PERSON, n: 1 }])).toBe('1 person');
  });

  it('leaves out what there is none of', () => {
    expect(
      countText([
        { noun: QUESTION, n: 0 },
        { noun: RULE, n: 3 },
      ]),
    ).toBe('3 rules');
    expect(
      countText([
        { noun: QUESTION, n: 0 },
        { noun: RULE, n: 0 },
      ]),
    ).toBeNull();
  });

  it.each([-1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, 2 ** 53])('refuses a count of %d', (n) => {
    expect(() => countText([{ noun: RULE, n }])).toThrow(RangeError);
  });
});
