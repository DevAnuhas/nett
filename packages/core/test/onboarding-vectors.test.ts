/**
 * The estimate vectors (onboarding-vectors.ts) and the shared file the iPhone app runs
 * (fixtures/onboarding-estimate.json, docs/onboarding.md §3): every vector holds, the file is exactly
 * what the export script writes, and the vectors cover every case the contract promises.
 */
// oxlint-disable-next-line import/no-nodejs-modules -- reads the committed fixture, as the iPhone app does
import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import {
  ONBOARDING_VECTORS_FILE,
  oxfmtJson,
  renderOnboardingVectors,
  wrongVectors,
} from '../../../scripts/export-onboarding-vectors.ts';
import { INSTITUTIONS } from '../src/institutions.ts';
import { estimateSafeToSpend, MAX_PICTURE_AMOUNT, parsePicture } from '../src/onboarding.ts';
import type { MonthlyItem } from '../src/onboarding.ts';
import { ESTIMATE_VECTORS } from '../src/onboarding-vectors.ts';
import type { EstimateVector } from '../src/onboarding-vectors.ts';
import { localDate } from '../src/planning/index.ts';

const cases = ESTIMATE_VECTORS.map((v) => [v.why, v] as const);

describe('the estimate vectors', () => {
  it.each(cases)('%s', (_, v) => {
    expect(estimateSafeToSpend(v.picture, { today: new Date(v.today), timeZone: v.timeZone })).toStrictEqual(
      v.expected,
    );
  });

  it.each(cases)('%s: a picture parsePicture accepts as it is', (_, v) => {
    expect(parsePicture(v.picture, INSTITUTIONS)).toStrictEqual({ ok: true, picture: v.picture });
  });

  it.each(cases)('%s: a moment written as one UTC instant', (_, v) => {
    expect(new Date(v.today).toISOString()).toBe(v.today);
  });

  it('says why once for each', () => {
    expect(new Set(ESTIMATE_VECTORS.map((v) => v.why)).size).toBe(ESTIMATE_VECTORS.length);
  });

  it('all hold, by the export script’s own check', () => {
    expect(wrongVectors(ESTIMATE_VECTORS)).toStrictEqual([]);
  });
});

/** The first vector, to break in one way at a time. */
function first(): EstimateVector {
  const [vector] = ESTIMATE_VECTORS;
  if (vector === undefined) throw new Error('no vectors');
  return vector;
}

async function readFixture(): Promise<string> {
  return readFile(ONBOARDING_VECTORS_FILE, 'utf8');
}

describe('the export script', () => {
  it('refuses a vector the function disagrees with', () => {
    expect(wrongVectors([{ ...first(), expected: { state: 'no_salary' } }])).toStrictEqual([
      expect.stringContaining('estimateSafeToSpend gives'),
    ]);
  });

  it('refuses a vector whose picture parsePicture refuses', () => {
    expect(wrongVectors([{ ...first(), picture: { ...first().picture, payday: 32 } }])).toStrictEqual([
      expect.stringContaining('its picture is refused'),
    ]);
  });

  it('refuses a moment written any other way, which another platform could read differently', () => {
    for (const today of ['2027-02-28T12:00:00', '2027-02-28', '2027-02-28T06:30:00Z', 'soon']) {
      expect(wrongVectors([{ ...first(), today }])).toStrictEqual([expect.stringContaining('today must be')]);
    }
  });
});

/** One list of `n` x's under key `k`: a line of 2 + 5 + 2 + n + 2 columns, plus a comma when not last. */
const xs = (n: number) => ['x'.repeat(n)];

/** Each layout was checked against oxfmt 0.81.0 itself: the fixture must pass `bun run fmt:check` as written. */
describe('oxfmtJson: JSON laid out as oxfmt lays it out', () => {
  it('opens every object over several lines, as JSON.stringify does', () => {
    expect(oxfmtJson({ a: { b: 1, c: 'two', d: null } })).toBe(
      JSON.stringify({ a: { b: 1, c: 'two', d: null } }, null, 2),
    );
  });

  it('writes empty lists and objects closed', () => {
    expect(oxfmtJson({ list: [], object: {} })).toBe('{\n  "list": [],\n  "object": {}\n}');
  });

  it('keeps a list of plain values on one line up to 110 columns, its comma included', () => {
    expect(oxfmtJson({ k: xs(98), z: 1 })).toBe(`{\n  "k": ["${'x'.repeat(98)}"],\n  "z": 1\n}`);
    expect(oxfmtJson({ k: xs(99) })).toBe(`{\n  "k": ["${'x'.repeat(99)}"]\n}`);
  });

  it('opens a list of plain values that would run past 110 columns', () => {
    expect(oxfmtJson({ k: xs(99), z: 1 })).toBe(`{\n  "k": [\n    "${'x'.repeat(99)}"\n  ],\n  "z": 1\n}`);
    expect(oxfmtJson({ k: xs(100) })).toBe(`{\n  "k": [\n    "${'x'.repeat(100)}"\n  ]\n}`);
  });

  it('opens a list that holds an object, even a short one', () => {
    expect(oxfmtJson({ k: [1, { a: 1 }] })).toBe('{\n  "k": [\n    1,\n    {\n      "a": 1\n    }\n  ]\n}');
  });
});

