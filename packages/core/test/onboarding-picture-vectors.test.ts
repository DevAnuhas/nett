/**
 * The picture vectors (onboarding-picture-vectors.ts) and the shared file the iPhone app runs
 * (fixtures/onboarding-picture.json, docs/onboarding.md §2): every vector holds, the file is exactly
 * what the export script writes, and the vectors cover every problem and every case §2 promises.
 */
// oxlint-disable-next-line import/no-nodejs-modules -- reads the committed fixture, as the iPhone app does
import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import {
  asciiJson,
  PICTURE_VECTORS_FILE,
  renderPictureVectors,
  wrongPictureVectors,
} from '../../../scripts/export-onboarding-vectors.ts';
import { institutionByCode, INSTITUTIONS } from '../src/institutions.ts';
import { MAX_LABEL_LENGTH, MAX_PICTURE_AMOUNT, parsePicture, PICTURE_PROBLEMS } from '../src/onboarding.ts';
import type { MonthlyItem, OnboardingPicture, PictureProblem } from '../src/onboarding.ts';
import { LABEL_BREAKERS, PICTURE_VECTORS } from '../src/onboarding-picture-vectors.ts';
import type { PictureVector } from '../src/onboarding-picture-vectors.ts';

/** Printable ASCII and newlines only: what the export script writes (asciiJson). */
const PRINTABLE_ASCII = /^[\u0020-\u007E\n]*$/u;

const cases = PICTURE_VECTORS.map((v) => [v.why, v] as const);

describe('the picture vectors', () => {
  it.each(cases)('%s', (_, v) => {
    expect(parsePicture(v.input, INSTITUTIONS)).toStrictEqual(v.expected);
  });

  it.each(cases)('%s: an input JSON carries unchanged', (_, v) => {
    const text = JSON.stringify(v.input);
    expect(JSON.parse(text)).toStrictEqual(v.input);
  });

  it('says why once for each', () => {
    expect(new Set(PICTURE_VECTORS.map((v) => v.why)).size).toBe(PICTURE_VECTORS.length);
  });

  it('all hold, by the export script’s own check', () => {
    expect(wrongPictureVectors(PICTURE_VECTORS)).toStrictEqual([]);
  });
});

describe('the export script, for picture vectors', () => {
  it('refuses a vector parsePicture disagrees with', () => {
    const vector: PictureVector = { why: 'wrong', input: null, expected: { ok: false, problems: [] } };
    expect(wrongPictureVectors([vector])).toStrictEqual([expect.stringContaining('parsePicture gives')]);
  });

  it.each([
    ['NaN', Number.NaN],
    ['undefined in an object', { version: undefined }],
    ['a date', new Date(0)],
    ['minus zero', { payday: -0 }],
  ])('refuses an input JSON would change: %s', (_, input) => {
    const vector: PictureVector = { why: 'not JSON', input, expected: { ok: false, problems: [] } };
    expect(wrongPictureVectors([vector])).toStrictEqual([expect.stringContaining('not JSON data')]);
  });
});

async function readFixture(): Promise<string> {
  return readFile(PICTURE_VECTORS_FILE, 'utf8');
}

describe('onboarding-picture.json', () => {
  it('is what the export script writes (after changing a vector: bun scripts/export-onboarding-vectors.ts)', async () => {
    await expect(readFixture()).resolves.toBe(renderPictureVectors());
  });

  it('is a lossless copy of the vectors: reading it back gives every one unchanged', async () => {
    const text = await readFixture();
    expect(JSON.parse(text)).toStrictEqual({ vectors: PICTURE_VECTORS });
  });

  it('holds only printable ASCII and newlines, so no character in it hides or turns text around', async () => {
    await expect(readFixture()).resolves.toMatch(PRINTABLE_ASCII);
  });
});

