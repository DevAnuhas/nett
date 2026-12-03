import { describe, expect, it } from 'vitest';
import type { QuestionOption } from '@nett/core/types.ts';
import type { AnswerGroupResult, QuestionGroup } from '@nett/server/contracts.ts';
import {
  groupAnswer,
  groupChoices,
  groupFacts,
  groupFeedback,
  monthSpan,
  progressText,
  queueIds,
  shownProgress,
} from './groups';

const TODAY = '2026-12-03';

function group(
  partial: Partial<QuestionGroup> = {},
): Pick<QuestionGroup, 'count' | 'total' | 'firstDate' | 'lastDate'> {
  return {
    count: 41,
    total: { minor: 1_845_025, currency: 'LKR' },
    firstDate: '2026-08-02',
    lastDate: '2026-11-28',
    ...partial,
  };
}

const ACTIONS = {
  categorize: { type: 'categorize', categoryId: 'c1' },
  person: { type: 'person', personId: 'p1' },
  void_transaction: { type: 'void_transaction', transactionId: 't1' },
  something_else: { type: 'something_else' },
} as const satisfies Record<string, QuestionOption['action']>;

function option(id: string, type: keyof typeof ACTIONS, rulable: boolean): QuestionOption {
  return { id, label: id, action: ACTIONS[type], rulable };
}

function answered(...keys: string[]): ReadonlySet<string> {
  return new Set(keys);
}

describe('groupFacts', () => {
  it('says how often, how much in whole rupees, and over which months', () => {
    expect(groupFacts(group(), TODAY)).toBe('41 times · Rs 18,450 · Aug–Nov');
  });

  it('rounds the total to whole units of its own currency', () => {
    expect(groupFacts(group({ count: 2, total: { minor: 1250, currency: 'USD' } }), TODAY)).toBe(
      '2 times · $13 · Aug–Nov',
    );
  });
});

describe('monthSpan', () => {
  it('names one month once, a range with a dash, and the year only when it is not this one', () => {
    expect(monthSpan('2026-11-02', '2026-11-28', TODAY)).toBe('Nov');
    expect(monthSpan('2026-08-02', '2026-11-28', TODAY)).toBe('Aug–Nov');
    expect(monthSpan('2025-08-02', '2025-11-28', TODAY)).toBe('Aug–Nov 2025');
    expect(monthSpan('2025-12-20', '2026-02-03', TODAY)).toBe('Dec 2025–Feb 2026');
    expect(monthSpan('2025-03-01', '2025-03-30', TODAY)).toBe('Mar 2025');
  });
});

describe('groupChoices', () => {
  it('offers only answers a rule can follow, best guess first, and keeps Something else apart', () => {
    const options = [
      option('a', 'categorize', true),
      option('void', 'void_transaction', false),
      option('b', 'person', true),
      option('other', 'something_else', false),
    ];
    expect(groupChoices(options, 'b')).toStrictEqual({
      choices: [options[2], options[0]],
      other: options[3],
    });
  });

  it('has no best guess to lead with when the best guess cannot become a rule', () => {
    const options = [option('a', 'categorize', true), option('void', 'void_transaction', false)];
    expect(groupChoices(options, 'void').choices.map((o) => o.id)).toStrictEqual(['a']);
  });
});

describe('groupAnswer', () => {
  it('sends the action the card showed, not its position: the group’s newest member may have changed', () => {
    // Option ids are positions ('a'..'d') in one member's list. A newer payment can become the
    // representative with another order, so an id would file the group under another answer.
    const options = [
      option('a', 'categorize', true),
      option('b', 'person', true),
      option('c', 'void_transaction', false),
      option('other', 'something_else', false),
    ];
    expect([
      groupAnswer(options, 'a'),
      groupAnswer(options, 'b'),
      groupAnswer(options, 'c'),
      groupAnswer(options, 'other'),
      groupAnswer(options, 'z'),
    ]).toStrictEqual([{ custom: ACTIONS.categorize }, { custom: ACTIONS.person }, null, null, null]);
  });
});

describe('progressText', () => {
  it('counts merchants taught out of all in the backlog', () => {
    expect(progressText({ taught: 12, total: 38 })).toBe('Teach nett: 12 of 38 merchants');
    expect(progressText({ taught: 0, total: 1 })).toBe('Teach nett: 0 of 1 merchant');
  });
});

describe('shownProgress', () => {
  it('is the server’s, plus answers still on their way', () => {
    const server = { taught: 2, total: 5 };
    expect(shownProgress(server, ['k1', 'k2', 'k3'], answered(), 5)).toStrictEqual({ taught: 2, total: 5 });
    expect(shownProgress(server, ['k1', 'k2', 'k3'], answered('k1'), 5)).toStrictEqual({
      taught: 3,
      total: 5,
    });
    // Once the server no longer lists k1, its count already includes it.
    expect(shownProgress({ taught: 3, total: 5 }, ['k2', 'k3'], answered('k1'), 5)).toStrictEqual({
      taught: 3,
      total: 5,
    });
  });

  it('stays at all taught after the last group here, though the server has no progress left', () => {
    expect(shownProgress(null, [], answered('k1', 'k5'), 5)).toStrictEqual({ taught: 5, total: 5 });
  });

  it('shows nothing when there were no groups, or none were answered here', () => {
    expect(shownProgress(null, [], answered(), 5)).toBeNull();
    expect(shownProgress(null, [], answered('k1'), null)).toBeNull();
  });
});

describe('groupFeedback', () => {
  const rule = { id: 'r1', summary: 'Merchant is SAMPLE CAFE → Eating out' };
  function result(resolved: number): AnswerGroupResult {
    const ids = Array.from({ length: resolved }, (_, i) => `q${i}`);
    return { groupKey: 'm:out:SAMPLE CAFE', rule, resolvedQuestionIds: ids, transactionIds: ids };
  }

  it('says it filed the card’s payments, that a rule was saved, and offers Undo', () => {
    expect(groupFeedback(result(2), 2)).toStrictEqual({
      message: 'Filed 2',
      description: 'Saved as a rule: Merchant is SAMPLE CAFE → Eating out.',
      undoRuleId: 'r1',
    });
  });

  it('counts payments outside the card that the new rule matched apart, never in "Filed"', () => {
    expect(groupFeedback(result(3), 2)).toStrictEqual({
      message: 'Filed 2',
      description:
        'Saved as a rule: Merchant is SAMPLE CAFE → Eating out. It also filed 1 more the rule matched.',
      undoRuleId: 'r1',
    });
    expect(groupFeedback(result(7), 2).description).toBe(
      'Saved as a rule: Merchant is SAMPLE CAFE → Eating out. It also filed 5 more the rule matched.',
    );
  });

  it('says fewer when some of the card’s payments were answered elsewhere first', () => {
    expect(groupFeedback(result(1), 2).message).toBe('Filed 1');
  });
});

describe('queueIds', () => {
  it('counts a group once, by its representative, then every other question', () => {
    const groups = [{ representativeQuestionId: 'g1' }, { representativeQuestionId: 'g2' }];
    expect(queueIds({ groups, singles: [{ id: 's1' }] })).toStrictEqual(['g1', 'g2', 's1']);
  });
});