describe('onboarding-estimate.json', () => {
  it('is what the export script writes (after changing a vector: bun scripts/export-onboarding-vectors.ts)', async () => {
    await expect(readFixture()).resolves.toBe(renderOnboardingVectors());
  });

  it('is a lossless copy of the vectors: reading it back gives every one unchanged', async () => {
    const text = await readFixture();
    expect(JSON.parse(text)).toStrictEqual({ vectors: ESTIMATE_VECTORS });
  });
});

/** The vector's estimate, or null for a vector with no figure. */
function figuresOf(v: EstimateVector) {
  return v.expected.state === 'estimate' ? v.expected : null;
}

function savingsOf(v: EstimateVector): MonthlyItem | undefined {
  return v.picture.monthly.find((item) => item.kind === 'savings');
}

/** Whether a payday on a given day of the month falls on `date` in a vector (as its last or next payday). */
function paydayFallsOn(payday: number, date: string) {
  return (v: EstimateVector): boolean => {
    const f = figuresOf(v);
    return v.picture.payday === payday && f !== null && (f.lastPayday === date || f.nextPayday === date);
  };
}

const THIRTY_DAY_MONTH_END = /^\d{4}-(?:04|06|09|11)-30$/u;

/** What docs/onboarding.md §3 and the brief for the vectors promise, each a test of one vector. */
const PROMISED: readonly (readonly [string, (v: EstimateVector) => boolean])[] = [
  ['payday 29 in a common February', paydayFallsOn(29, '2027-02-28')],
  ['payday 30 in a common February', paydayFallsOn(30, '2027-02-28')],
  ['payday 31 in a common February', paydayFallsOn(31, '2027-02-28')],
  ['payday 29 in a leap February', paydayFallsOn(29, '2028-02-29')],
  ['payday 30 in a leap February', paydayFallsOn(30, '2028-02-29')],
  ['payday 31 in a leap February', paydayFallsOn(31, '2028-02-29')],
  [
    'payday 31 in a 30-day month',
    (v) => {
      const f = figuresOf(v);
      return v.picture.payday === 31 && f !== null && THIRTY_DAY_MONTH_END.test(f.nextPayday);
    },
  ],
  ['today is payday', (v) => figuresOf(v)?.daysLeft === figuresOf(v)?.cycleDays],
  ['the day before payday', (v) => figuresOf(v)?.daysLeft === 1],
  ['the day after payday', (v) => figuresOf(v)?.daysLeft === (figuresOf(v)?.cycleDays ?? 0) - 1],
  ['a negative leftover', (v) => (figuresOf(v)?.leftover.minor ?? 0) < 0],
  [
    'savings at 100 %',
    (v) => {
      const savings = savingsOf(v);
      return savings !== undefined && 'percentBp' in savings && savings.percentBp === 10_000;
    },
  ],
  [
    'savings fixed equal to the salary',
    (v) => {
      const savings = savingsOf(v);
      return savings !== undefined && 'amount' in savings && savings.amount.minor === v.picture.salary?.minor;
    },
  ],
  ['the largest salary', (v) => v.picture.salary?.minor === MAX_PICTURE_AMOUNT.minor],
  [
    'twenty monthly items at the largest amount',
    (v) =>
      v.picture.monthly.length === 20 &&
      v.picture.monthly.every((item) => 'amount' in item && item.amount.minor === MAX_PICTURE_AMOUNT.minor),
  ],
  [
    'Colombo’s date when UTC’s differs at midnight',
    (v) =>
      v.timeZone === 'Asia/Colombo' && localDate(new Date(v.today), 'Asia/Colombo') !== v.today.slice(0, 10),
  ],
  ['no salary', (v) => v.expected.state === 'no_salary'],
];

describe('the vectors cover what the contract promises', () => {
  it.each(PROMISED)('%s', (_, promised) => {
    expect(ESTIMATE_VECTORS.some((v) => promised(v))).toBe(true);
  });
});
