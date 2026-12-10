/**
 * Exports onboarding's shared vectors (docs/onboarding.md §2-3) for the iPhone app's Swift port:
 * - the estimate vectors (packages/core/src/onboarding-estimate-vectors.ts) to
 *   `packages/core/fixtures/onboarding-estimate.json`, for its `estimateSafeToSpend`;
 * - the picture vectors (packages/core/src/onboarding-picture-vectors.ts) to
 *   `packages/core/fixtures/onboarding-picture.json`, for its `parsePicture`.
 * Each vector is checked first against core's real functions, so one they disagree with is never
 * written. Writing and checking are scripts/lib/vectors-export.ts's, shared with export-sender-vectors.ts.
 *
 * Run: bun scripts/export-onboarding-vectors.ts           (writes both files)
 *      bun scripts/export-onboarding-vectors.ts --check   (exits 1 when either drifted)
 */
// oxlint-disable-next-line import/no-nodejs-modules -- a Bun build script, never shipped
import path from 'node:path';
// oxlint-disable-next-line import/no-nodejs-modules -- see above
import { isDeepStrictEqual } from 'node:util';
import { INSTITUTIONS } from '../packages/core/src/institutions.ts';
import { estimateSafeToSpend, parsePicture } from '../packages/core/src/onboarding.ts';
import { ESTIMATE_VECTORS } from '../packages/core/src/onboarding-estimate-vectors.ts';
import type { EstimateVector } from '../packages/core/src/onboarding-estimate-vectors.ts';
import { PICTURE_VECTORS } from '../packages/core/src/onboarding-picture-vectors.ts';
import type { PictureVector } from '../packages/core/src/onboarding-picture-vectors.ts';
import { exportVectors } from './lib/vectors-export.ts';

const ROOT = path.resolve(import.meta.dirname, '..');
export const ESTIMATE_VECTORS_FILE = path.join(ROOT, 'packages/core/fixtures/onboarding-estimate.json');
export const PICTURE_VECTORS_FILE = path.join(ROOT, 'packages/core/fixtures/onboarding-picture.json');

/** Every vector that does not hold, each with why. */
function whatIsWrong<T extends { why: string }>(
  vectors: readonly T[],
  wrongWith: (vector: T) => string | null,
): string[] {
  return vectors.flatMap((vector) => {
    const wrong = wrongWith(vector);
    return wrong === null ? [] : [`${JSON.stringify(vector.why)}: ${wrong}`];
  });
}

/**
 * `json` with every UTF-16 unit outside printable ASCII written as a `\uXXXX` escape (a character
 * beyond U+FFFF as its two surrogate escapes, which every JSON reader, Swift's included, joins
 * back). Such units only occur inside strings, so the JSON means the same; the file shows what each
 * vector holds, and GitHub raises no hidden or bidirectional character warning on it.
 */
/** U+007F, the first unit past printable ASCII (a decimal literal: oxfmt and oxlint disagree on hex case). */
const DELETE = 127;

export function asciiJson(json: string): string {
  let out = '';
  for (let i = 0; i < json.length; i += 1) {
    // UTF-16 units on purpose: a character beyond U+FFFF is written as its two surrogate escapes.
    // oxlint-disable-next-line unicorn/prefer-code-point -- see above
    const unit = json.charCodeAt(i);
    out += unit < DELETE ? json.charAt(i) : `\\u${unit.toString(16).toUpperCase().padStart(4, '0')}`;
  }
  return out;
}

/** A file's text, from vectors that all hold. */
function rendered<T>(name: string, vectors: readonly T[], wrong: (all: readonly T[]) => string[]): string {
  const problems = wrong(vectors);
  if (problems.length > 0) throw new Error(`${name} vectors that do not hold:\n${problems.join('\n')}`);
  // JSON.stringify, escaped to ASCII: the files are left out of oxfmt (.oxfmtrc.json), so any JSON
  // reader's layout is theirs.
  return `${asciiJson(JSON.stringify({ vectors }, null, 2))}\n`;
}

function wrongEstimate(vector: EstimateVector): string | null {
  const parsed = parsePicture(vector.picture, INSTITUTIONS);
  if (!parsed.ok) return `its picture is refused: ${JSON.stringify(parsed.problems)}`;
  if (!isDeepStrictEqual(parsed.picture, vector.picture)) return 'parsePicture changes its picture';
  const today = new Date(vector.today);
  if (Number.isNaN(today.getTime()) || today.toISOString() !== vector.today) {
    return `today must be an ISO 8601 UTC instant such as 2027-04-24T18:30:00.000Z: ${vector.today}`;
  }
  const actual = estimateSafeToSpend(vector.picture, { today, timeZone: vector.timeZone });
  return isDeepStrictEqual(actual, vector.expected)
    ? null
    : `estimateSafeToSpend gives ${JSON.stringify(actual)}`;
}

/** Whether a value comes back from JSON exactly as it went in (no undefined, NaN, -0 or Date). */
function isJsonData(value: unknown): boolean {
  try {
    // JSON's own round trip on purpose: structuredClone would keep the NaN, undefined and dates this catches.
    const text = JSON.stringify(value);
    const copy: unknown = JSON.parse(text);
    return isDeepStrictEqual(copy, value);
  } catch {
    return false;
  }
}

function wrongPicture(vector: PictureVector): string | null {
  if (!isJsonData(vector.input)) return 'its input is not JSON data, so it cannot reach Swift as written';
  const actual = parsePicture(vector.input, INSTITUTIONS);
  return isDeepStrictEqual(actual, vector.expected) ? null : `parsePicture gives ${JSON.stringify(actual)}`;
}

export function wrongEstimateVectors(vectors: readonly EstimateVector[]): string[] {
  return whatIsWrong(vectors, wrongEstimate);
}

export function wrongPictureVectors(vectors: readonly PictureVector[]): string[] {
  return whatIsWrong(vectors, wrongPicture);
}

export function renderEstimateVectors(): string {
  return rendered('estimate', ESTIMATE_VECTORS, wrongEstimateVectors);
}

export function renderPictureVectors(): string {
  return rendered('picture', PICTURE_VECTORS, wrongPictureVectors);
}

async function main(): Promise<void> {
  const script = 'export-onboarding-vectors';
  const estimate = await exportVectors(
    {
      script,
      file: ESTIMATE_VECTORS_FILE,
      text: renderEstimateVectors(),
      count: ESTIMATE_VECTORS.length,
      pins: 'estimateSafeToSpend',
    },
    process.argv,
  );
  const picture = await exportVectors(
    {
      script,
      file: PICTURE_VECTORS_FILE,
      text: renderPictureVectors(),
      count: PICTURE_VECTORS.length,
      pins: 'parsePicture',
    },
    process.argv,
  );
  process.exitCode = Math.max(estimate, picture);
}

if (import.meta.main) {
  // oxlint-disable-next-line node/no-top-level-await -- a standalone Bun entry point, never require()d
  await main();
}
