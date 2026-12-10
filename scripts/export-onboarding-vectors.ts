/**
 * Exports the estimate vectors (packages/core/src/onboarding-vectors.ts, docs/onboarding.md §3) to
 * `packages/core/fixtures/onboarding-estimate.json`, the one file the iPhone app's Swift port of
 * `estimateSafeToSpend` runs too. Each vector is checked first: its picture must pass `parsePicture`
 * unchanged, its moment must be written the one way, and core's real `estimateSafeToSpend` must give
 * its hand-worked figures. A vector the function disagrees with is never written. Writing and
 * checking are scripts/lib/vectors-export.ts's, shared with export-sender-vectors.ts.
 *
 * Run: bun scripts/export-onboarding-vectors.ts           (writes the fixture)
 *      bun scripts/export-onboarding-vectors.ts --check   (exits 1 when the fixture drifted)
 */
// oxlint-disable-next-line import/no-nodejs-modules -- a Bun build script, never shipped
import path from 'node:path';
// oxlint-disable-next-line import/no-nodejs-modules -- see above
import { isDeepStrictEqual } from 'node:util';
import { INSTITUTIONS } from '../packages/core/src/institutions.ts';
import { estimateSafeToSpend, parsePicture } from '../packages/core/src/onboarding.ts';
import { ESTIMATE_VECTORS } from '../packages/core/src/onboarding-vectors.ts';
import type { EstimateVector } from '../packages/core/src/onboarding-vectors.ts';
import { exportVectors } from './lib/vectors-export.ts';

const ROOT = path.resolve(import.meta.dirname, '..');
export const ONBOARDING_VECTORS_FILE = path.join(ROOT, 'packages/core/fixtures/onboarding-estimate.json');

/** What is wrong with a vector, or null when it holds. */
function wrongWith(vector: EstimateVector): string | null {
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

/** Every vector that does not hold, with why. */
export function wrongVectors(vectors: readonly EstimateVector[]): string[] {
  return vectors.flatMap((vector) => {
    const wrong = wrongWith(vector);
    return wrong === null ? [] : [`${JSON.stringify(vector.why)}: ${wrong}`];
  });
}

/** The fixture's text, from vectors that all hold. */
export function renderOnboardingVectors(): string {
  const wrong = wrongVectors(ESTIMATE_VECTORS);
  if (wrong.length > 0) throw new Error(`onboarding vectors that do not hold:\n${wrong.join('\n')}`);
  // Plain JSON.stringify: the file is left out of oxfmt (.oxfmtrc.json), so any JSON reader's layout is the file's.
  return `${JSON.stringify({ vectors: ESTIMATE_VECTORS }, null, 2)}\n`;
}

async function main(): Promise<void> {
  process.exitCode = await exportVectors(
    {
      script: 'export-onboarding-vectors',
      file: ONBOARDING_VECTORS_FILE,
      text: renderOnboardingVectors(),
      count: ESTIMATE_VECTORS.length,
      pins: 'estimateSafeToSpend',
    },
    process.argv,
  );
}

if (import.meta.main) {
  // oxlint-disable-next-line node/no-top-level-await -- a standalone Bun entry point, never require()d
  await main();
}
