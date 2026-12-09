/**
 * Exports the sender vectors (packages/core/src/sender-vectors.ts, D-132) to
 * `packages/core/fixtures/sender-vectors.json`, the one file the iPhone app and the Shortcut test
 * their own sender normalising against. Each vector is checked against core's real
 * `normalizeSender` first: a vector the function disagrees with is never written.
 *
 * Run: bun scripts/export-sender-vectors.ts           (writes the fixture)
 *      bun scripts/export-sender-vectors.ts --check   (exits 1 when the fixture drifted)
 */
// oxlint-disable-next-line import/no-nodejs-modules -- a Bun build script, never shipped
import { readFile, writeFile } from 'node:fs/promises';
// oxlint-disable-next-line import/no-nodejs-modules -- see above
import path from 'node:path';
import { normalizeSender } from '../packages/core/src/sender.ts';
import { SENDER_VECTORS } from '../packages/core/src/sender-vectors.ts';

const ROOT = path.resolve(import.meta.dirname, '..');
const TARGET = path.join(ROOT, 'packages/core/fixtures/sender-vectors.json');

function rendered(): string {
  const wrong = SENDER_VECTORS.filter((v) => normalizeSender(v.input) !== v.output);
  if (wrong.length > 0) {
    throw new Error(
      `normalizeSender disagrees with: ${wrong.map((v) => JSON.stringify(v.input)).join(', ')}`,
    );
  }
  return `${JSON.stringify({ vectors: SENDER_VECTORS }, null, 2)}\n`;
}

async function main(): Promise<void> {
  const next = rendered();
  const where = path.relative(ROOT, TARGET);
  if (process.argv.includes('--check')) {
    const onDisk = await readFile(TARGET, 'utf8').catch(() => null);
    if (onDisk !== next) {
      process.stderr.write(
        `export-sender-vectors: ${where} drifted from normalizeSender.\nRun: bun scripts/export-sender-vectors.ts\n`,
      );
      process.exitCode = 1;
      return;
    }
    process.stdout.write(`export-sender-vectors: ${SENDER_VECTORS.length} vectors match normalizeSender\n`);
    return;
  }
  await writeFile(TARGET, next);
  process.stdout.write(`export-sender-vectors: wrote ${SENDER_VECTORS.length} vectors to ${where}\n`);
}

// oxlint-disable-next-line node/no-top-level-await -- a standalone Bun entry point, never require()d
await main();