describe('asciiJson', () => {
  it('escapes every unit outside printable ASCII, a pair as its two surrogates, and means the same', () => {
    const value = { label: 'Flat\u2028rent \u202E\u00A0\u{1F3E0}\u007F', plain: 'Rent ~' };
    const text = asciiJson(JSON.stringify(value));
    expect([text, JSON.parse(text)]).toStrictEqual([
      String.raw`{"label":"Flat\u2028rent \u202E\u00A0\uD83C\uDFE0\u007F","plain":"Rent ~"}`,
      value,
    ]);
  });
});

function problemsOf(v: PictureVector): PictureProblem[] {
  return v.expected.ok ? [] : v.expected.problems;
}

function pictureOf(v: PictureVector): OnboardingPicture | null {
  return v.expected.ok ? v.expected.picture : null;
}

function refusedWith(code: string, path?: RegExp) {
  return (v: PictureVector): boolean =>
    problemsOf(v).some((p) => p.code === code && (path === undefined || path.test(p.path)));
}

/** Code points, as parsePicture counts a label (D-195). */
function codePoints(text: string): number {
  // oxlint-disable-next-line typescript/no-misused-spread -- code points on purpose, as the rule counts
  return [...text].length;
}

/** The labels a vector sends, whatever it is. */
function labelsSent(v: PictureVector): string[] {
  const { input } = v;
  if (typeof input !== 'object' || input === null || !('monthly' in input) || !Array.isArray(input.monthly)) {
    return [];
  }
  return input.monthly.flatMap((item: unknown) =>
    typeof item === 'object' && item !== null && 'label' in item && typeof item.label === 'string'
      ? [item.label]
      : [],
  );
}

/** A vector sending a label of `length` code points that holds `kind` of character. */
function labelAt(length: number, kind: RegExp, outcome: 'accepted' | 'too_long') {
  return (v: PictureVector): boolean =>
    labelsSent(v).some((label) => codePoints(label) === length && kind.test(label)) &&
    (outcome === 'accepted' ? v.expected.ok : refusedWith('too_long')(v));
}

/** The institution codes a vector sends. */
function codesSent(v: PictureVector): string[] {
  const { input } = v;
  if (typeof input !== 'object' || input === null || !('institutions' in input)) return [];
  const { institutions } = input;
  return Array.isArray(institutions)
    ? institutions.filter((code): code is string => typeof code === 'string')
    : [];
}

const COMBINING_MARK = /\p{M}/u;
const ASTRAL = /[\u{10000}-\u{10FFFF}]/u; // two UTF-16 units each
const JOINER = /\u200D/u;

function savingsOf(picture: OnboardingPicture | null): MonthlyItem | undefined {
  return picture?.monthly.find((item) => item.kind === 'savings');
}

