/**
 * Exports the estimate vectors (packages/core/src/onboarding-vectors.ts, docs/onboarding.md §3) to
 * `packages/core/fixtures/onboarding-estimate.json`, the one file the iPhone app's Swift port of
 * `estimateSafeToSpend` runs too. Each vector is checked first: its picture must pass `parsePicture`
 * unchanged, its moment must be written the one way, and core's real `estimateSafeToSpend` must give
 * its hand-worked figures. A vector the function disagrees with is never written.
 *
 * Run: bun scripts/export-onboarding-vectors.ts           (writes the fixture)
 *      bun scripts/export-onboarding-vectors.ts --check   (exits 1 when the fixture drifted)
 */
// oxlint-disable-next-line import/no-nodejs-modules -- a Bun build script, never shipped
import { readFile, writeFile } from 'node:fs/promises';
// oxlint-disable-next-line import/no-nodejs-modules -- see above
import path from 'node:path';
// oxlint-disable-next-line import/no-nodejs-modules -- see above
import { isDeepStrictEqual } from 'node:util';
import { INSTITUTIONS } from '../packages/core/src/institutions.ts';
import { estimateSafeToSpend, parsePicture } from '../packages/core/src/onboarding.ts';
import { ESTIMATE_VECTORS } from '../packages/core/src/onboarding-vectors.ts';
import type { EstimateVector } from '../packages/core/src/onboarding-vectors.ts';

const ROOT = path.resolve(import.meta.dirname, '..');
/** oxfmt's printWidth (.oxfmtrc.json). */
const PRINT_WIDTH = 110;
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

function isPlainValue(value: unknown): boolean {
  return value === null || typeof value !== 'object';
}

/**
 * JSON laid out as oxfmt lays it out, so the fixture passes `bun run fmt:check` as written: every
 * object and every list holding one opened over several lines, as JSON.stringify does, but a list
 * of plain values on one line when that line fits in PRINT_WIDTH columns. `lead` is how many
 * columns the line already holds before the value, `trail` how many follow it (a comma). Widths
 * count UTF-16 units, which is exact for the fixture's ASCII codes and dates.
 */
export function oxfmtJson(value: unknown, indent = '', lead = 0, trail = 0): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  const inner = `${indent}  `;
  if (Array.isArray(value)) {
    if (value.length === 0) return '[]';
    const flat = `[${value.map((item) => JSON.stringify(item)).join(', ')}]`;
    if (value.every((item) => isPlainValue(item)) && lead + flat.length + trail <= PRINT_WIDTH) return flat;
    const items = value.map(
      (item, i) => `${inner}${oxfmtJson(item, inner, inner.length, i < value.length - 1 ? 1 : 0)}`,
    );
    return `[\n${items.join(',\n')}\n${indent}]`;
  }
  const entries = Object.entries(value);
  if (entries.length === 0) return '{}';
  const lines = entries.map(([key, item], i) => {
    const head = `${inner}${JSON.stringify(key)}: `;
    return `${head}${oxfmtJson(item, inner, head.length, i < entries.length - 1 ? 1 : 0)}`;
  });
  return `{\n${lines.join(',\n')}\n${indent}}`;
}

/** The fixture's text, from vectors that all hold. */
export function renderOnboardingVectors(): string {
  const wrong = wrongVectors(ESTIMATE_VECTORS);
  if (wrong.length > 0) throw new Error(`onboarding vectors that do not hold:\n${wrong.join('\n')}`);
  return `${oxfmtJson({ vectors: ESTIMATE_VECTORS })}\n`;
}

async function main(): Promise<void> {
  const next = renderOnboardingVectors();
  const where = path.relative(ROOT, ONBOARDING_VECTORS_FILE);
  if (process.argv.includes('--check')) {
    const onDisk = await readFile(ONBOARDING_VECTORS_FILE, 'utf8').catch(() => null);
    if (onDisk !== next) {
      process.stderr.write(
        `export-onboarding-vectors: ${where} drifted from the vectors.\nRun: bun scripts/export-onboarding-vectors.ts\n`,
      );
      process.exitCode = 1;
      return;
    }
    process.stdout.write(`export-onboarding-vectors: ${ESTIMATE_VECTORS.length} vectors match ${where}\n`);
    return;
  }
  await writeFile(ONBOARDING_VECTORS_FILE, next);
  process.stdout.write(`export-onboarding-vectors: wrote ${ESTIMATE_VECTORS.length} vectors to ${where}\n`);
}

if (import.meta.main) {
  // oxlint-disable-next-line node/no-top-level-await -- a standalone Bun entry point, never require()d
  await main();
}
