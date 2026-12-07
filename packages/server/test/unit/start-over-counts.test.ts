/**
 * What Start over counts under each line it deletes ("1,204 transactions", "4 questions, 3 rules"):
 * the things a person counts, named on the tables that hold them (WORKSPACE_TABLES), never a
 * second list. Pure: the counts come from countStartOverThings (DB tests).
 */
import { describe, expect, it } from 'vitest';
import {
  START_OVER_THINGS,
  WORKSPACE_TABLES,
  startOverCountText,
  startOverList,
  startOverUncountedText,
} from '../../src/workspace.ts';
import type { StartOverThing, StartOverThingCounts } from '../../src/workspace.ts';

const NONE: StartOverThingCounts = {
  account: 0,
  category: 0,
  person: 0,
  transaction: 0,
  statement: 0,
  text: 0,
  photo: 0,
  question: 0,
  rule: 0,
  cap: 0,
  shared_bill: 0,
  income_source: 0,
  goal: 0,
  project: 0,
  investment: 0,
  cash_count: 0,
  alert: 0,
  recurring_charge: 0,
};

/** Every thing at zero, then the ones given. */
function counts(given: Partial<Record<StartOverThing, number>>): StartOverThingCounts {
  return { ...NONE, ...given };
}

type Entry = (typeof WORKSPACE_TABLES)[string];
const ENTRIES = Object.entries(WORKSPACE_TABLES);

function thingsOf(entry: Entry): NonNullable<Entry['things']> {
  return entry.things ?? [];
}

/** The lines whose tables name at least one thing. */
function countedLines(): Set<string> {
  return new Set(ENTRIES.filter(([, t]) => thingsOf(t).length > 0).map(([, t]) => t.what));
}

describe('the things Start over counts', () => {
  it('counts something on every line it deletes', () => {
    const counted = countedLines();
    expect(startOverList('wiped').filter((line) => !counted.has(line))).toStrictEqual([]);
  });

  it('counts nothing it keeps', () => {
    const kept = ENTRIES.filter(([, t]) => t.reset === 'kept');
    expect(kept.flatMap(([, t]) => thingsOf(t))).toStrictEqual([]);
  });

  it('names each thing on one table only, and lists every thing once', () => {
    const named = ENTRIES.flatMap(([, t]) => thingsOf(t).map((x) => x.thing));
    expect(named).toStrictEqual(START_OVER_THINGS);
    expect(new Set(named).size).toBe(named.length);
  });

  it('gives every thing both numbers', () => {
    const nouns = ENTRIES.flatMap(([, t]) => thingsOf(t).map((x) => x.noun));
    const words = nouns.flatMap((n) => [n.one, n.many]);
    expect(words.filter((w) => w.trim() === '')).toStrictEqual([]);
  });
});

describe('startOverCountText', () => {
  it('says each Deletes line’s things in the line’s order, with the list’s labels in theirs', () => {
    const text = startOverCountText(
      counts({
        account: 2,
        category: 1,
        person: 3,
        transaction: 1204,
        statement: 3,
        text: 412,
        photo: 2,
        question: 4,
        rule: 3,
        cap: 2,
        shared_bill: 1,
        income_source: 1,
        goal: 3,
        project: 1,
        investment: 2,
        cash_count: 5,
        alert: 40,
        recurring_charge: 2,
      }),
    );
    expect(text.map((line) => line.label)).toStrictEqual(startOverList('wiped'));
    expect(text.map((line) => line.summary)).toStrictEqual([
      '2 accounts, 1 category, 3 people',
      '1,204 transactions',
      '3 statements, 412 texts, 2 photos',
      '4 questions, 3 rules',
      '2 caps, 1 shared bill, 1 income source, 3 goals, 1 project',
      '2 investments, 5 cash counts',
      '40 alerts',
      '2 recurring charge decisions',
    ]);
  });

  it('leaves out what there is none of, and says nothing for a line with nothing', () => {
    const text = startOverCountText(counts({ transaction: 1, rule: 2 }));
    expect(Object.fromEntries(text.map((line) => [line.label, line.summary]))).toStrictEqual({
      'Your accounts, categories and people': null,
      'Every transaction': '1 transaction',
      'Statements and SMS sent to Nett, with their files and photos': null,
      'Questions and rules': '2 rules',
      'Your plan: savings, caps, shared bills, income, goals and projects': null,
      'Investments, their prices and cash counts': null,
      'Alerts already sent': null,
      'Recurring charge decisions': null,
    });
  });

  it('says nothing at all for a new owner’s workspace', () => {
    expect(startOverCountText(counts({})).filter((line) => line.summary !== null)).toStrictEqual([]);
  });
});

describe('startOverUncountedText', () => {
  it('gives every Deletes line in the list’s order, each without a count', () => {
    const lines = startOverUncountedText();
    expect(lines.map((line) => line.label)).toStrictEqual(startOverList('wiped'));
    expect(lines.every((line) => line.summary === null)).toBe(true);
  });

  it('is what startOverCountText says for a workspace with nothing in it: one shape, never two', () => {
    expect(startOverUncountedText()).toStrictEqual(startOverCountText(NONE));
  });
});