/** Every case docs/onboarding.md §2 says the picture vectors include, each a test that one vector is it. */
const PROMISED: readonly (readonly [string, (v: PictureVector) => boolean])[] = [
  ['a key the shape lacks, at the top', refusedWith('unknown_key', /^[^.]+$/u)],
  ['a key the shape lacks, in the salary', refusedWith('unknown_key', /^salary\./u)],
  ['a key the shape lacks, in a monthly item', refusedWith('unknown_key', /^monthly\.\d+\.[^.]+$/u)],
  ['a key the shape lacks, in an amount', refusedWith('unknown_key', /^monthly\.\d+\.amount\./u)],
  ['40 code points with combining marks', labelAt(MAX_LABEL_LENGTH, COMBINING_MARK, 'accepted')],
  ['41 code points with combining marks', labelAt(MAX_LABEL_LENGTH + 1, COMBINING_MARK, 'too_long')],
  ['40 code points of emoji written as surrogate pairs', labelAt(MAX_LABEL_LENGTH, ASTRAL, 'accepted')],
  ['41 code points of emoji written as surrogate pairs', labelAt(MAX_LABEL_LENGTH + 1, ASTRAL, 'too_long')],
  ['40 code points of emoji joined by zero-width joiners', labelAt(MAX_LABEL_LENGTH, JOINER, 'accepted')],
  ['41 code points of emoji joined by zero-width joiners', labelAt(MAX_LABEL_LENGTH + 1, JOINER, 'too_long')],
  [
    'white space around a label dropped',
    (v) => {
      const picture = pictureOf(v);
      const kept = picture?.monthly.map((item) => item.label) ?? [];
      return picture !== null && labelsSent(v).some((label, i) => label !== kept[i]);
    },
  ],
  ['an institution named twice', refusedWith('repeated')],
  [
    'a wallet accepted',
    (v) => pictureOf(v)?.institutions.some((code) => institutionByCode(code)?.kind === 'wallet') === true,
  ],
  [
    'a catalog code that is not a bank or a wallet refused',
    (v) =>
      problemsOf(v).some((p) => p.code === 'not_bank_or_wallet') &&
      codesSent(v).some((code) => institutionByCode(code)?.kind === 'card'),
  ],
  [
    'version 2 refused',
    (v) => refusedWith('unsupported_version')(v) && JSON.stringify(v.input).includes('"version":2'),
  ],
  [
    'the largest amounts, twenty items at the largest',
    (v) => {
      const picture = pictureOf(v);
      return (
        picture?.salary?.minor === MAX_PICTURE_AMOUNT.minor &&
        picture.monthly.length === 20 &&
        picture.monthly.every((item) => 'amount' in item && item.amount.minor === MAX_PICTURE_AMOUNT.minor)
      );
    },
  ],
  [
    'savings as a percent accepted',
    (v) => {
      const savings = savingsOf(pictureOf(v));
      return savings !== undefined && 'percentBp' in savings;
    },
  ],
  [
    'savings as a fixed amount accepted',
    (v) => {
      const savings = savingsOf(pictureOf(v));
      return savings !== undefined && 'amount' in savings;
    },
  ],
  ['two savings items refused', refusedWith('second_savings')],
  [
    'a Sinhala label keeping its zero-width joiner',
    (v) => pictureOf(v)?.monthly.some((item) => /[\u0D80-\u0DFF]\u200D/u.test(item.label)) === true,
  ],
  [
    'a label keeping a zero-width non-joiner',
    (v) => pictureOf(v)?.monthly.some((item) => item.label.includes('\u200C')) === true,
  ],
  [
    'several unknown keys in one object, listed in code-point order',
    (v) => {
      const unknown = problemsOf(v)
        .filter((p) => p.code === 'unknown_key' && !p.path.includes('.'))
        .map((p) => p.path);
      return unknown.length >= 5 && unknown.some((key) => codePoints(key) < key.length);
    },
  ],
  ...(['version', 'payday', 'salary.minor', 'monthly.2.percentBp'] as const).map(
    (path) =>
      [
        `true where a number belongs, at ${path}`,
        (v: PictureVector) =>
          problemsOf(v).some((p) => p.path === path) && JSON.stringify(v.input).includes(':true'),
      ] as const,
  ),
  [
    'a bad savings amount reported once, never as above the salary too',
    (v) => refusedWith('unknown_key', /^monthly\.\d+\.amount\./u)(v) && problemsOf(v).length === 1,
  ],
  [
    'a bad savings item reported once, never as above the salary too',
    (v) => refusedWith('unknown_key', /^monthly\.\d+\.[^.]+$/u)(v) && problemsOf(v).length === 1,
  ],
  ...LABEL_BREAKERS.map(
    ([name, char]) =>
      [
        `${name} inside a label refused`,
        (v: PictureVector) =>
          refusedWith('bad_character')(v) && labelsSent(v).some((label) => label.slice(1, -1).includes(char)),
      ] as const,
  ),
];

describe('the picture vectors cover what the contract promises', () => {
  it.each(PICTURE_PROBLEMS.map((code) => [code]))('refuses with %s at least once', (code) => {
    expect(PICTURE_VECTORS.some(refusedWith(code))).toBe(true);
  });

  it.each(PROMISED)('%s', (_, promised) => {
    expect(PICTURE_VECTORS.some((v) => promised(v))).toBe(true);
  });
});
