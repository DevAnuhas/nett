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
import path from 'node:path';
import { normalizeSender } from '../packages/core/src/sender.ts';
import { SENDER_VECTORS } from '../packages/core/src/sender-vectors.ts';
import { exportVectors } from './lib/vectors-export.ts';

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
  process.exitCode = await exportVectors(
    {
      script: 'export-sender-vectors',
      file: TARGET,
      text: rendered(),
      count: SENDER_VECTORS.length,
      pins: 'normalizeSender',
    },
    process.argv,
  );
}

// oxlint-disable-next-line node/no-top-level-await -- a standalone Bun entry point, never require()d
await main();
