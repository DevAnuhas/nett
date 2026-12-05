/**
 * Exports core's AI_DISCLOSURE (what Nett tells people about its AI, docs/ai.md §8) for NettKit's
 * tests: `AIDisclosure.current` in Swift must equal it, so the app says what the web says, and its
 * consent names the same version.
 *
 * Run: bun apps/ios/scripts/export-ai-disclosure.ts           (writes the fixture)
 *      bun apps/ios/scripts/export-ai-disclosure.ts --check   (exits 1 when the fixture drifted)
 */
// oxlint-disable-next-line import/no-nodejs-modules -- a Bun build script, never shipped (as root scripts/**)
import { readFile, writeFile } from 'node:fs/promises';
// oxlint-disable-next-line import/no-nodejs-modules -- see above
import path from 'node:path';
import { AI_DISCLOSURE } from '../../../packages/core/src/ai-disclosure.ts';

const ROOT = path.resolve(import.meta.dirname, '../../..');
const TARGET = path.join(ROOT, 'apps/ios/NettKit/Tests/NettKitTests/Fixtures/models/ai-disclosure.json');

function buildExport(): typeof AI_DISCLOSURE {
  return AI_DISCLOSURE;
}

async function main(): Promise<void> {
  const fresh = buildExport();
  if (process.argv.includes('--check')) {
    const onDisk: unknown = JSON.parse(await readFile(TARGET, 'utf8').catch(() => 'null'));
    if (JSON.stringify(onDisk) !== JSON.stringify(fresh)) {
      process.stderr.write(
        'export-ai-disclosure: Fixtures/models/ai-disclosure.json drifted from ai-disclosure.ts.\n' +
          'Run: bun apps/ios/scripts/export-ai-disclosure.ts (then update AIDisclosure.current)\n',
      );
      process.exitCode = 1;
      return;
    }
    process.stdout.write(`export-ai-disclosure: version ${fresh.version} matches core\n`);
    return;
  }
  await writeFile(TARGET, `${JSON.stringify(fresh, null, 2)}\n`);
  process.stdout.write(
    `export-ai-disclosure: wrote version ${fresh.version} to ${path.relative(ROOT, TARGET)}\n`,
  );
}

// oxlint-disable-next-line node/no-top-level-await -- a standalone Bun entry point, never require()d
await main();
